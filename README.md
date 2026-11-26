# UMich Course Planner

Pick your University of Michigan classes and see the best conflict-free schedules, ranked by your preferences, on a weekly calendar you can export to Google Calendar. Uses real Fall 2026 section data from the Registrar (4,381 courses, 11,454 sections).

**Live demo:** https://rijulgup.github.io/umich-course-planner/

![Screenshot of the planner showing a ranked weekly schedule](docs/screenshot.png)

## Features

- Search 4,000+ real courses by code or title
- Hard preferences: earliest start, latest end, days off
- Finds the best 200 conflict-free schedules and ranks them (fewest gaps, fewest days on campus, fewest early classes)
- Mon–Fri calendar with a color per course and room locations, previous/next buttons (or ← / → keys)
- A table of the sections in each schedule with **class numbers**, ready for registering in Wolverine Access
- Prerequisite warnings when the course data includes prerequisites (the sample data does; the Registrar file doesn't)
- Explains failures: which course parts have no section that fits, or which courses clash with each other
- Export the current schedule to a `.ics` file with weekly repeating events (works with Google Calendar, Apple Calendar and Outlook)
- Import your own course list as JSON (same format as `src/courses.js`)
- Remembers your selections between visits (localStorage)

> Course data comes from the UM Registrar's Schedule of Classes. Sections with arranged times (ARR), independent study and weekend meetings are left out, as are half-term and other short sessions. Always confirm in Wolverine Access before registering. `src/courses.js` holds made-up sample data used by the tests.

## How it works

<!-- Rewrite this in your own words: you should be able to say it in an interview. -->

All of the logic is in [`src/scheduler.js`](src/scheduler.js), which has no UI code, so it can be unit tested in Node and reused by the page.

1. **Components.** Each course is split by section type, so EECS 280 becomes one group of lectures and one group of labs. A schedule needs one pick from every group.
2. **Hard filters.** Sections that start too early, end too late, or meet on a day off are dropped. If a group ends up empty, the planner reports it as *blocked* instead of searching.
3. **Most constrained first.** Groups are sorted so the one with the fewest options is searched first. Dead ends then show up near the top of the search tree, where cutting them off saves the most work.
4. **Merge identical sections.** Sections of the same group that meet at exactly the same times are interchangeable, so they're searched as one option (EECS 280 has four labs on Thursday 3:30–5:30).
5. **Backtracking.** Pick a section for the first group. If it clashes with anything already picked, skip it; otherwise recurse into the next group. After each branch, undo the pick and try the next option. Every time all groups have a pick, that's a valid schedule.
6. **Ranking** (lower is better): minutes of gaps between classes + 60 per day on campus + 1 per minute of class before 10 AM.
7. **Branch and bound.** With real data a normal 5-course load has over a million valid schedules, and listing them all took 16 seconds. So the search keeps only the best 200 (in a heap) and computes a *lower bound* for each partial schedule: campus days and early minutes only go up as classes are added, every remaining group adds at least its cheapest option, and a day's gaps can shrink by at most the class time still to come. If the bound can't beat the 200th-best schedule so far, the whole branch is skipped. That's still exact, and 5 courses now take about 0.15 s. A randomized test checks the results against brute force.

Two sections conflict when they share a day and `a.start < b.end && b.start < a.end`, so back-to-back classes (11:00 end, 11:00 start) are allowed.

When nothing works and no single group is blocked, the planner re-runs the search with each course removed to tell you which course is causing the clash.

## Run it

No build step and no dependencies. Open `index.html` in a browser.

## Updating the course data

1. Download the term's Schedule of Classes CSV from the Registrar (ro.umich.edu → Calendars → Schedule of Classes).
2. Convert it:

   ```bash
   node scripts/convert-registrar-csv.js path/to/schedule.csv
   ```

   This rewrites `src/courses-data.js` and prints how many sections were kept or skipped. Add `--all-sessions` to include half-term and short sessions.

## Tests

Requires Node 18+.

```bash
npm test
```

`tests/scheduler.test.js` covers conflict detection (overlap, back-to-back, different days, multi-meeting sections), that every schedule is conflict-free, that branch and bound returns the same top scores as brute force on random inputs, ranking order, filters, merging, blocked-component reporting, prerequisites, JSON validation and `.ics` output. `tests/registrar.test.js` covers the CSV converter, including Registrar time strings like `1030-12PM`.

## Project layout

```
index.html              page structure: left panel + calendar
src/scheduler.js        all scheduling logic (no UI)
src/courses-data.js     Fall 2026 data generated from the Registrar CSV
src/courses.js          sample course data (used by tests)
src/app.js              UI: reads inputs, calls Scheduler, draws the calendar
src/styles.css          Michigan blue and maize styling
scripts/                Registrar CSV converter
tests/                  unit tests (node:test)
```

## Built with Claude Code

<!-- Describe how you used it: planning the data model, generating the first draft, asking it to explain the algorithm, writing tests, etc. -->

## What's next

- Half-term courses (they can share a time slot if they're in different halves)
- Prerequisite data (the Registrar file doesn't include it)
- Run the search in a Web Worker so very large searches never freeze the page
- Smarter ranking with adjustable weights (e.g. prefer lunch breaks)
- Saving and comparing multiple plans
