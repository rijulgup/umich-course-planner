const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/scheduler.js");
const { SAMPLE_COURSES } = require("../src/courses.js");

const sec = (id, type, days, start, end) => ({ id, type, days, start, end, instructor: "T" });
const course = (code, sections, prereqs = []) => ({ code, title: code, credits: 4, prereqs, sections });
const pick = (...codes) => codes.map((c) => SAMPLE_COURSES.find((x) => x.code === c));

/** Every pair of picks in every schedule must be conflict-free. */
function assertConflictFree(schedules) {
  for (const { picks } of schedules) {
    for (let i = 0; i < picks.length; i++) {
      for (let j = i + 1; j < picks.length; j++) {
        assert.equal(S.sectionsConflict(picks[i].section, picks[j].section), false);
      }
    }
  }
}

describe("time helpers", () => {
  test("toMinutes parses HH:MM", () => {
    assert.equal(S.toMinutes("00:00"), 0);
    assert.equal(S.toMinutes("8:30"), 510);
    assert.equal(S.toMinutes("13:45"), 825);
  });
  test("toMinutes rejects bad input", () => {
    assert.throws(() => S.toMinutes("25:00"));
    assert.throws(() => S.toMinutes("noon"));
  });
  test("formatTime renders 12-hour clock", () => {
    assert.equal(S.formatTime(0), "12:00 AM");
    assert.equal(S.formatTime(630), "10:30 AM");
    assert.equal(S.formatTime(720), "12:00 PM");
    assert.equal(S.formatTime(810), "1:30 PM");
  });
});

describe("sectionsConflict", () => {
  test("overlapping sections on the same day conflict", () => {
    assert.equal(S.sectionsConflict(sec("1", "LEC", ["Mo"], "10:00", "11:30"), sec("2", "LEC", ["Mo"], "11:00", "12:00")), true);
  });
  test("one section inside another conflicts", () => {
    assert.equal(S.sectionsConflict(sec("1", "LEC", ["Tu"], "09:00", "12:00"), sec("2", "LAB", ["Tu"], "10:00", "11:00")), true);
  });
  test("back-to-back sections do not conflict", () => {
    assert.equal(S.sectionsConflict(sec("1", "LEC", ["Mo"], "10:00", "11:00"), sec("2", "LEC", ["Mo"], "11:00", "12:00")), false);
  });
  test("same time on different days does not conflict", () => {
    assert.equal(S.sectionsConflict(sec("1", "LEC", ["Mo", "We"], "10:00", "11:00"), sec("2", "LEC", ["Tu", "Th"], "10:00", "11:00")), false);
  });
  test("multi-day sections conflict if any one shared day overlaps", () => {
    assert.equal(S.sectionsConflict(sec("1", "LEC", ["Mo", "We"], "10:00", "11:00"), sec("2", "DIS", ["We", "Fr"], "10:30", "11:30")), true);
  });
});

describe("generateSchedules", () => {
  test("picks exactly one section per component", () => {
    const { schedules } = S.generateSchedules(pick("EECS 280", "ENGR 100"));
    assert.ok(schedules.length > 0);
    for (const s of schedules) {
      const keys = s.picks.map((p) => `${p.course.code}/${p.type}`).sort();
      assert.deepEqual(keys, ["ENGR 100/DIS", "ENGR 100/LAB", "ENGR 100/LEC", "EECS 280/LAB", "EECS 280/LEC"].sort());
    }
  });

  test("every generated schedule is conflict-free", () => {
    const { schedules } = S.generateSchedules(pick("EECS 280", "EECS 203", "MATH 214", "ECON 101", "STATS 250"));
    assert.ok(schedules.length > 0);
    assertConflictFree(schedules);
  });

  test("finds every valid schedule (matches brute force)", () => {
    const courses = pick("EECS 280", "EECS 203", "ECON 101");
    const comps = S.buildComponents(courses, {});
    let count = 0;
    (function brute(i, chosen) {
      if (i === comps.length) {
        const ok = chosen.every((a, x) => chosen.every((b, y) => x >= y || !S.sectionsConflict(a, b)));
        if (ok) count++;
        return;
      }
      for (const s of comps[i].options) brute(i + 1, [...chosen, s]);
    })(0, []);
    assert.equal(S.generateSchedules(courses).schedules.length, count);
  });

  test("results are sorted by score, best first", () => {
    const { schedules } = S.generateSchedules(pick("EECS 280", "EECS 203", "MATH 214"));
    for (let i = 1; i < schedules.length; i++) {
      assert.ok(schedules[i - 1].score <= schedules[i].score);
    }
  });

  test("earliest-time filter removes early sections", () => {
    const { schedules } = S.generateSchedules(pick("MATH 115", "EECS 203"), { earliest: "10:00" });
    assert.ok(schedules.length > 0);
    for (const s of schedules) for (const p of s.picks) assert.ok(S.toMinutes(p.section.start) >= 600);
  });

  test("latest-time filter removes late sections", () => {
    const { schedules } = S.generateSchedules(pick("EECS 280"), { latest: "17:00" });
    assert.ok(schedules.length > 0);
    for (const s of schedules) for (const p of s.picks) assert.ok(S.toMinutes(p.section.end) <= 17 * 60);
  });

  test("days-off filter keeps those days free", () => {
    const { schedules } = S.generateSchedules(pick("EECS 280", "EECS 203"), { daysOff: ["Fr"] });
    assert.ok(schedules.length > 0);
    for (const s of schedules) for (const p of s.picks) assert.ok(!p.section.days.includes("Fr"));
  });

  test("blocked components are reported", () => {
    const result = S.generateSchedules(pick("EECS 280", "MATH 214"), { daysOff: ["Fr"] });
    // EECS 280 has a Friday lab, but other lab times exist, so nothing is blocked.
    assert.equal(result.blocked.length, 0);

    const blocked = S.generateSchedules(pick("EECS 280"), { daysOff: ["Mo", "We", "Tu", "Th"] });
    assert.equal(blocked.schedules.length, 0);
    assert.deepEqual(blocked.blocked.map((b) => `${b.course.code} ${b.type}`), ["EECS 280 LEC"]);
  });

  test("courses that always clash give zero schedules and are identified", () => {
    const a = course("AAA 100", [sec("1", "LEC", ["Mo"], "10:00", "11:00")]);
    const b = course("BBB 100", [sec("1", "LEC", ["Mo"], "10:30", "11:30")]);
    const c = course("CCC 100", [sec("1", "LEC", ["Tu"], "10:00", "11:00")]);
    const result = S.generateSchedules([a, b, c]);
    assert.equal(result.schedules.length, 0);
    assert.equal(result.blocked.length, 0);
    assert.deepEqual(S.findConflictingCourses([a, b, c]).map((x) => x.code), ["AAA 100", "BBB 100"]);
  });

  test("no courses returns no schedules", () => {
    assert.equal(S.generateSchedules([]).schedules.length, 0);
  });

  test("maxResults keeps only the best N", () => {
    const courses = pick("EECS 280", "EECS 203", "ECON 101");
    const all = S.generateSchedules(courses, { maxResults: 100000 }).schedules.map((s) => s.score);
    const top = S.generateSchedules(courses, { maxResults: 3 }).schedules.map((s) => s.score);
    assert.deepEqual(top, all.slice(0, 3));
  });

  test("sections at identical times are merged into one option", () => {
    const c = course("AAA 100", [
      sec("001", "LEC", ["Mo"], "10:00", "11:00"),
      sec("002", "LEC", ["Mo"], "10:00", "11:00"),
      sec("003", "LEC", ["Tu"], "10:00", "11:00"),
    ]);
    const { schedules } = S.generateSchedules([c]);
    assert.equal(schedules.length, 2);
    const merged = schedules.find((s) => s.picks[0].section.days[0] === "Mo").picks[0].section;
    assert.equal(merged.id, "001, 002");
    assert.deepEqual(merged.sections.map((x) => x.id), ["001", "002"]);
  });

  test("sections with several meetings conflict on any of them", () => {
    const a = course("AAA 100", [
      { id: "1", type: "SEM", meetings: [
        { days: ["Th"], start: "14:00", end: "16:00" },
        { days: ["Th"], start: "16:00", end: "17:00" },
      ] },
    ]);
    const b = course("BBB 100", [sec("1", "LEC", ["Th"], "16:30", "17:30"), sec("2", "LEC", ["Th"], "17:00", "18:00")]);
    const { schedules } = S.generateSchedules([a, b]);
    assert.equal(schedules.length, 1);
    assert.equal(schedules[0].picks[1].section.id, "2");
    assert.equal(schedules[0].stats.gapMinutes, 0);
  });

  test("branch and bound returns the same top scores as brute force", () => {
    // Seeded random instances; brute force enumerates every combination.
    let seed = 42;
    const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    for (let trial = 0; trial < 40; trial++) {
      const courses = [];
      for (let c = 0; c < 2 + rand(3); c++) {
        const sections = [];
        for (const type of ["LEC", "DIS", "LAB"].slice(0, 1 + rand(3))) {
          for (let k = 0; k < 1 + rand(5); k++) {
            const days = S.DAYS.filter(() => rand(3) === 0);
            if (!days.length) days.push(S.DAYS[rand(5)]);
            const start = 8 * 60 + 30 * rand(20);
            const fmt = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
            sections.push(sec(`${type}${k}`, type, days, fmt(start), fmt(start + 60 + 30 * rand(3))));
          }
        }
        courses.push(course(`C ${c}`, sections));
      }
      const comps = S.buildComponents(courses, {});
      const scores = [];
      (function brute(i, chosen) {
        if (i === comps.length) {
          const ok = chosen.every((a, x) => chosen.every((b, y) => x >= y || !S.sectionsConflict(a.section, b.section)));
          if (ok) scores.push(S.scoreSchedule(chosen));
          return;
        }
        for (const section of comps[i].options) brute(i + 1, [...chosen, { section }]);
      })(0, []);
      scores.sort((a, b) => a - b);
      const keep = 1 + rand(10);
      const got = S.generateSchedules(courses, { maxResults: keep }).schedules.map((s) => s.score);
      assert.deepEqual(got, scores.slice(0, keep), `trial ${trial}`);
    }
  });

  test("hasSchedule stops at the first valid schedule", () => {
    assert.equal(S.hasSchedule(pick("EECS 280", "EECS 203")), true);
    assert.equal(S.hasSchedule(pick("EECS 280"), { daysOff: ["Mo", "Tu", "We", "Th"] }), false);
  });
});

describe("scoring", () => {
  const wrap = (sections) => sections.map((section) => ({ course: { code: "X" }, type: section.type, section }));

  test("counts gap minutes, campus days and early minutes", () => {
    const sched = wrap([
      sec("1", "LEC", ["Mo"], "09:00", "10:00"), // 60 early minutes
      sec("2", "LEC", ["Mo"], "11:00", "12:00"), // 60 gap minutes
      sec("3", "LEC", ["We"], "13:00", "14:00"),
    ]);
    const stats = S.scheduleStats(sched);
    assert.equal(stats.gapMinutes, 60);
    assert.equal(stats.daysOnCampus, 2);
    assert.equal(stats.earlyMinutes, 60);
    assert.equal(S.scoreSchedule(sched), 60 + 2 * 60 + 60);
  });

  test("fewer days on campus scores better", () => {
    const twoDays = wrap([sec("1", "LEC", ["Mo", "We"], "12:00", "13:00")]);
    const threeDays = wrap([sec("1", "LEC", ["Mo", "We", "Fr"], "12:00", "13:00")]);
    assert.ok(S.scoreSchedule(twoDays) < S.scoreSchedule(threeDays));
  });
});

describe("prerequisites", () => {
  test("OR prereqs are satisfied by either option", () => {
    const [eecs280] = pick("EECS 280");
    assert.deepEqual(S.checkPrereqs([eecs280], ["ENGR 101", "MATH 115"]), []);
    assert.deepEqual(S.checkPrereqs([eecs280], ["eecs183", "math 115"]), []);
  });
  test("missing prereqs are listed readably", () => {
    const [eecs280] = pick("EECS 280");
    const warnings = S.checkPrereqs([eecs280], ["MATH 115"]);
    assert.equal(warnings.length, 1);
    assert.deepEqual(warnings[0].missing, ["EECS 183 or ENGR 101"]);
  });
});

describe("validateCourses", () => {
  test("accepts the sample data", () => {
    assert.equal(S.validateCourses(SAMPLE_COURSES), true);
  });
  test("rejects malformed data with a helpful message", () => {
    assert.throws(() => S.validateCourses({}), /array/);
    assert.throws(() => S.validateCourses([{ code: "X 1", sections: [] }]), /sections/);
    assert.throws(() => S.validateCourses([course("X 1", [sec("1", "LEC", ["Sa"], "10:00", "11:00")])]), /days/);
    assert.throws(() => S.validateCourses([course("X 1", [sec("1", "LEC", ["Mo"], "11:00", "10:00")])]), /end must be after/);
  });
});

describe("toICS", () => {
  test("creates one weekly event per section starting on a meeting day", () => {
    const [eecs280] = pick("EECS 280");
    const sched = [
      { course: eecs280, type: "LEC", section: eecs280.sections[0] }, // Mo/We 10:30
      { course: eecs280, type: "LAB", section: eecs280.sections[3] }, // Fr 10:30
    ];
    // 2027-01-06 is a Wednesday.
    const ics = S.toICS(sched, { termStart: "2027-01-06", termEnd: "2027-04-20" });
    assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
    assert.match(ics, /DTSTART;TZID=America\/Detroit:20270106T103000/);
    assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270420T235959/);
    assert.match(ics, /DTSTART;TZID=America\/Detroit:20270108T103000/); // first Friday
    assert.ok(ics.includes("\r\n"));
  });
});
