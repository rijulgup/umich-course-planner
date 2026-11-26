#!/usr/bin/env node
/**
 * Convert the UM Registrar's Schedule of Classes CSV into src/courses-data.js.
 *
 *   node scripts/convert-registrar-csv.js path/to/schedule.csv [output.js] [--all-sessions]
 *
 * By default only the "Regular Academic Session" (full term) is kept.
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { toRecords, convertRecords, DEFAULT_SESSIONS } = require("./registrar.js");
const { validateCourses } = require("../src/scheduler.js");

const args = process.argv.slice(2);
const allSessions = args.includes("--all-sessions");
const [input, output = path.join(__dirname, "..", "src", "courses-data.js")] = args.filter((a) => !a.startsWith("--"));
if (!input) {
  console.error("Usage: node scripts/convert-registrar-csv.js <schedule.csv> [output.js] [--all-sessions]");
  process.exit(1);
}

const records = toRecords(fs.readFileSync(input, "utf8"));
const sessions = allSessions ? [...new Set(records.map((r) => r.Session))] : DEFAULT_SESSIONS;
const { term, termStart, termEnd, courses, stats } = convertRecords(records, { sessions });
validateCourses(courses);

const header = `/**
 * ${term} course data, generated from the UM Registrar's Schedule of Classes
 * by scripts/convert-registrar-csv.js on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.
 * Sessions: ${sessions.join(", ")}.
 * Sections with no fixed weekday time (ARR, independent study, weekend) are left out.
 */
`;
// One course per line keeps the file diffable without being huge.
const body = courses.map((c) => "    " + JSON.stringify(c)).join(",\n");
const meta = { term, termStart, termEnd, source: "UM Registrar Schedule of Classes" };
const js = `${header}(function (root) {
  const COURSE_DATA = ${JSON.stringify(meta).slice(0, -1)}, "courses": [
${body}
  ]};
  if (typeof module !== "undefined" && module.exports) module.exports = { COURSE_DATA };
  else root.COURSE_DATA = COURSE_DATA;
})(typeof window !== "undefined" ? window : globalThis);
`;
fs.writeFileSync(output, js);

console.log(`${term}: ${stats.courses} courses, ${stats.sections} sections -> ${path.relative(process.cwd(), output)} (${(js.length / 1024 / 1024).toFixed(2)} MB)`);
console.log(`Term dates: ${termStart} to ${termEnd}`);
console.log(`Skipped: ${stats.otherSession} rows in other sessions, ${stats.skippedComponent} IND/MID rows, ` +
  `${stats.noTime} sections with no fixed time, ${stats.weekend} sections meeting on weekends`);
