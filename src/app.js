/**
 * app.js: UI only. Reads the inputs, calls Scheduler, draws the calendar.
 * All scheduling logic lives in scheduler.js.
 */
(function () {
  "use strict";

  const S = window.Scheduler;
  const STORAGE_KEY = "umich-course-planner:v1";
  const CAL_START = 8 * 60; // 8 AM
  const CAL_END = 21 * 60; // 9 PM
  const HOUR_PX = 48; // keep in sync with --hour in styles.css
  const COLORS = ["#1f6feb", "#c2410c", "#15803d", "#7e22ce", "#be123c", "#0e7490", "#a16207", "#4338ca", "#047857", "#9d174d"];

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    catalog: window.SAMPLE_COURSES,
    customCatalog: false,
    selected: [], // course codes, in the order added
    prefs: { earliest: "08:00", latest: "21:00", daysOff: [] },
    completed: "",
    termStart: "",
    termEnd: "",
    index: 0,
    result: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, children = []) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const child of [].concat(children)) node.append(child);
    return node;
  };

  // ---------------------------------------------------------------------------
  // Persistence (localStorage is a convenience; the app works without it)
  // ---------------------------------------------------------------------------
  function save() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          selected: state.selected,
          prefs: state.prefs,
          completed: state.completed,
          termStart: state.termStart,
          termEnd: state.termEnd,
          catalog: state.customCatalog ? state.catalog : null,
        })
      );
    } catch (_) { /* storage unavailable */ }
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved) return;
      if (Array.isArray(saved.catalog)) {
        S.validateCourses(saved.catalog);
        state.catalog = saved.catalog;
        state.customCatalog = true;
      }
      const codes = new Set(state.catalog.map((c) => c.code));
      state.selected = (saved.selected || []).filter((c) => codes.has(c));
      Object.assign(state.prefs, saved.prefs || {});
      state.completed = saved.completed || "";
      state.termStart = saved.termStart || "";
      state.termEnd = saved.termEnd || "";
    } catch (_) { /* ignore corrupt or unavailable storage */ }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const courseByCode = (code) => state.catalog.find((c) => c.code === code);
  const selectedCourses = () => state.selected.map(courseByCode).filter(Boolean);
  const colorFor = (code) => COLORS[Math.max(0, state.selected.indexOf(code)) % COLORS.length];

  function defaultTermDates() {
    // Guess the next UMich term: Winter starts early Jan, Fall late Aug.
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    if (m >= 8 || m === 0) {
      const wy = m === 0 ? y : y + 1;
      return [`${wy}-01-07`, `${wy}-04-22`];
    }
    return [`${y}-08-26`, `${y}-12-10`];
  }

  // ---------------------------------------------------------------------------
  // Rendering: left panel
  // ---------------------------------------------------------------------------
  function renderSearch() {
    const q = $("search").value.trim().toLowerCase();
    const qCompact = q.replace(/\s+/g, "");
    const list = $("course-list");
    list.replaceChildren();
    const matches = state.catalog.filter(
      (c) =>
        !state.selected.includes(c.code) &&
        (!q || c.code.toLowerCase().replace(/\s+/g, "").includes(qCompact) || (c.title || "").toLowerCase().includes(q))
    );
    if (!matches.length) {
      list.append(el("li", { className: "muted small", textContent: q ? "No matching courses." : "All courses added." }));
      return;
    }
    for (const c of matches) {
      const btn = el("button", { className: "btn-icon btn-add", type: "button", textContent: "+", title: `Add ${c.code}` });
      btn.setAttribute("aria-label", `Add ${c.code}`);
      btn.addEventListener("click", () => addCourse(c.code));
      list.append(
        el("li", {}, [
          el("div", { className: "course-info" }, [
            el("span", { className: "course-code", textContent: c.code }),
            el("span", { className: "muted small", textContent: c.credits ? ` · ${c.credits} cr` : "" }),
            el("span", { className: "course-title", textContent: c.title || "" }),
          ]),
          btn,
        ])
      );
    }
  }

  function renderSelected() {
    const list = $("selected-list");
    list.replaceChildren();
    const courses = selectedCourses();
    $("selected-empty").hidden = courses.length > 0;
    const credits = courses.reduce((n, c) => n + (Number(c.credits) || 0), 0);
    $("credit-total").textContent = courses.length ? `· ${credits} credits` : "";
    for (const c of courses) {
      const btn = el("button", { className: "btn-icon", type: "button", textContent: "×", title: `Remove ${c.code}` });
      btn.setAttribute("aria-label", `Remove ${c.code}`);
      btn.addEventListener("click", () => removeCourse(c.code));
      const swatch = el("span", { className: "swatch" });
      swatch.style.background = colorFor(c.code);
      list.append(
        el("li", {}, [
          swatch,
          el("div", { className: "course-info" }, [
            el("span", { className: "course-code", textContent: c.code }),
            el("span", { className: "course-title", textContent: c.title || "" }),
          ]),
          btn,
        ])
      );
    }

    // Prerequisite warnings
    const box = $("prereq-warnings");
    box.replaceChildren();
    const completed = state.completed.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    const warnings = S.checkPrereqs(courses, completed);
    if (warnings.length) {
      box.append(
        el("div", { className: "warning" }, [
          el("strong", { textContent: "Check prerequisites" }),
          el(
            "ul",
            {},
            warnings.map((w) => el("li", { textContent: `${w.course.code} needs ${w.missing.join(", ")}` }))
          ),
        ])
      );
    }
  }

  function renderDaysOff() {
    const box = $("days-off");
    box.replaceChildren();
    for (const d of S.DAYS) {
      const input = el("input", { type: "checkbox", value: d, checked: state.prefs.daysOff.includes(d) });
      input.addEventListener("change", () => {
        state.prefs.daysOff = S.DAYS.filter((day) => box.querySelector(`input[value="${day}"]`).checked);
        update();
      });
      box.append(el("label", { className: "day-chip", title: S.DAY_NAMES[d] }, [input, el("span", { textContent: d })]));
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering: results
  // ---------------------------------------------------------------------------
  function showMessage(content, kind = "error") {
    const box = $("message");
    box.className = kind === "info" ? "message info" : "message";
    box.replaceChildren(...[].concat(content));
    box.hidden = false;
  }

  function renderResults() {
    const { schedules = [], blocked = [], truncated = false } = state.result || {};
    const courses = selectedCourses();
    $("message").hidden = true;
    $("prev").disabled = state.index <= 0;
    $("next").disabled = state.index >= schedules.length - 1;
    $("export-ics").disabled = schedules.length === 0;

    if (!courses.length) {
      $("summary").textContent = "Add courses to see schedules";
      showMessage("Search for a course on the left and press + to add it.", "info");
      renderCalendar(null);
      return;
    }

    if (!schedules.length) {
      $("summary").textContent = "No schedules work";
      if (validTimeWindow() === false) {
        showMessage("Your earliest start time is later than your latest end time.");
      } else if (state.prefs.daysOff.length === S.DAYS.length) {
        showMessage("You've marked every weekday as a day off. Uncheck at least one day.");
      } else if (blocked.length) {
        showMessage([
          el("strong", { textContent: "These parts have no section that fits your preferences:" }),
          el(
            "ul",
            {},
            blocked.map((b) =>
              el("li", { textContent: `${b.course.code} ${b.type} (all ${b.total} section${b.total === 1 ? "" : "s"} filtered out)` })
            )
          ),
          el("span", { textContent: "Try widening your time window or removing a day off." }),
        ]);
      } else {
        const culprits = S.findConflictingCourses(courses, state.prefs);
        const text = culprits.length
          ? `Dropping any one of ${culprits.map((c) => c.code).join(", ")} would make a schedule possible.`
          : "Several of these courses clash with each other. Try removing two or loosening preferences.";
        showMessage([el("strong", { textContent: "Every combination has a time conflict. " }), el("span", { textContent: text })]);
      }
      renderCalendar(null);
      return;
    }

    const s = schedules[state.index];
    const count = `${schedules.length}${truncated ? "+" : ""}`;
    $("summary").textContent =
      `Schedule ${state.index + 1} of ${count} · ${s.stats.daysOnCampus} day${s.stats.daysOnCampus === 1 ? "" : "s"} on campus · ` +
      `${S.formatDuration(s.stats.gapMinutes)}`;
    renderCalendar(s);
  }

  function validTimeWindow() {
    try {
      return S.toMinutes(state.prefs.earliest) < S.toMinutes(state.prefs.latest);
    } catch (_) {
      return null;
    }
  }

  function renderCalendar(schedule) {
    const cal = $("calendar");
    cal.replaceChildren();
    const height = ((CAL_END - CAL_START) / 60) * HOUR_PX;

    cal.append(el("div", { className: "cal-head" }));
    for (const d of S.DAYS) {
      cal.append(el("div", { className: `cal-head${state.prefs.daysOff.includes(d) ? " off" : ""}`, textContent: S.DAY_NAMES[d] }));
    }

    const times = el("div", { className: "cal-times" });
    times.style.height = `${height}px`;
    for (let t = CAL_START + 60; t < CAL_END; t += 60) {
      const label = el("span", { className: "cal-time", textContent: S.formatTime(t).replace(":00", "") });
      label.style.top = `${((t - CAL_START) / 60) * HOUR_PX}px`;
      times.append(label);
    }
    cal.append(times);

    const columns = {};
    for (const d of S.DAYS) {
      const col = el("div", { className: `cal-day${state.prefs.daysOff.includes(d) ? " off" : ""}` });
      col.style.height = `${height}px`;
      columns[d] = col;
      cal.append(col);
    }
    if (!schedule) return;

    for (const { course, type, section } of schedule.picks) {
      const start = Math.max(S.toMinutes(section.start), CAL_START);
      const end = Math.min(S.toMinutes(section.end), CAL_END);
      if (end <= start) continue;
      for (const d of section.days) {
        if (!columns[d]) continue;
        const block = el("div", { className: "block" }, [
          el("strong", { textContent: `${course.code} ${type}` }),
          el("span", { textContent: `${S.formatTime(S.toMinutes(section.start))}–${S.formatTime(S.toMinutes(section.end))}` }),
          el("span", { textContent: `Sec ${section.id}${section.instructor ? ` · ${section.instructor}` : ""}` }),
        ]);
        block.style.top = `${((start - CAL_START) / 60) * HOUR_PX}px`;
        block.style.height = `${((end - start) / 60) * HOUR_PX - 2}px`;
        block.style.background = colorFor(course.code);
        if (end - start < 75) block.classList.add("short");
        block.title = `${course.code} ${type} ${section.id}: ${course.title || ""}`;
        columns[d].append(block);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------
  function update({ keepIndex = false } = {}) {
    const courses = selectedCourses();
    state.result = courses.length && validTimeWindow() ? S.generateSchedules(courses, state.prefs) : null;
    const n = state.result ? state.result.schedules.length : 0;
    state.index = keepIndex ? Math.min(state.index, Math.max(0, n - 1)) : 0;
    renderSearch();
    renderSelected();
    renderResults();
    save();
  }

  function addCourse(code) {
    if (!state.selected.includes(code)) state.selected.push(code);
    $("search").value = "";
    update();
    $("search").focus();
  }

  function removeCourse(code) {
    state.selected = state.selected.filter((c) => c !== code);
    update();
  }

  function step(delta) {
    const n = state.result ? state.result.schedules.length : 0;
    state.index = Math.min(Math.max(0, state.index + delta), Math.max(0, n - 1));
    renderResults();
  }

  function exportICS() {
    const s = state.result && state.result.schedules[state.index];
    if (!s) return;
    if (!state.termStart || !state.termEnd || state.termEnd < state.termStart) {
      $("data-status").textContent = "Set a term start date before the end date first.";
      return;
    }
    const ics = S.toICS(s.picks, { termStart: state.termStart, termEnd: state.termEnd });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const a = el("a", { href: url, download: `umich-schedule-${state.index + 1}.ics` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $("data-status").textContent = "Downloaded. In Google Calendar: Settings → Import & export → Import.";
  }

  async function importJSON(file) {
    try {
      const data = JSON.parse(await file.text());
      S.validateCourses(data);
      state.catalog = data;
      state.customCatalog = true;
      const codes = new Set(data.map((c) => c.code));
      state.selected = state.selected.filter((c) => codes.has(c));
      $("data-status").textContent = `Loaded ${data.length} course${data.length === 1 ? "" : "s"} from ${file.name}.`;
      update();
    } catch (e) {
      $("data-status").textContent = `Couldn't import: ${e.message}`;
    }
  }

  function resetData() {
    state.catalog = window.SAMPLE_COURSES;
    state.customCatalog = false;
    const codes = new Set(state.catalog.map((c) => c.code));
    state.selected = state.selected.filter((c) => codes.has(c));
    $("data-status").textContent = "Using sample data.";
    update();
  }

  // ---------------------------------------------------------------------------
  // Wire up
  // ---------------------------------------------------------------------------
  function init() {
    load();
    if (!state.termStart || !state.termEnd) [state.termStart, state.termEnd] = defaultTermDates();

    $("earliest").value = state.prefs.earliest;
    $("latest").value = state.prefs.latest;
    $("completed").value = state.completed;
    $("term-start").value = state.termStart;
    $("term-end").value = state.termEnd;
    renderDaysOff();

    $("search").addEventListener("input", renderSearch);
    $("search").addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const first = $("course-list").querySelector(".btn-add");
      if (first) first.click();
    });
    for (const id of ["earliest", "latest"]) {
      $(id).addEventListener("change", (e) => {
        if (!e.target.value) return;
        state.prefs[id] = e.target.value;
        update();
      });
    }
    $("completed").addEventListener("input", (e) => {
      state.completed = e.target.value;
      renderSelected();
      save();
    });
    $("term-start").addEventListener("change", (e) => { state.termStart = e.target.value; save(); });
    $("term-end").addEventListener("change", (e) => { state.termEnd = e.target.value; save(); });
    $("prev").addEventListener("click", () => step(-1));
    $("next").addEventListener("click", () => step(1));
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    });
    $("export-ics").addEventListener("click", exportICS);
    $("import-json").addEventListener("change", (e) => {
      if (e.target.files[0]) importJSON(e.target.files[0]);
      e.target.value = "";
    });
    $("reset-data").addEventListener("click", resetData);

    update();
  }

  init();
})();
