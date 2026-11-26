/**
 * registrar.js: turn the UM Registrar's Schedule of Classes CSV into the
 * planner's course data format. Node only; used by convert-registrar-csv.js.
 *
 * The CSV has one row per class meeting:
 *   Term, Session, Acad Group, Class Nbr, Subject, Catalog Nbr, Section,
 *   Course Title, Component, Codes, M, T, W, TH, F, S, SU, Start Date,
 *   End Date, Time, Location, Instructor, Units
 *
 * Quirks handled here:
 *   - Subject is "Electrical Engineering and Computer Science (EECS)", so the
 *     code comes from the parentheses; Catalog Nbr has a leading space.
 *   - Time is like "1030-12PM": only the end has AM/PM, so the start's half
 *     of the day is inferred (the latest reading that is before the end).
 *   - "ARR" (arranged) means no fixed time; "1-1AM" is a placeholder.
 *   - A section (Class Nbr) can span several rows with different times.
 */
"use strict";

const DAY_COLUMNS = { M: "Mo", T: "Tu", W: "We", TH: "Th", F: "Fr" };
const WEEKEND_COLUMNS = ["S", "SU"];
const SKIP_COMPONENTS = new Set(["IND", "MID"]); // independent study, midterm-only rows
const DEFAULT_SESSIONS = ["Regular Academic Session"];

/** Minimal RFC 4180 CSV parser: quoted fields, "" escapes, newlines in quotes. */
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f !== ""));
}

/** CSV text -> array of objects keyed by the header row. */
function toRecords(text) {
  const [header, ...rows] = parseCSV(text);
  const keys = header.map((h) => h.trim());
  return rows.map((r) => {
    const rec = {};
    keys.forEach((k, i) => {
      if (k) rec[k] = r[i] === undefined ? "" : r[i];
    });
    return rec;
  });
}

const pad = (n) => String(n).padStart(2, "0");

/**
 * "1030-12PM" -> { start: "10:30", end: "12:00" }
 * Returns null for "ARR", placeholders like "1-1AM", or anything unparseable.
 */
function parseTimeRange(text) {
  const m = /^(\d{1,4})-(\d{1,4})(AM|PM)$/.exec(String(text).trim().toUpperCase());
  if (!m) return null;
  const split = (digits) => {
    const h = Number(digits.length <= 2 ? digits : digits.slice(0, -2));
    const min = Number(digits.length <= 2 ? 0 : digits.slice(-2));
    return h >= 1 && h <= 12 && min <= 59 ? [h, min] : null;
  };
  const to24 = (h, half) => (half === "PM" ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h);
  const s = split(m[1]);
  const e = split(m[2]);
  if (!s || !e) return null;
  const end = to24(e[0], m[3]) * 60 + e[1];
  // The start has no AM/PM: take the latest reading that is still before the end.
  const candidates = [to24(s[0], "AM") * 60 + s[1], to24(s[0], "PM") * 60 + s[1]].filter((t) => t < end);
  if (!candidates.length) return null;
  const start = Math.max(...candidates);
  const fmt = (t) => `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
  return { start: fmt(start), end: fmt(end) };
}

/** "Electrical Engineering and Computer Science (EECS)" + " 280" -> "EECS 280" */
function courseCode(subject, catalogNbr) {
  const m = /\(([^()]+)\)\s*$/.exec(subject);
  const abbr = (m ? m[1] : subject).trim().toUpperCase();
  return `${abbr} ${String(catalogNbr).trim()}`;
}

/** "4.00" -> 4, "1.00-4.00" -> "1-4" */
function parseCredits(units) {
  const parts = String(units)
    .split("-")
    .map((u) => Number.parseFloat(u))
    .filter((n) => Number.isFinite(n));
  if (!parts.length) return null;
  if (parts.length === 1 || parts[0] === parts[1]) return parts[0];
  return `${parts[0]}-${parts[1]}`;
}

/** "08/31/2026" -> "2026-08-31" */
function isoDate(mdy) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(mdy).trim());
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  for (const [v, n] of counts) if (!best || n > best[1]) best = [v, n];
  return best ? best[0] : null;
}

function compareCodes(a, b) {
  const [sa, na] = a.split(" ");
  const [sb, nb] = b.split(" ");
  return sa.localeCompare(sb) || Number.parseInt(na, 10) - Number.parseInt(nb, 10) || na.localeCompare(nb);
}

/**
 * Registrar records -> { term, termStart, termEnd, courses, stats }.
 * Keeps only sections with a fixed weekday time in the chosen sessions.
 */
function convertRecords(records, { sessions = DEFAULT_SESSIONS } = {}) {
  const keepSession = new Set(sessions);
  const stats = { rows: records.length, otherSession: 0, skippedComponent: 0, noTime: 0, weekend: 0 };
  const courses = new Map(); // code -> course
  const sectionsByNbr = new Map(); // class nbr -> { course, section, weekend }
  const keptRows = [];

  for (const r of records) {
    if (!keepSession.has(r.Session)) { stats.otherSession++; continue; }
    if (SKIP_COMPONENTS.has(r.Component)) { stats.skippedComponent++; continue; }

    const code = courseCode(r.Subject, r["Catalog Nbr"]);
    if (!courses.has(code)) {
      courses.set(code, { code, title: r["Course Title"].trim(), credits: parseCredits(r.Units), prereqs: [], sections: [] });
    }
    const course = courses.get(code);

    const nbr = r["Class Nbr"];
    if (!sectionsByNbr.has(nbr)) {
      const section = { id: r.Section.trim(), type: r.Component.trim(), classNbr: nbr, instructors: [], meetings: [] };
      sectionsByNbr.set(nbr, { course, section, weekend: false });
    }
    const entry = sectionsByNbr.get(nbr);
    const instructor = r.Instructor.trim();
    if (instructor && !entry.section.instructors.includes(instructor)) entry.section.instructors.push(instructor);

    if (WEEKEND_COLUMNS.some((c) => r[c] && r[c].trim())) entry.weekend = true;
    const days = Object.keys(DAY_COLUMNS).filter((c) => r[c] && r[c].trim()).map((c) => DAY_COLUMNS[c]);
    const time = parseTimeRange(r.Time);
    if (!time || !days.length) continue; // ARR or placeholder: this row has no weekly slot

    const location = r.Location.trim();
    const meeting = { days, start: time.start, end: time.end, ...(location ? { location } : {}) };
    const dup = entry.section.meetings.some(
      (m) => m.days.join() === days.join() && m.start === meeting.start && m.end === meeting.end
    );
    if (!dup) entry.section.meetings.push(meeting);
    keptRows.push(r);
  }

  // Attach finished sections to their courses; drop ones we can't schedule.
  for (const { course, section, weekend } of sectionsByNbr.values()) {
    if (weekend) { stats.weekend++; continue; }
    if (!section.meetings.length) { stats.noTime++; continue; }
    const out = { id: section.id, type: section.type, classNbr: section.classNbr };
    out.instructor = section.instructors.join("; ");
    if (section.meetings.length === 1) Object.assign(out, section.meetings[0]);
    else out.meetings = section.meetings;
    course.sections.push(out);
  }

  const list = [...courses.values()].filter((c) => c.sections.length > 0);
  for (const c of list) c.sections.sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  list.sort((a, b) => compareCodes(a.code, b.code));

  return {
    term: mostCommon(records.map((r) => r.Term)),
    termStart: isoDate(mostCommon(keptRows.map((r) => r["Start Date"]))),
    termEnd: isoDate(mostCommon(keptRows.map((r) => r["End Date"]))),
    courses: list,
    stats: { ...stats, courses: list.length, sections: list.reduce((n, c) => n + c.sections.length, 0) },
  };
}

module.exports = { parseCSV, toRecords, parseTimeRange, courseCode, parseCredits, isoDate, convertRecords, DEFAULT_SESSIONS };
