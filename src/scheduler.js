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
 * A section that meets at more than one time (e.g. Th 2-4 PM and Th 4-5 PM in
 * different rooms) lists them in `meetings` instead of days/start/end:
 *   section = { id, type, instructor, meetings: [{ days, start, end, location }, ...] }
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
    maxResults: 200, // keep this many of the best schedules
    maxNodes: 10000000, // give up after this many search steps (keeps the page responsive)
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
  // Meetings
  // ---------------------------------------------------------------------------

  /** Every weekly meeting of a section, whichever form the data uses. */
  function meetingsOf(section) {
    if (Array.isArray(section.meetings)) return section.meetings;
    return [{ days: section.days, start: section.start, end: section.end, location: section.location }];
  }

  /** "Mo,We|10:30|12:00;Th|16:00|17:00": identical for sections at identical times. */
  function timeSignature(section) {
    return meetingsOf(section)
      .map((m) => `${m.days.join(",")}|${m.start}|${m.end}`)
      .sort()
      .join(";");
  }

  // ---------------------------------------------------------------------------
  // Conflict detection
  // ---------------------------------------------------------------------------

  /**
   * Two meetings conflict if they share a day and their time ranges overlap.
   * Ranges are half-open, so back-to-back classes (one ends 11:00, the next
   * starts 11:00) do NOT conflict:  a.start < b.end && b.start < a.end
   */
  function meetingsConflict(a, b) {
    const sharesDay = a.days.some((d) => b.days.includes(d));
    if (!sharesDay) return false;
    const aStart = toMinutes(a.start), aEnd = toMinutes(a.end);
    const bStart = toMinutes(b.start), bEnd = toMinutes(b.end);
    return aStart < bEnd && bStart < aEnd;
  }

  /** Two sections conflict if any meeting of one overlaps any meeting of the other. */
  function sectionsConflict(a, b) {
    const bMeetings = meetingsOf(b);
    return meetingsOf(a).some((ma) => bMeetings.some((mb) => meetingsConflict(ma, mb)));
  }

  // ---------------------------------------------------------------------------
  // Step 1 + 2: components and hard filters
  // ---------------------------------------------------------------------------

  /** Does this section satisfy the hard time/day preferences? */
  function sectionAllowed(section, prefs) {
    const p = { ...DEFAULT_PREFS, ...prefs };
    const earliest = toMinutes(p.earliest);
    const latest = toMinutes(p.latest);
    return meetingsOf(section).every(
      (m) => toMinutes(m.start) >= earliest && toMinutes(m.end) <= latest && !m.days.some((d) => p.daysOff.includes(d))
    );
  }

  /**
   * Sections of one component that meet at exactly the same times are
   * interchangeable for scheduling (EECS 280 may have four labs on Th
   * 3:30-5:30). Collapse each such group into one option so the search
   * doesn't produce the same calendar several times over. The option keeps
   * the first section's fields and lists every real section in `sections`.
   */
  function mergeEquivalent(sections) {
    const groups = new Map();
    for (const s of sections) {
      const key = timeSignature(s);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    return [...groups.values()].map((group) =>
      group.length === 1 ? group[0] : { ...group[0], id: group.map((s) => s.id).join(", "), sections: group }
    );
  }

  /**
   * Split each course into components: one per section type.
   * EECS 280 -> [{course, type:"LEC", options:[...]}, {course, type:"LAB", options:[...]}]
   * `options` holds only sections that pass the hard filters, with
   * same-time sections merged; `total` is the unfiltered section count, used
   * to explain why a component is blocked.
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
          options: mergeEquivalent(sections.filter((s) => sectionAllowed(s, prefs))),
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
      for (const m of meetingsOf(section)) {
        for (const d of m.days) {
          (byDay[d] = byDay[d] || []).push([toMinutes(m.start), toMinutes(m.end)]);
        }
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
  // Steps 3 + 4: ordering and backtracking search (with branch and bound)
  // ---------------------------------------------------------------------------

  const DAY_BIT = { Mo: 1, Tu: 2, We: 4, Th: 8, Fr: 16 };

  /**
   * Pre-compute what the search needs about one section option, as plain
   * numbers, so the inner loop never re-parses "10:30" strings.
   *   slots: [{ mask, start, end }]  (mask = bitmask of meeting days)
   *   days:  day codes it occupies (with repeats; used to count campus days)
   *   early: minutes of class before 10 AM, summed over the week
   */
  function prepareOption(section) {
    const slots = [];
    const days = [];
    let early = 0;
    let dayMask = 0;
    for (const m of meetingsOf(section)) {
      const start = toMinutes(m.start);
      const end = toMinutes(m.end);
      let mask = 0;
      for (const d of m.days) {
        mask |= DAY_BIT[d];
        days.push(d);
      }
      slots.push({ mask, start, end });
      dayMask |= mask;
      early += Math.max(0, Math.min(end, EARLY_CUTOFF) - start) * m.days.length;
    }
    return { section, slots, days, early, dayMask };
  }

  function popcount(n) {
    let c = 0;
    for (; n; n &= n - 1) c++;
    return c;
  }

  /**
   * Gap minutes for the chosen options, computed from numeric slots.
   * Called once per complete schedule, so it avoids allocating: blocks for
   * each day go into a shared scratch array and are insertion-sorted (a day
   * rarely has more than a handful of classes).
   */
  const scratchStart = new Int32Array(64);
  const scratchEnd = new Int32Array(64);
  function gapMinutesOf(options, perDay) {
    let total = 0;
    for (let bit = 1, day = 0; bit <= 16; bit <<= 1, day++) {
      let n = 0;
      for (const o of options) {
        if (!(o.dayMask & bit)) continue;
        for (const sl of o.slots) {
          if (!(sl.mask & bit) || n >= 64) continue;
          let j = n++;
          while (j > 0 && scratchStart[j - 1] > sl.start) {
            scratchStart[j] = scratchStart[j - 1];
            scratchEnd[j] = scratchEnd[j - 1];
            j--;
          }
          scratchStart[j] = sl.start;
          scratchEnd[j] = sl.end;
        }
      }
      let dayGap = 0;
      for (let i = 1; i < n; i++) dayGap += Math.max(0, scratchStart[i] - scratchEnd[i - 1]);
      if (perDay) perDay[day] = dayGap;
      total += dayGap;
    }
    return total;
  }

  function slotsConflict(a, b) {
    for (const x of a) for (const y of b) if (x.mask & y.mask && x.start < y.end && y.start < x.end) return true;
    return false;
  }

  /** Is schedule a better than b? Lower score wins; ties go to the earlier finish. */
  function better(a, b) {
    return a.score < b.score || (a.score === b.score && a.stats.latestEnd < b.stats.latestEnd);
  }

  /**
   * Find the best conflict-free schedules for `courses` under `prefs`.
   *
   * prefs.maxResults (default 200) is how many of the best schedules to keep.
   * The search is exhaustive except for branches that provably can't beat the
   * worst schedule already kept, so the results are the true top N.
   *
   * Returns {
   *   schedules: [{ picks: [{course, type, section}], score, stats }], // best first
   *   blocked:   [{ course, type, total }],  // components with zero allowed sections
   *   found:     number,                    // complete schedules reached by the search
   *   pruned:    boolean,                   // some branches were skipped by the bound
   *   truncated: boolean,                   // gave up after prefs.maxNodes (results may not be optimal)
   *   explored:  number,                    // search nodes visited
   * }
   */
  function generateSchedules(courses, prefs = {}, weights = {}) {
    const p = { ...DEFAULT_PREFS, ...prefs };
    const w = { ...DEFAULT_WEIGHTS, ...weights };

    // Step 1 + 2: break courses into components and apply the hard filters.
    const components = buildComponents(courses, p);

    // A component with no allowed sections makes every schedule impossible.
    // Report it instead of searching.
    const blocked = components
      .filter((c) => c.options.length === 0)
      .map(({ course, type, total }) => ({ course, type, total }));
    if (blocked.length > 0 || components.length === 0) {
      return { schedules: [], blocked, found: 0, pruned: false, truncated: false, explored: 0 };
    }

    // Step 3: most-constrained-first. Components with the fewest options go
    // first, so a dead end is discovered near the top of the tree, where
    // cutting it off saves the most work. Within a component, try options
    // with less early-morning time first so good schedules turn up sooner,
    // which tightens the bound below.
    const plan = components
      .map((c) => ({ ...c, prepared: c.options.map(prepareOption).sort((a, b) => a.early - b.early) }))
      .sort((a, b) => a.prepared.length - b.prepared.length);

    // Step 4: backtracking search with branch and bound.
    //
    // `best` holds the top maxResults schedules found so far, as a max-heap
    // (worst on top) so the current cut-off is always best[0].
    //
    // Lower bound on the final score of any schedule below a partial one:
    //   - campus days and early-morning minutes can only go UP as classes are
    //     added;
    //   - a day's gaps can only shrink by as much class time as the remaining
    //     components could still put on that day;
    //   - every component still to pick adds at least its cheapest option's
    //     early minutes (precomputed as a suffix sum);
    //   - and at least the fewest NEW campus days any of its options brings.
    // If that bound is already worse than the cut-off, nothing below this
    // branch can make the top list, so the whole branch is skipped.
    // Suffix tables for the bound, indexed by the next component to pick:
    //   minEarlyAfter[i]      least early minutes components i.. must add
    //   maxFillAfter[i][day]  most class minutes components i.. could add on a
    //                         day, i.e. the most they could shrink its gaps
    const minEarlyAfter = new Array(plan.length + 1).fill(0);
    const maxFillAfter = Array.from({ length: plan.length + 1 }, () => [0, 0, 0, 0, 0]);
    for (let i = plan.length - 1; i >= 0; i--) {
      minEarlyAfter[i] = minEarlyAfter[i + 1] + Math.min(...plan[i].prepared.map((o) => o.early));
      for (let day = 0; day < 5; day++) {
        let most = 0;
        for (const o of plan[i].prepared) {
          let minutes = 0;
          for (const sl of o.slots) if (sl.mask & (1 << day)) minutes += sl.end - sl.start;
          most = Math.max(most, minutes);
        }
        maxFillAfter[i][day] = maxFillAfter[i + 1][day] + most;
      }
    }
    const dayGaps = [0, 0, 0, 0, 0];
    const best = [];
    const picks = []; // current partial schedule, as prepared options
    const dayCount = { Mo: 0, Tu: 0, We: 0, Th: 0, Fr: 0 };
    let daysUsed = 0;
    let earlyMinutes = 0;
    let explored = 0;
    let found = 0;
    let pruned = false;
    let truncated = false;
    const keep = Math.max(1, p.maxResults);
    const maxNodes = p.maxNodes || 10000000;

    const heapUp = (i) => {
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!better(best[parent], best[i])) break;
        [best[parent], best[i]] = [best[i], best[parent]];
        i = parent;
      }
    };
    const heapDown = (i) => {
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let worst = i;
        if (l < best.length && better(best[worst], best[l])) worst = l;
        if (r < best.length && better(best[worst], best[r])) worst = r;
        if (worst === i) return;
        [best[worst], best[i]] = [best[i], best[worst]];
        i = worst;
      }
    };

    function record() {
      found++;
      const gaps = gapMinutesOf(picks);
      const score = gaps * w.gapMinute + daysUsed * w.campusDay + earlyMinutes * w.earlyMinute;
      // Cheap rejection before building any objects.
      if (best.length >= keep && score >= best[0].score) return;
      const chosen = picks.map((o, i) => ({ course: plan[i].course, type: plan[i].type, section: o.section }));
      const candidate = { picks: chosen, stats: scheduleStats(chosen), score };
      if (best.length < keep) {
        best.push(candidate);
        heapUp(best.length - 1);
      } else if (better(candidate, best[0])) {
        best[0] = candidate;
        heapDown(0);
      }
    }

    /** Lower bound on the final score for anything below the current picks. */
    function lowerBound(nextIndex) {
      let usedMask = 0;
      for (const d of DAYS) if (dayCount[d] > 0) usedMask |= DAY_BIT[d];
      let extraDays = 0;
      for (let i = nextIndex; i < plan.length; i++) {
        let fewest = 5;
        for (const o of plan[i].prepared) {
          const add = popcount(o.dayMask & ~usedMask);
          if (add < fewest) fewest = add;
          if (fewest === 0) break;
        }
        if (fewest > extraDays) extraDays = fewest;
      }
      // A day's gaps can shrink by at most the class time still to be added.
      gapMinutesOf(picks, dayGaps);
      let gaps = 0;
      for (let day = 0; day < 5; day++) gaps += Math.max(0, dayGaps[day] - maxFillAfter[nextIndex][day]);
      return (
        gaps * w.gapMinute +
        (daysUsed + extraDays) * w.campusDay +
        (earlyMinutes + minEarlyAfter[nextIndex]) * w.earlyMinute
      );
    }

    function backtrack(index) {
      // Every component has a pick: this is a complete, valid schedule.
      if (index === plan.length) {
        record();
        return;
      }
      // Value ordering: try options that add the fewest new campus days first,
      // so good schedules are found early and the cut-off tightens quickly.
      let usedMask = 0;
      for (const d of DAYS) if (dayCount[d] > 0) usedMask |= DAY_BIT[d];
      const ordered = plan[index].prepared
        .map((o) => ({ o, key: popcount(o.dayMask & ~usedMask) * w.campusDay + o.early * w.earlyMinute }))
        .sort((a, b) => a.key - b.key);
      for (const { o: option } of ordered) {
        if (++explored > maxNodes) {
          truncated = true;
          return;
        }
        // Skip any section that clashes with something already picked.
        if (picks.some((o) => slotsConflict(o.slots, option.slots))) continue;

        // choose
        picks.push(option);
        for (const d of option.days) if (dayCount[d]++ === 0) daysUsed++;
        earlyMinutes += option.early;

        // bound: explore only if this branch could still make the top list
        // (Strictly less: a branch that can at best tie the cut-off would only
        // swap in a schedule with the same score.)
        if (best.length < keep || lowerBound(index + 1) < best[0].score) backtrack(index + 1);
        else pruned = true;

        // un-choose
        earlyMinutes -= option.early;
        for (const d of option.days) if (--dayCount[d] === 0) daysUsed--;
        picks.pop();
        if (truncated) return;
      }
    }
    backtrack(0);

    // Step 5: sort best first and put picks back in the user's course order.
    const schedules = best
      .sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0))
      .map((s) => ({ ...s, picks: sortPicks(s.picks, courses) }));

    return { schedules, blocked, found, pruned, truncated, explored };
  }

  /** Plain backtracking that stops at the first valid schedule. */
  function hasSchedule(courses, prefs = {}) {
    const components = buildComponents(courses, prefs);
    if (!components.length || components.some((c) => c.options.length === 0)) return false;
    const plan = components.map((c) => c.options.map(prepareOption)).sort((a, b) => a.length - b.length);
    const picks = [];
    function backtrack(index) {
      if (index === plan.length) return true;
      for (const option of plan[index]) {
        if (picks.some((o) => slotsConflict(o.slots, option.slots))) continue;
        picks.push(option);
        const done = backtrack(index + 1);
        picks.pop();
        if (done) return true;
      }
      return false;
    }
    return backtrack(0);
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
    return courses.filter((course) => hasSchedule(courses.filter((c) => c !== course), prefs));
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
        if (s.meetings !== undefined && (!Array.isArray(s.meetings) || s.meetings.length === 0)) {
          throw new Error(`${sw}: "meetings" must be a non-empty array.`);
        }
        for (const m of meetingsOf(s)) {
          if (!Array.isArray(m.days) || m.days.length === 0 || m.days.some((d) => !DAYS.includes(d))) {
            throw new Error(`${sw}: "days" must use ${DAYS.join(", ")}.`);
          }
          let start, end;
          try {
            start = toMinutes(m.start);
            end = toMinutes(m.end);
          } catch (e) {
            throw new Error(`${sw}: ${e.message}`);
          }
          if (end <= start) throw new Error(`${sw}: end must be after start.`);
        }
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
      meetingsOf(section).forEach((meeting, k) => {
        // DTSTART must fall on one of the meeting days: find the first one on or
        // after the term start.
        const first = new Date(Date.UTC(sy, sm - 1, sd));
        const wanted = meeting.days.map((d) => JS_DAY[d]);
        while (!wanted.includes(first.getUTCDay())) first.setUTCDate(first.getUTCDate() + 1);
        const date = `${first.getUTCFullYear()}${pad(first.getUTCMonth() + 1)}${pad(first.getUTCDate())}`;
        const hhmm = (t) => {
          const m = toMinutes(t);
          return `${pad(Math.floor(m / 60))}${pad(m % 60)}00`;
        };
        const uid = `${course.code}-${type}-${section.id}-${k}-${termStart}`.replace(/[\s,]+/g, "") + "@umich-course-planner";
        lines.push(
          "BEGIN:VEVENT",
          `UID:${uid}`,
          `DTSTAMP:${stamp}`,
          `SUMMARY:${icsEscape(`${course.code} ${type}`)}`,
          `DESCRIPTION:${icsEscape(
            `${course.title || ""}\nSection ${section.id}` +
              (section.classNbr ? ` (class #${(section.sections || [section]).map((x) => x.classNbr).join(", ")})` : "") +
              (section.instructor ? ` · ${section.instructor}` : "")
          )}`,
          `LOCATION:${icsEscape(meeting.location || location)}`,
          `DTSTART;TZID=America/Detroit:${date}T${hhmm(meeting.start)}`,
          `DTEND;TZID=America/Detroit:${date}T${hhmm(meeting.end)}`,
          `RRULE:FREQ=WEEKLY;BYDAY=${meeting.days.map((d) => ICS_DAY[d]).join(",")};UNTIL=${until}`,
          "END:VEVENT"
        );
      });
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
    meetingsOf,
    meetingsConflict,
    sectionsConflict,
    sectionAllowed,
    mergeEquivalent,
    buildComponents,
    scheduleStats,
    scoreSchedule,
    generateSchedules,
    hasSchedule,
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
