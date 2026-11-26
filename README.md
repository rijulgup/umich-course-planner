# UMich Course Planner

Pick your classes and see every schedule with no time conflicts, ranked by your preferences, on a weekly calendar you can export to Google Calendar.

**Live demo:** _add your GitHub Pages link here_

![Screenshot of the planner showing a ranked weekly schedule](docs/screenshot.png)

## Features

- Search the course list and add or remove courses
- Hard preferences: earliest start, latest end, days off
- Generates **every** valid schedule and ranks them (fewest gaps, fewest days on campus, fewest early classes)
- Mon–Fri calendar from 8 AM to 9 PM, a color per course, previous/next buttons (or ← / → keys)
- Prerequisite warnings based on the courses you've completed (`EECS 183|ENGR 101` means either counts)
- Explains failures: which course parts have no section that fits, or which courses clash with each other
- Export the current schedule to a `.ics` file with weekly repeating events (works with Google Calendar, Apple Calendar and Outlook)
- Import your own course list as JSON (same format as `src/courses.js`)
- Remembers your selections between visits (localStorage)

> Course times in `src/courses.js` are made-up samples, not official University of Michigan data.

## How it works

<!-- Rewrite this in your own words: you should be able to say it in an interview. -->

All of the logic is in [`src/scheduler.js`](src/scheduler.js), which has no UI code, so it can be unit tested in Node and reused by the page.

1. **Components.** Each course is split by section type, so EECS 280 becomes one group of lectures and one group of labs. A schedule needs one pick from every group.
2. **Hard filters.** Sections that start too early, end too late, or meet on a day off are dropped. If a group ends up empty, the planner reports it as *blocked* instead of searching.
3. **Most constrained first.** Groups are sorted so the one with the fewest options is searched first. Dead ends then show up near the top of the search tree, where cutting them off saves the most work.
4. **Backtracking.** Pick a section for the first group. If it clashes with anything already picked, skip it; otherwise recurse into the next group. After each branch, undo the pick and try the next option. Every time all groups have a pick, that's a valid schedule.
5. **Ranking** (lower is better): minutes of gaps between classes + 60 per day on campus + 1 per minute of class before 10 AM.

Two sections conflict when they share a day and `a.start < b.end && b.start < a.end`, so back-to-back classes (11:00 end, 11:00 start) are allowed.

When nothing works and no single group is blocked, the planner re-runs the search with each course removed to tell you which course is causing the clash.

## Run it

No build step and no dependencies. Open `index.html` in a browser.

## Tests

Requires Node 18+.

```bash
npm test
```

The tests in `tests/scheduler.test.js` cover conflict detection (overlap, back-to-back, different days), that every generated schedule is conflict-free, that the search finds exactly as many schedules as a brute-force check, ranking order, the time and day filters, blocked-component reporting, prerequisite checks, JSON validation and `.ics` output.

## Project layout

```
index.html              page structure: left panel + calendar
src/scheduler.js        all scheduling logic (no UI)
src/courses.js          sample course data
src/app.js              UI: reads inputs, calls Scheduler, draws the calendar
src/styles.css          Michigan blue and maize styling
tests/scheduler.test.js unit tests (node:test)
```

## Built with Claude Code

<!-- Describe how you used it: planning the data model, generating the first draft, asking it to explain the algorithm, writing tests, etc. -->

## What's next

- Real Michigan course data
- Smarter ranking with adjustable weights (e.g. prefer lunch breaks)
- Saving and comparing multiple plans
