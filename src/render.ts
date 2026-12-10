import { Component, MarkdownRenderer, setIcon } from "obsidian";
import { moment } from "./time";
import type ApolloPlugin from "./main";
import { heatmap, lineChart } from "./charts";
import {
  average, bestStreak, counts, DayState, firstDay, goalText, habitState, isDone, key, minFor, minProgress,
  minState, pct, rate, scheduled, series, streak, value, weekdayInsight,
} from "./stats";
import { CoachEntry, Habit, Moment } from "./types";
import { QUESTIONS } from "./coach";

export interface PageState { day: string; range: number; photo: number; msg: number; picker: boolean; pickMonth: string; /** null = always the current year (moves on by itself at New Year) */ year: number | null }

const today = () => moment().startOf("day");

function ago(iso: string): string {
  const m = moment(iso);
  return m.isSame(moment(), "day") ? "today, " + m.format("HH:mm") : m.format("ddd D MMM, HH:mm");
}

export class Renderer {
  constructor(private p: ApolloPlugin) {}
  private get data() { return this.p.store.data; }

  // ───────────── shared bits ─────────────
  private status(parent: HTMLElement, t: Moment, compact: boolean) {
    const data = this.data;
    const { done, total } = minProgress(data, t);
    const st = (d: Moment) => minState(data, d, t);
    const row = parent.createDiv({ cls: "apollo-status" });
    const big = row.createDiv({ cls: "apollo-status-main" });
    if (!data.habits.length) big.setText("Add your first habit in settings");
    else if (!total) big.setText("🌴 Rest day");
    else if (done === total) { big.setText("✅ Minimum day"); big.addClass("is-good"); }
    else big.setText(`⬜ ${done}/${total} minimum`);
    const s = streak(st, t);
    const pills = row.createDiv({ cls: "apollo-pills" });
    pills.createSpan({ cls: "apollo-pill", text: `🔥 ${s} day${s === 1 ? "" : "s"}` });
    if (!compact) {
      pills.createSpan({ cls: "apollo-pill", text: `🏆 best ${bestStreak(st, firstDay(data), t)}` });
      pills.createSpan({ cls: "apollo-pill", text: `📅 7d ${pct(rate(st, t.clone().subtract(6, "day"), t))}` });
      pills.createSpan({ cls: "apollo-pill", text: `🗓️ 30d ${pct(rate(st, t.clone().subtract(29, "day"), t))}` });
    }
    // Never miss twice
    const y1 = st(t.clone().subtract(1, "day")), y2 = st(t.clone().subtract(2, "day"));
    if (y1 === "miss") {
      parent.createDiv({
        cls: "apollo-nudge",
        text: y2 === "miss"
          ? "🧯 Two misses in a row. Today is a rescue day: just the minimum, nothing else."
          : "⚠️ Yesterday slipped. Never miss twice: the minimum is today's only goal.",
      });
    }
  }

  private chip(parent: HTMLElement, h: Habit, k: string, d: Moment) {
    const data = this.data;
    const done = isDone(data, k, h);
    const off = !scheduled(h, d);
    if (h.type === "check") {
      const b = parent.createEl("button", { cls: "apollo-chip" });
      b.createSpan({ cls: "apollo-chip-icon", text: h.icon });
      b.createSpan({ cls: "apollo-chip-name", text: h.name });
      if (done) b.addClass("is-done");
      if (off && !done) b.addClass("is-off");
      b.setAttr("aria-pressed", String(done));
      b.onclick = () => this.p.store.set(k, h.id, !done);
      return;
    }
    const c = parent.createDiv({ cls: "apollo-chip is-number" });
    if (done && counts(h)) c.addClass("is-done");
    if (off && !done) c.addClass("is-off");
    c.createSpan({ cls: "apollo-chip-icon", text: h.icon });
    c.createSpan({ cls: "apollo-chip-name", text: h.name });
    const v = value(data, k, h);
    const input = c.createEl("input", { cls: "apollo-num", type: "number" });
    input.placeholder = goalText(h) || "—";
    if (h.min !== undefined) input.min = String(h.min);
    if (h.max !== undefined) input.max = String(h.max);
    if (typeof v === "number") input.value = String(v);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    input.addEventListener("change", () => {
      const raw = input.value.trim();
      if (raw === "") return this.p.store.set(k, h.id, undefined);
      let n = Number(raw);
      if (isNaN(n)) return;
      if (h.min !== undefined) n = Math.max(h.min, n);
      if (h.max !== undefined) n = Math.min(h.max, n);
      this.p.store.set(k, h.id, n);
    });
    if (h.unit) c.createSpan({ cls: "apollo-chip-unit", text: h.unit });
  }

  private chips(parent: HTMLElement, d: Moment) {
    const k = key(d);
    const habits = this.data.habits;
    const min = new Set(minFor(this.data, d).map((h) => h.id));
    const groups: [string, Habit[]][] = [
      ["Minimum", habits.filter((h) => min.has(h.id))],
      ["Bonus", habits.filter((h) => !min.has(h.id))],
    ];
    for (const [label, list] of groups) {
      if (!list.length) continue;
      const g = parent.createDiv({ cls: "apollo-group" });
      if (min.size && min.size < habits.length) g.createDiv({ cls: "apollo-label", text: label });
      const row = g.createDiv({ cls: "apollo-chips" });
      for (const h of list) this.chip(row, h, k, d);
    }
  }

  // ───────────── Home block ─────────────
  home(root: HTMLElement) {
    const t = today();
    const box = root.createDiv({ cls: "apollo apollo-home" });
    if (this.p.store.error) { box.createDiv({ cls: "apollo-error", text: this.p.store.error }); return; }
    const top = box.createDiv({ cls: "apollo-home-top" });
    this.status(top, t, true);
    const open = top.querySelector(".apollo-status")!.createEl("button", { cls: "apollo-open", text: "Open →" });
    open.onclick = () => this.p.openPage();
    this.chips(box, t);
    // tiny week strip
    const strip = box.createDiv({ cls: "apollo-strip" });
    const mon = t.clone().startOf("isoWeek");
    for (let i = 0; i < 7; i++) {
      const d = mon.clone().add(i, "day");
      const cell = strip.createDiv({ cls: "apollo-strip-day is-" + minState(this.data, d, t) });
      if (d.isSame(t, "day")) cell.addClass("is-today");
      cell.setText(d.format("dd")[0]);
      cell.setAttr("title", d.format("ddd D MMM"));
    }
  }

  // ───────────── Full page ─────────────
  page(root: HTMLElement, st: PageState, comp: Component, rerender: () => void) {
    const data = this.data;
    const t = today();
    const page = root.createDiv({ cls: "apollo apollo-page" });
    if (this.p.store.error) { page.createDiv({ cls: "apollo-error", text: this.p.store.error }); return; }

    this.hero(page, st, rerender);
    this.status(page, t, false);

    // Log a day
    const sel = moment(st.day).startOf("day");
    const logCard = page.createDiv({ cls: "apollo-card" });
    const nav = logCard.createDiv({ cls: "apollo-daynav" });
    const prev = nav.createEl("button", { cls: "apollo-icon-btn", attr: { "aria-label": "Previous day" } });
    setIcon(prev, "chevron-left");
    prev.onclick = () => { st.day = key(sel.clone().subtract(1, "day")); rerender(); };
    const title = nav.createEl("button", { cls: "apollo-daynav-title", attr: { "aria-label": "Pick a day" } });
    title.createSpan({ text: sel.isSame(t, "day") ? "Today · " + sel.format("dddd D MMM") : sel.format("dddd D MMM") });
    setIcon(title.createSpan({ cls: "apollo-daynav-caret" }), st.picker ? "chevron-up" : "calendar");
    title.onclick = () => { st.picker = !st.picker; st.pickMonth = sel.format("YYYY-MM"); rerender(); };
    const next = nav.createEl("button", { cls: "apollo-icon-btn", attr: { "aria-label": "Next day" } });
    setIcon(next, "chevron-right");
    next.disabled = !sel.isBefore(t, "day");
    next.onclick = () => { st.day = key(sel.clone().add(1, "day")); rerender(); };
    if (!sel.isSame(t, "day")) {
      const back = nav.createEl("button", { cls: "apollo-link", text: "back to today" });
      back.onclick = () => { st.day = key(t); rerender(); };
    }
    if (st.picker) this.picker(logCard, st, sel, t, rerender);
    if (!data.habits.length) {
      logCard.createDiv({ cls: "apollo-empty", text: "No habits yet. Add them in Settings → Apollo Habits." });
    } else this.chips(logCard, sel);

    this.coach(page, comp);
    this.week(page, t, st, rerender);

    // Number habits → line charts
    const nums = data.habits.filter((h) => h.type === "number");
    if (nums.length) {
      const head = page.createDiv({ cls: "apollo-h2-row" });
      head.createDiv({ cls: "apollo-h2", text: "📈 Trends" });
      const tabs = head.createDiv({ cls: "apollo-tabs" });
      for (const r of [14, 30, 90]) {
        const b = tabs.createEl("button", { cls: "apollo-tab", text: r + "d" });
        if (st.range === r) b.addClass("is-active");
        b.onclick = () => { st.range = r; rerender(); };
      }
      for (const h of nums) {
        const card = page.createDiv({ cls: "apollo-card" });
        const s = series(data, h, t, st.range);
        const vals = s.map((x) => x.v);
        const avg = average(vals), last7 = average(vals.slice(-7));
        const logged = vals.filter((v) => v !== null).length;
        const hdr = card.createDiv({ cls: "apollo-chart-head" });
        hdr.createDiv({ cls: "apollo-chart-title", text: `${h.icon} ${h.name}` });
        const meta = hdr.createDiv({ cls: "apollo-pills" });
        const f = (v: number | null) => (v === null ? "—" : String(Math.round(v * 10) / 10));
        meta.createSpan({ cls: "apollo-pill", text: `avg ${f(avg)}` });
        meta.createSpan({ cls: "apollo-pill", text: `7d ${f(last7)}` });
        meta.createSpan({ cls: "apollo-pill", text: `${logged}/${st.range} logged` });
        lineChart(card, s.map((x) => ({ label: moment(x.k).format("D MMM"), v: x.v })), { min: h.min, max: h.max, goal: h.goal, unit: h.unit });
      }
    }

    this.table(page, t);

    this.heat(page, t, st, rerender);
  }

  private picker(parent: HTMLElement, st: PageState, sel: Moment, t: Moment, rerender: () => void) {
    const m = moment(st.pickMonth + "-01", "YYYY-MM-DD");
    const box = parent.createDiv({ cls: "apollo-picker" });
    const head = box.createDiv({ cls: "apollo-picker-head" });
    const prev = head.createEl("button", { cls: "apollo-icon-btn", attr: { "aria-label": "Previous month" } });
    setIcon(prev, "chevron-left");
    prev.onclick = () => { st.pickMonth = m.clone().subtract(1, "month").format("YYYY-MM"); rerender(); };
    head.createDiv({ cls: "apollo-picker-title", text: m.format("MMMM YYYY") });
    const next = head.createEl("button", { cls: "apollo-icon-btn", attr: { "aria-label": "Next month" } });
    setIcon(next, "chevron-right");
    next.disabled = !m.isBefore(t, "month");
    next.onclick = () => { st.pickMonth = m.clone().add(1, "month").format("YYYY-MM"); rerender(); };
    const grid = box.createDiv({ cls: "apollo-picker-grid" });
    for (let w = 1; w <= 7; w++) grid.createDiv({ cls: "apollo-picker-wd", text: moment().isoWeekday(w).format("dd") });
    const first = m.clone().startOf("month");
    for (let i = 1; i < first.isoWeekday(); i++) grid.createDiv();
    for (let n = 1; n <= m.daysInMonth(); n++) {
      const d = m.clone().date(n);
      const state = minState(this.data, d, t);
      const b = grid.createEl("button", { cls: "apollo-picker-day is-" + state, text: String(n) });
      if (d.isSame(sel, "day")) b.addClass("is-selected");
      if (d.isSame(t, "day")) b.addClass("is-today");
      b.disabled = d.isAfter(t, "day");
      b.onclick = () => { st.day = key(d); st.picker = false; rerender(); };
    }
  }

  private heat(page: HTMLElement, t: Moment, st: PageState, rerender: () => void) {
    const data = this.data;
    const mode = this.p.settings.heatmap;
    const year = st.year ?? t.year();
    const head = page.createDiv({ cls: "apollo-h2-row" });
    head.createDiv({ cls: "apollo-h2", text: mode === "year" ? "🟩 " + year : "🟩 Last 26 weeks" });
    const right = head.createDiv({ cls: "apollo-tabs" });
    if (mode === "year") {
      const prev = right.createEl("button", { cls: "apollo-tab", text: "‹" });
      prev.onclick = () => { st.year = year - 1; rerender(); };
      const next = right.createEl("button", { cls: "apollo-tab", text: "›" });
      next.disabled = year >= t.year();
      next.onclick = () => { st.year = year + 1 >= t.year() ? null : year + 1; rerender(); };
    }
    for (const [m, label] of [["year", "Year"], ["26w", "26 weeks"]] as const) {
      const b = right.createEl("button", { cls: "apollo-tab", text: label });
      if (mode === m) b.addClass("is-active");
      b.onclick = async () => { this.p.settings.heatmap = m; st.year = null; await this.p.saveSettings(); };
    }
    const card = page.createDiv({ cls: "apollo-card" });
    let from: Moment, to: Moment, inRange: (d: Moment) => boolean;
    if (mode === "year") {
      from = moment([year, 0, 1]).startOf("isoWeek");
      to = moment([year, 11, 31]).endOf("isoWeek");
      inRange = (d) => d.year() === year;
    } else {
      from = t.clone().startOf("isoWeek").subtract(25, "week");
      to = t.clone().endOf("isoWeek");
      inRange = () => true;
    }
    const countable = data.habits.filter(counts);
    const weeks: { title: string; level: number; today?: boolean }[][] = [];
    const labels: string[] = [];
    for (const w = from.clone(); w.isBefore(to); w.add(1, "week")) {
      const col: { title: string; level: number; today?: boolean }[] = [];
      let label = "";
      for (let i = 0; i < 7; i++) {
        const d = w.clone().add(i, "day");
        if (d.date() === 1 && inRange(d)) label = d.format("MMM");
        if (!inRange(d)) { col.push({ title: "", level: -1 }); continue; }
        const s = minState(data, d, t);
        const sched = countable.filter((h) => scheduled(h, d));
        const n = sched.filter((h) => isDone(data, key(d), h)).length;
        if (s === "future" || (s === "before" && !n)) { col.push({ title: d.format("ddd D MMM"), level: -2, today: d.isSame(t, "day") }); continue; }
        const share = sched.length ? n / sched.length : 0;
        let level = s === "done" ? 2 + Math.round(share * 2) : n ? 1 : 0;
        if (s === "off" && !n) level = 0;
        col.push({ title: `${d.format("ddd D MMM")} · ${s === "done" ? "minimum ✅" : s === "off" ? "rest day" : s === "open" ? "today" : "minimum ❌"} · ${n}/${sched.length} habits`, level: Math.min(4, level), today: d.isSame(t, "day") });
      }
      weeks.push(col);
      labels.push(label);
    }
    if (mode === "year" && weeks.length && labels[0] === "") labels[0] = moment([year, 0, 1]).format("MMM");
    heatmap(card, weeks, { labels, fill: mode === "year" });
    const ins = weekdayInsight(data, t);
    if (ins) card.createDiv({ cls: "apollo-muted", text: `Best day: ${ins.best} (${pct(ins.bestRate)}) · hardest: ${ins.worst} (${pct(ins.worstRate)})` });
  }

  private hero(page: HTMLElement, st: PageState, rerender: () => void) {
    const photos = this.p.photos();
    const msgs = this.p.messages();
    if (!photos.length && !msgs.length) return;
    const hero = page.createDiv({ cls: "apollo-hero" + (photos.length ? " has-photo" : "") });
    if (photos.length) {
      const f = photos[((st.photo % photos.length) + photos.length) % photos.length];
      const img = hero.createEl("img", { cls: "apollo-hero-img", attr: { src: this.p.app.vault.getResourcePath(f), alt: "" } });
      img.onclick = () => { st.photo++; rerender(); };
      hero.setAttr("title", "Click for another photo");
    }
    if (msgs.length) {
      const m = msgs[((st.msg % msgs.length) + msgs.length) % msgs.length];
      const q = hero.createDiv({ cls: "apollo-hero-msg", text: m });
      q.onclick = (e) => { e.stopPropagation(); st.msg++; rerender(); };
    }
  }

  private coach(page: HTMLElement, comp: Component) {
    const s = this.p.settings;
    const entries = this.data.coach;
    const canRun = this.p.coachAvailable();
    if (!entries.length && !canRun) return;
    const label = (e: CoachEntry) => e.q ?? (e.kind === "daily" ? "🌅 Morning check-in" : e.kind === "manual" ? "✨ Coach me" : "");
    const meta = (e: CoachEntry) => [ago(e.at), label(e), e.by].filter(Boolean).join(" · ");
    const card = page.createDiv({ cls: "apollo-card apollo-coach" });
    const head = card.createDiv({ cls: "apollo-coach-head" });
    head.createDiv({ cls: "apollo-coach-title", text: "✨ Coach" });
    if (this.p.coachBusy) head.createDiv({ cls: "apollo-muted", text: "Thinking… (about 20 seconds)" });
    if (entries[0]) card.createDiv({ cls: "apollo-asked", text: meta(entries[0]) });
    if (this.p.coachError) card.createDiv({ cls: "apollo-error", text: this.p.coachError });
    const body = card.createDiv({ cls: "apollo-coach-body" });
    if (this.p.coachBusy) body.addClass("is-busy");
    if (this.p.coachBusy && !entries.length) body.setText("Reading your last few weeks… (about 20 seconds)");
    else if (entries[0]) void MarkdownRenderer.render(this.p.app, entries[0].text, body, "", comp);
    else body.setText(s.coachDaily ? `A check-in about yesterday shows up here every morning after ${s.coachTime} (when Obsidian is open). Or tap ✨ Coach me below.` : "Tap ✨ Coach me below for a check-in on your habits.");
    if (canRun) {
      const qs = card.createDiv({ cls: "apollo-qs" });
      // The main action comes first and looks like one.
      const main = qs.createEl("button", {
        cls: "apollo-q is-primary",
        text: "✨ Coach me",
        attr: { title: "Get a short check-in: how today is going, your recent trend, and what to do next" },
      });
      main.disabled = this.p.coachBusy;
      main.onclick = () => { void this.p.runCoach("manual"); };
      for (const q of QUESTIONS) {
        const b = qs.createEl("button", { cls: "apollo-q", text: q.label });
        b.disabled = this.p.coachBusy;
        b.onclick = () => { void this.p.runCoach("manual", q); };
      }
      const chat = qs.createEl("button", { cls: "apollo-q is-chat", text: "💬 Ask anything…" });
      chat.onclick = () => this.p.openChat();
    }
    if (entries.length > 1) {
      const det = card.createEl("details", { cls: "apollo-history" });
      det.createEl("summary", { text: `Earlier messages (${Math.min(entries.length - 1, 14)})` });
      for (const e of entries.slice(1, 15)) {
        const item = det.createEl("details", { cls: "apollo-history-item" });
        item.createEl("summary", { text: meta(e) });
        void MarkdownRenderer.render(this.p.app, e.text, item.createDiv({ cls: "apollo-history-body" }), "", comp);
      }
    }
  }

  private week(page: HTMLElement, t: Moment, st: PageState, rerender: () => void) {
    const data = this.data;
    if (!data.habits.length) return;
    page.createDiv({ cls: "apollo-h2", text: "📅 This week" });
    const card = page.createDiv({ cls: "apollo-card apollo-scroll-x" });
    const table = card.createEl("table", { cls: "apollo-week" });
    const mon = t.clone().startOf("isoWeek");
    const days = Array.from({ length: 7 }, (_, i) => mon.clone().add(i, "day"));
    const hr = table.createEl("thead").createEl("tr");
    hr.createEl("th");
    for (const d of days) {
      const th = hr.createEl("th", { text: d.format("dd D") });
      if (d.isSame(t, "day")) th.addClass("is-today");
    }
    const body = table.createEl("tbody");
    for (const h of data.habits) {
      const tr = body.createEl("tr");
      tr.createEl("td", { cls: "apollo-week-name", text: `${h.icon} ${h.name}` });
      for (const d of days) {
        const s: DayState = habitState(data, h, d, t);
        const td = tr.createEl("td", { cls: "apollo-cell is-" + s });
        if (d.isSame(t, "day")) td.addClass("is-today");
        const v = value(data, key(d), h);
        if (h.type === "number") td.setText(typeof v === "number" ? String(v) : "");
        if (s === "future") continue;
        if (h.type === "check") {
          td.addClass("is-click");
          td.setAttr("title", `${d.format("ddd D MMM")}: click to ${v === true ? "untick" : "tick"}`);
          td.onclick = () => this.p.store.set(key(d), h.id, v !== true);
        } else {
          td.addClass("is-click");
          td.setAttr("title", `${d.format("ddd D MMM")}: click to edit`);
          td.onclick = () => { st.day = key(d); rerender(); };
        }
      }
    }
    const tr = body.createEl("tr", { cls: "apollo-week-min" });
    tr.createEl("td", { cls: "apollo-week-name", text: "Minimum" });
    for (const d of days) {
      const s = minState(data, d, t);
      tr.createEl("td", { cls: "apollo-mincell is-" + s, text: { done: "✅", miss: "❌", open: "·", off: "🌴", before: "", future: "", logged: "", empty: "" }[s] });
    }
  }

  private table(page: HTMLElement, t: Moment) {
    const data = this.data;
    const list = data.habits.filter(counts);
    if (!list.length) return;
    page.createDiv({ cls: "apollo-h2", text: "📊 Per habit" });
    const card = page.createDiv({ cls: "apollo-card apollo-scroll-x" });
    const table = card.createEl("table", { cls: "apollo-stats" });
    const hr = table.createEl("thead").createEl("tr");
    for (const h of ["Habit", "🔥 Streak", "🏆 Best", "7 days", "30 days", "All time"]) hr.createEl("th", { text: h });
    const body = table.createEl("tbody");
    const first = firstDay(data);
    for (const h of list) {
      const st = (d: Moment) => habitState(data, h, d, t);
      const tr = body.createEl("tr");
      tr.createEl("td", { text: `${h.icon} ${h.name}` });
      tr.createEl("td", { text: String(streak(st, t)) });
      tr.createEl("td", { text: String(bestStreak(st, first, t)) });
      tr.createEl("td", { text: pct(rate(st, t.clone().subtract(6, "day"), t)) });
      tr.createEl("td", { text: pct(rate(st, t.clone().subtract(29, "day"), t)) });
      tr.createEl("td", { text: pct(rate(st, first, t)) });
    }
  }
}
