const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const R = require("../scripts/registrar.js");
const S = require("../src/scheduler.js");

describe("parseTimeRange", () => {
  const cases = {
    "1030-12PM": ["10:30", "12:00"],
    "12-130PM": ["12:00", "13:30"],
    "11-12PM": ["11:00", "12:00"],
    "1-230PM": ["13:00", "14:30"],
    "9-12PM": ["09:00", "12:00"],
    "830-10AM": ["08:30", "10:00"],
    "1130-1PM": ["11:30", "13:00"],
    "10-1130AM": ["10:00", "11:30"],
    "430-630PM": ["16:30", "18:30"],
    "7-10PM": ["19:00", "22:00"],
  };
  for (const [text, [start, end]] of Object.entries(cases)) {
    test(`${text} -> ${start}-${end}`, () => assert.deepEqual(R.parseTimeRange(text), { start, end }));
  }
  test("ARR, placeholders and junk give null", () => {
    assert.equal(R.parseTimeRange("ARR"), null);
    assert.equal(R.parseTimeRange("1-1AM"), null);
    assert.equal(R.parseTimeRange(""), null);
    assert.equal(R.parseTimeRange("13-2PM"), null);
  });
});

describe("helpers", () => {
  test("courseCode uses the abbreviation in parentheses", () => {
    assert.equal(R.courseCode("Electrical Engineering and Computer Science (EECS)", " 280"), "EECS 280");
  });
  test("parseCredits handles fixed and variable units", () => {
    assert.equal(R.parseCredits("4.00"), 4);
    assert.equal(R.parseCredits("1.00-4.00"), "1-4");
  });
  test("parseCSV handles quotes, commas and escaped quotes", () => {
    assert.deepEqual(R.parseCSV('a,b\r\n"x, y","say ""hi"""\n'), [["a", "b"], ["x, y", 'say "hi"']]);
  });
});

describe("convertRecords", () => {
  const header = "Term,Session,Acad Group,Class Nbr,Subject,Catalog Nbr,Section,Course Title,Component,Codes,M,T,W,TH,F,S,SU,Start Date,End Date,Time,Location,Instructor,Units,";
  const row = (nbr, sec, comp, days, time, extra = {}) => {
    const d = { M: "", T: "", W: "", TH: "", F: "", S: "", SU: "" };
    for (const k of days) d[k] = k;
    const f = {
      Session: "Regular Academic Session", Subject: "Electrical Engineering and Computer Science (EECS)",
      Catalog: " 280", Title: "Prog&Data Struct", Loc: "1670 BBB", Instr: "Smith", ...extra,
    };
    return ["Fall 2026", f.Session, "Engineering", nbr, f.Subject, f.Catalog, sec, f.Title, comp, "P  W",
      d.M, d.T, d.W, d.TH, d.F, d.S, d.SU, "08/31/2026", "12/11/2026", time, f.Loc, f.Instr, "4.00", ""]
      .map((v) => `"${v}"`).join(",");
  };
  const csv = [
    header,
    row("1", "001", "LEC", ["M", "W"], "1030-12PM"),
    row("2", "003", "LEC", [], "ARR"),
    row("3", "011", "LAB", ["F"], "830-1030AM"),
    row("4", "012", "LAB", ["TH"], "2-4PM", { Loc: "A" }),
    row("4", "012", "LAB", ["TH"], "4-5PM", { Loc: "B", Instr: "" }),
    row("5", "013", "LAB", ["S"], "10-12PM"),
    row("6", "100", "IND", [], "ARR"),
    row("7", "001", "LEC", ["T"], "9-10AM", { Session: "First 7 Week Session", Catalog: " 999" }),
  ].join("\r\n");

  const out = R.convertRecords(R.toRecords(csv));
  const eecs = out.courses.find((c) => c.code === "EECS 280");

  test("builds courses with term metadata", () => {
    assert.equal(out.term, "Fall 2026");
    assert.equal(out.termStart, "2026-08-31");
    assert.equal(out.termEnd, "2026-12-11");
    assert.deepEqual(out.courses.map((c) => c.code), ["EECS 280"]);
    assert.equal(eecs.credits, 4);
  });
  test("keeps timed sections and drops ARR, IND, weekend and other sessions", () => {
    assert.deepEqual(eecs.sections.map((s) => `${s.type} ${s.id}`), ["LAB 011", "LAB 012", "LEC 001"]);
    assert.equal(out.stats.noTime, 1);
    assert.equal(out.stats.weekend, 1);
    assert.equal(out.stats.otherSession, 1);
  });
  test("converts days and times", () => {
    const lec = eecs.sections.find((s) => s.id === "001");
    assert.deepEqual([lec.days, lec.start, lec.end, lec.location], [["Mo", "We"], "10:30", "12:00", "1670 BBB"]);
  });
  test("multi-row sections become one section with several meetings", () => {
    const lab = eecs.sections.find((s) => s.id === "012");
    assert.equal(lab.meetings.length, 2);
    assert.deepEqual(lab.meetings.map((m) => m.location), ["A", "B"]);
    assert.equal(lab.instructor, "Smith");
  });
  test("output passes the scheduler's validation and can be scheduled", () => {
    assert.equal(S.validateCourses(out.courses), true);
    assert.ok(S.generateSchedules(out.courses).schedules.length > 0);
  });
});
