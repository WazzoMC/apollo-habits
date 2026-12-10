import { App, Events, normalizePath, TAbstractFile, moment } from "obsidian";
import { ApolloData, CoachEntry, DATE, Habit, LogValue } from "./types";

const STARTER: Omit<Habit, "id">[] = [
  { name: "Read", icon: "📖", type: "check", days: [], minimum: true },
  { name: "Meditate", icon: "🧘", type: "check", days: [], minimum: true },
  { name: "Exercise", icon: "💪", type: "check", days: [1, 3, 5], minimum: false },
  { name: "Sleep score", icon: "😴", type: "number", min: 1, max: 100, goal: null, goalDir: "atLeast", days: [], minimum: false },
];

export function makeId(name: string, taken: string[]): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "habit";
  let id = base, i = 2;
  while (taken.includes(id)) id = `${base}-${i++}`;
  return id;
}

function fresh(): ApolloData {
  const habits: Habit[] = [];
  for (const h of STARTER) habits.push({ ...h, id: makeId(h.name, habits.map((x) => x.id)) });
  return { version: 1, startDate: moment().format(DATE), habits, log: {}, coach: [] };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Accept whatever is in the file, keep what makes sense, fill in the rest. */
function sanitize(raw: unknown): ApolloData {
  const d = fresh();
  if (!isObj(raw)) return d;
  const habits: Habit[] = Array.isArray(raw.habits)
    ? (raw.habits as unknown[]).filter(isObj).filter((h) => typeof h.id === "string" && typeof h.name === "string").map((h) => ({
        ...(h as unknown as Habit),
        type: h.type === "number" ? "number" : "check",
        days: Array.isArray(h.days) ? (h.days as unknown[]).filter((x): x is number => typeof x === "number") : [],
        minimum: !!h.minimum,
        icon: typeof h.icon === "string" && h.icon ? h.icon : "•",
      }))
    : d.habits;
  return {
    version: 1,
    startDate: typeof raw.startDate === "string" ? raw.startDate : d.startDate,
    habits,
    log: isObj(raw.log) ? (raw.log as ApolloData["log"]) : {},
    coach: Array.isArray(raw.coach) ? (raw.coach as CoachEntry[]) : [],
  };
}

/**
 * Everything lives in one JSON file inside the vault (path set in settings),
 * so it syncs and backs up with the vault and survives uninstalling the plugin.
 */
export class Store extends Events {
  data: ApolloData = fresh();
  error = "";
  loaded = false;
  private path = "";
  private timer: number | null = null;
  private lastWrite = 0;
  private lastText = "";

  constructor(private app: App) { super(); }

  async load(path: string) {
    this.path = normalizePath(path);
    const a = this.app.vault.adapter;
    try {
      if (await a.exists(this.path)) {
        const text = await a.read(this.path);
        this.lastText = text;
        this.data = sanitize(JSON.parse(text) as unknown);
        this.error = "";
      } else {
        this.data = fresh();
        await this.write();
      }
    } catch (e) {
      // Never overwrite a file we couldn't read.
      this.error = `Couldn't read ${this.path}: ${(e as Error).message}`;
      console.error("Apollo:", e);
    }
    this.loaded = true;
    this.trigger("change");
  }

  /** Called when the data file changes on disk (sync, git, another device). */
  async onFileChanged(file: TAbstractFile) {
    if (file.path !== this.path || Date.now() - this.lastWrite < 1500) return;
    try {
      const text = await this.app.vault.adapter.read(this.path);
      if (text === this.lastText) return;
      this.lastText = text;
      this.data = sanitize(JSON.parse(text) as unknown);
      this.error = "";
      this.trigger("change");
    } catch (e) { console.error("Apollo: reload failed", e); }
  }

  private async write() {
    if (this.error) return;
    const a = this.app.vault.adapter;
    const dir = this.path.split("/").slice(0, -1).join("/");
    if (dir && !(await a.exists(dir))) await a.mkdir(dir);
    const text = JSON.stringify(this.data, null, 2);
    this.lastWrite = Date.now();
    this.lastText = text;
    await a.write(this.path, text);
  }

  save() {
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; this.write().catch(console.error); }, 400);
  }

  async flush() {
    if (!this.timer) return;
    window.clearTimeout(this.timer);
    this.timer = null;
    await this.write();
  }

  private changed() { this.trigger("change"); this.save(); }

  // ── logging ──
  set(k: string, id: string, v: LogValue | undefined) {
    const day = (this.data.log[k] = this.data.log[k] || {});
    if (v === undefined || v === false) delete day[id];
    else day[id] = v;
    if (!Object.keys(day).length) delete this.data.log[k];
    this.changed();
  }

  // ── habits ──
  upsertHabit(h: Habit) {
    const i = this.data.habits.findIndex((x) => x.id === h.id);
    if (i >= 0) this.data.habits[i] = h; else this.data.habits.push(h);
    this.changed();
  }
  removeHabit(id: string) {
    this.data.habits = this.data.habits.filter((h) => h.id !== id);
    for (const k of Object.keys(this.data.log)) {
      delete this.data.log[k][id];
      if (!Object.keys(this.data.log[k]).length) delete this.data.log[k];
    }
    this.changed();
  }
  moveHabit(id: string, by: number) {
    const a = this.data.habits, i = a.findIndex((h) => h.id === id), j = i + by;
    if (i < 0 || j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    this.changed();
  }

  reorderHabit(from: number, to: number) {
    const a = this.data.habits;
    if (from < 0 || from >= a.length || to < 0 || to >= a.length || from === to) return;
    const [h] = a.splice(from, 1);
    a.splice(to, 0, h);
    this.changed();
  }

  // ── coach ──
  addCoach(e: CoachEntry) {
    this.data.coach.unshift(e);
    this.data.coach = this.data.coach.slice(0, 30);
    this.changed();
  }
}
