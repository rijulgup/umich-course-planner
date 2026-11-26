/**
 * scheduler.js: all of the scheduling logic, with no UI code.
 *
 * Works in the browser (window.Scheduler) and in Node (module.exports),
 * so the same code is used by the page and by the unit tests.
 *
 * Data model
 *   course  = { code, title, credits, prereqs: ["EECS 183|ENGR 101", ...], sections: [...] }
 *   section = { id, type: "LEC" | "DIS" | "LAB" | ..., days: ["Mo","We"], start: "10:30", end: "12:00", instructor }
 *
 * A valid schedule picks exactly one section of every type a course has
 * (e.g. one LEC and one LAB for EECS 280) with no two picks overlapping.
 */
(function (root) {
  "use strict";

  const DAYS = ["Mo", "Tu", "We", "Th", "Fr"];
  const DAY_NAMES = { Mo: "Monday", Tu: "Tuesday", We: "Wednesday", Th: "Thursday", Fr: "Friday" };

  const DEFAULT_PREFS = {
    earliest: "08:00", // no class may start before this
    latest: "21:00", // no class may end after this
    daysOff: [], // e.g. ["Fr"]
    maxResults: 5000, // safety cap so huge searches stay fast
  };

  const DEFAULT_WEIGHTS = {
    gapMinute: 1, // 1 point per minute of gap between classes on the same day
    campusDay: 60, // 60 points per day you have to be on campus
    earlyMinute: 1, // 1 point per minute a class meets before 10:00 AM
  };
  const EARLY_CUTOFF = 10 * 60; // 10:00 AM in minutes

  // ---------------------------------------------------------------------------
  // Time helpers
  // ---------------------------------------------------------------------------

  /** "13:30" -> 810 (minutes after midnight). */
  function toMinutes(hhmm) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
    if (!match) throw new Error(`Invalid time "${hhmm}" (expected HH:MM)`);
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h > 23 || m > 59) throw new Error(`Invalid time "${hhmm}"`);
    return h * 60 + m;
  }

  /** 810 -> "1:30 PM". */
  function formatTime(minutes) {
    const h24 = Math.floor(minutes / 60);
    const m = minutes % 60;
    const suffix = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
  }

  /** 90 -> "1.5 hrs", 45 -> "45 min". */
  function formatDuration(minutes) {
    if (minutes === 0) return "no gaps";
    if (minutes < 60) return `${minutes} min of gaps`;
    const hrs = Math.round((minutes / 60) * 10) / 10;
    return `${hrs} hr${hrs === 1 ? "" : "s"} of gaps`;
  }

  // ---------------------------------------------------------------------------
  // Conflict detection
  // ---------------------------------------------------------------------------

  /**
   * Two sections conflict if they share a day and their time ranges overlap.
   * Ranges are half-open, so back-to-back classes (one ends 11:00, the next
   * starts 11:00) do NOT conflict:  a.start < b.end && b.start < a.end
   */
  function sectionsConflict(a, b) {
    const sharesDay = a.days.some((d) => b.days.includes(d));
    if (!sharesDay) return false;
    const aStart = toMinutes(a.start), aEnd = toMinutes(a.end);
    const bStart = toMinutes(b.start), bEnd = toMinutes(b.end);
    return aStart < bEnd && bStart < aEnd;
  }

  // ---------------------------------------------------------------------------
  // Step 1 + 2: components and hard filters
  // ---------------------------------------------------------------------------

  /** Does this section satisfy the hard time/day preferences? */
  function sectionAllowed(section, prefs) {
    const p = { ...DEFAULT_PREFS, ...prefs };
    if (toMinutes(section.start) < toMinutes(p.earliest)) return false;
    if (toMinutes(section.end) > toMinutes(p.latest)) return false;
    if (section.days.some((d) => p.daysOff.includes(d))) return false;
    return true;
  }

  /**
   * Split each course into components: one per section type.
   * EECS 280 -> [{course, type:"LEC", options:[...]}, {course, type:"LAB", options:[...]}]
   * `options` holds only sections that pass the hard filters; `total` is the
   * unfiltered count, used to explain why a component is blocked.
   */
  function buildComponents(courses, prefs) {
    const components = [];
    for (const course of courses) {
      const byType = new Map();
      for (const section of course.sections) {
        if (!byType.has(section.type)) byType.set(section.type, []);
        byType.get(section.type).push(section);
      }
      for (const [type, sections] of byType) {
        components.push({
          course,
          type,
          total: sections.length,
          options: sections.filter((s) => sectionAllowed(s, prefs)),
        });
      }
    }
    return components;
  }

  // ---------------------------------------------------------------------------
  // Step 5: scoring (lower is better)
  // ---------------------------------------------------------------------------

  /** Gap minutes, days on campus and early-class minutes for one schedule. */
  function scheduleStats(schedule) {
    const byDay = {};
    for (const { section } of schedule) {
      for (const d of section.days) {
        (byDay[d] = byDay[d] || []).push([toMinutes(section.start), toMinutes(section.end)]);
      }
    }
    let gapMinutes = 0;
    let earlyMinutes = 0;
    let earliestStart = Infinity;
    let latestEnd = -Infinity;
    for (const blocks of Object.values(byDay)) {
      blocks.sort((x, y) => x[0] - y[0]);
      for (let i = 0; i < blocks.length; i++) {
        const [start, end] = blocks[i];
        if (i > 0) gapMinutes += Math.max(0, start - blocks[i - 1][1]);
        earlyMinutes += Math.max(0, Math.min(end, EARLY_CUTOFF) - start);
        earliestStart = Math.min(earliestStart, start);
        latestEnd = Math.max(latestEnd, end);
      }
    }
    const daysOnCampus = Object.keys(byDay).length;
    return { gapMinutes, daysOnCampus, earlyMinutes, earliestStart, latestEnd };
  }

  /** score = gap minutes + 60 per campus day + 1 per minute before 10 AM. */
  function scoreSchedule(schedule, weights) {
    const w = { ...DEFAULT_WEIGHTS, ...weights };
    const s = scheduleStats(schedule);
    return s.gapMinutes * w.gapMinute + s.daysOnCampus * w.campusDay + s.earlyMinutes * w.earlyMinute;
  }

  // ---------------------------------------------------------------------------
  // Steps 3 + 4: ordering and backtracking search
  // ---------------------------------------------------------------------------

  /**
   * Find every conflict-free schedule for `courses` under `prefs`.
   *
   * Returns {
   *   schedules: [{ picks: [{course, type, section}], score, stats }], // best first
   *   blocked:   [{ course, type, total }],  // components with zero allowed sections
   *   truncated: boolean,                    // hit prefs.maxResults
   *   explored:  number,                     // search nodes visited (for curiosity)
   * }
   */
  function generateSchedules(courses, prefs = {}, weights = {}) {
    const p = { ...DEFAULT_PREFS, ...prefs };

    // Step 1 + 2: break courses into components and apply the hard filters.
    const components = buildComponents(courses, p);

    // A component with no allowed sections makes every schedule impossible.
    // Report it instead of searching.
    const blocked = components
      .filter((c) => c.options.length === 0)
      .map(({ course, type, total }) => ({ course, type, total }));
    if (blocked.length > 0 || components.length === 0) {
      return { schedules: [], blocked, truncated: false, explored: 0 };
    }

    // Step 3: most-constrained-first. Components with the fewest options go
    // first, so a dead end is discovered near the top of the tree, where
    // pruning it cuts off the most work.
    components.sort((a, b) => a.options.length - b.options.length);

    // Step 4: backtracking search.
    const results = [];
    const picks = []; // current partial schedule
    let explored = 0;
    let truncated = false;

    function backtrack(index) {
      if (results.length >= p.maxResults) {
        truncated = true;
        return;
      }
      // Every component has a pick: this is a complete, valid schedule.
      if (index === components.length) {
        results.push(picks.slice());
        return;
      }
      const component = components[index];
      for (const section of component.options) {
        explored++;
        // Skip any section that clashes with something already picked.
        if (picks.some((pick) => sectionsConflict(pick.section, section))) continue;
        picks.push({ course: component.course, type: component.type, section }); // choose
        backtrack(index + 1); //                                                    explore
        picks.pop(); //                                                             un-choose
        if (truncated) return;
      }
    }
    backtrack(0);

    // Step 5: score and sort best first. Ties are broken by an earlier finish.
    const schedules = results
      .map((picksForSchedule) => ({
        picks: sortPicks(picksForSchedule, courses),
        score: scoreSchedule(picksForSchedule, weights),
        stats: scheduleStats(picksForSchedule),
      }))
      .sort((a, b) => a.score - b.score || a.stats.latestEnd - b.stats.latestEnd);

    return { schedules, blocked, truncated, explored };
  }

  /** Put picks back in the user's course order (search order is internal). */
  function sortPicks(picks, courses) {
    const order = new Map(courses.map((c, i) => [c.code, i]));
    return picks
      .slice()
      .sort((a, b) => order.get(a.course.code) - order.get(b.course.code) || a.type.localeCompare(b.type));
  }

  /**
   * When there are zero schedules but nothing is individually blocked, the
   * courses clash with each other. Find which single course, if dropped,
   * would let at least one schedule exist.
   */
  function findConflictingCourses(courses, prefs = {}) {
    if (courses.length < 2) return [];
    const quick = { ...prefs, maxResults: 1 };
    return courses.filter((course) => {
      const rest = courses.filter((c) => c !== course);
      return generateSchedules(rest, quick).schedules.length > 0;
    });
  }

  // ---------------------------------------------------------------------------
  // Prerequisites
  // ---------------------------------------------------------------------------

  /**
   * Returns [{ course, missing: ["EECS 183 or ENGR 101", ...] }] for every
   * course whose prereqs aren't met by `completed` or by another course in
   * the same plan (taking it concurrently doesn't count, so only `completed`).
   */
  function checkPrereqs(courses, completed) {
    const done = new Set(completed.map(normalizeCode));
    const warnings = [];
    for (const course of courses) {
      const missing = (course.prereqs || []).filter(
        (req) => !req.split("|").some((alt) => done.has(normalizeCode(alt)))
      );
      if (missing.length) {
        warnings.push({ course, missing: missing.map((r) => r.split("|").join(" or ")) });
      }
    }
    return warnings;
  }

  /** " eecs280 " -> "EECS 280" so user input matches course codes. */
  function normalizeCode(code) {
    const m = /^\s*([A-Za-z]+)\s*(\d+[A-Za-z]?)\s*$/.exec(String(code));
    return m ? `${m[1].toUpperCase()} ${m[2].toUpperCase()}` : String(code).trim().toUpperCase();
  }

  // ---------------------------------------------------------------------------
  // Validation for imported JSON
  // ---------------------------------------------------------------------------

  /** Throws a readable Error if `data` is not a valid list of courses. */
  function validateCourses(data) {
    if (!Array.isArray(data)) throw new Error("Expected a JSON array of courses.");
    const seen = new Set();
    data.forEach((course, i) => {
      const where = `Course #${i + 1}${course && course.code ? ` (${course.code})` : ""}`;
      if (!course || typeof course.code !== "string" || !course.code.trim()) {
        throw new Error(`${where}: missing "code".`);
      }
      if (seen.has(course.code)) throw new Error(`${where}: duplicate course code.`);
      seen.add(course.code);
      if (!Array.isArray(course.sections) || course.sections.length === 0) {
        throw new Error(`${where}: needs a non-empty "sections" array.`);
      }
      if (course.prereqs !== undefined && !Array.isArray(course.prereqs)) {
        throw new Error(`${where}: "prereqs" must be an array.`);
      }
      course.sections.forEach((s, j) => {
        const sw = `${where}, section #${j + 1}`;
        if (!s || !s.id || !s.type) throw new Error(`${sw}: needs "id" and "type".`);
        if (!Array.isArray(s.days) || s.days.length === 0 || s.days.some((d) => !DAYS.includes(d))) {
          throw new Error(`${sw}: "days" must use ${DAYS.join(", ")}.`);
        }
        let start, end;
        try {
          start = toMinutes(s.start);
          end = toMinutes(s.end);
        } catch (e) {
          throw new Error(`${sw}: ${e.message}`);
        }
        if (end <= start) throw new Error(`${sw}: end must be after start.`);
      });
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // Calendar export (.ics)
  // ---------------------------------------------------------------------------

  const ICS_DAY = { Mo: "MO", Tu: "TU", We: "WE", Th: "TH", Fr: "FR" };
  const JS_DAY = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };

  function icsEscape(text) {
    return String(text).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  /**
   * Build an iCalendar file with one weekly-repeating event per section.
   * termStart / termEnd are "YYYY-MM-DD". Times are in America/Detroit.
   */
  function toICS(schedule, { termStart, termEnd, location = "University of Michigan" } = {}) {
    if (!termStart || !termEnd) throw new Error("termStart and termEnd are required.");
    const [sy, sm, sd] = termStart.split("-").map(Number);
    const [ey, em, ed] = termEnd.split("-").map(Number);
    const until = `${ey}${pad(em)}${pad(ed)}T235959`;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//UMich Course Planner//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VTIMEZONE",
      "TZID:America/Detroit",
      "BEGIN:DAYLIGHT",
      "TZOFFSETFROM:-0500",
      "TZOFFSETTO:-0400",
      "TZNAME:EDT",
      "DTSTART:19700308T020000",
      "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
      "END:DAYLIGHT",
      "BEGIN:STANDARD",
      "TZOFFSETFROM:-0400",
      "TZOFFSETTO:-0500",
      "TZNAME:EST",
      "DTSTART:19701101T020000",
      "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
      "END:STANDARD",
      "END:VTIMEZONE",
    ];

    for (const { course, type, section } of schedule) {
      // DTSTART must fall on one of the meeting days: find the first one on or
      // after the term start.
      const first = new Date(Date.UTC(sy, sm - 1, sd));
      const wanted = section.days.map((d) => JS_DAY[d]);
      while (!wanted.includes(first.getUTCDay())) first.setUTCDate(first.getUTCDate() + 1);
      const date = `${first.getUTCFullYear()}${pad(first.getUTCMonth() + 1)}${pad(first.getUTCDate())}`;
      const hhmm = (t) => {
        const m = toMinutes(t);
        return `${pad(Math.floor(m / 60))}${pad(m % 60)}00`;
      };
      const uid = `${course.code}-${type}-${section.id}-${termStart}`.replace(/\s+/g, "") + "@umich-course-planner";
      lines.push(
        "BEGIN:VEVENT",
        `UID:${uid}`,
        `DTSTAMP:${stamp}`,
        `SUMMARY:${icsEscape(`${course.code} ${type}`)}`,
        `DESCRIPTION:${icsEscape(`${course.title || ""}\nSection ${section.id}${section.instructor ? ` · ${section.instructor}` : ""}`)}`,
        `LOCATION:${icsEscape(location)}`,
        `DTSTART;TZID=America/Detroit:${date}T${hhmm(section.start)}`,
        `DTEND;TZID=America/Detroit:${date}T${hhmm(section.end)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${section.days.map((d) => ICS_DAY[d]).join(",")};UNTIL=${until}`,
        "END:VEVENT"
      );
    }
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  }

  const Scheduler = {
    DAYS,
    DAY_NAMES,
    DEFAULT_PREFS,
    DEFAULT_WEIGHTS,
    toMinutes,
    formatTime,
    formatDuration,
    sectionsConflict,
    sectionAllowed,
    buildComponents,
    scheduleStats,
    scoreSchedule,
    generateSchedules,
    findConflictingCourses,
    checkPrereqs,
    normalizeCode,
    validateCourses,
    toICS,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = Scheduler;
  } else {
    root.Scheduler = Scheduler;
  }
})(typeof window !== "undefined" ? window : globalThis);
