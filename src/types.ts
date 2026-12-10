import type { moment } from "obsidian";

/** Moment's date type, taken from Obsidian's bundled moment so no extra types package is needed. */
export type Moment = ReturnType<typeof moment>;

export type HabitType = "check" | "number";

export interface Habit {
  /** Stable id. Never changes, so renaming a habit keeps its history. */
  id: string;
  name: string;
  icon: string;
  type: HabitType;
  /** Number habits only. */
  min?: number;
  max?: number;
  unit?: string;
  /** Number habits only. null/undefined = just track the number (no done/miss). */
  goal?: number | null;
  goalDir?: "atLeast" | "atMost";
  /** ISO weekdays (1 = Mon … 7 = Sun). Empty = every day. */
  days: number[];
  /** Part of the Minimum Day. */
  minimum: boolean;
}

export type LogValue = boolean | number;

export interface CoachEntry {
  date: string; // YYYY-MM-DD the message belongs to
  at: string; // ISO timestamp
  kind: "daily" | "manual" | "question";
  /** The question asked (kind "question"). */
  q?: string;
  /** Which AI wrote it, e.g. "Claude Code" or "Ollama · qwen3.5:9b". */
  by?: string;
  text: string;
}

export interface ApolloData {
  version: 1;
  /** Days before this never count as misses. */
  startDate: string;
  habits: Habit[];
  /** log["2026-12-10"]["read"] = true | 82 */
  log: Record<string, Record<string, LogValue>>;
  coach: CoachEntry[];
}

export type AIProvider = "claude" | "codex" | "ollama" | "openai";

export const LOCAL_DEFAULTS: Record<"ollama" | "openai", { url: string; model: string }> = {
  ollama: { url: "http://localhost:11434", model: "qwen3.5:4b" },
  openai: { url: "http://localhost:1234/v1", model: "" },
};

export interface ApolloSettings {
  dataFile: string;
  photosFolder: string;
  messagesFolder: string;
  coachEnabled: boolean;
  /** Which AI writes the coach messages. */
  aiProvider: AIProvider;
  codexPath: string;
  /** Local server (Ollama or an OpenAI-compatible one like LM Studio). */
  localUrl: string;
  localModel: string;
  localCtx: number;
  coachDaily: boolean;
  coachTime: string; // "05:00"
  coachDays: number;
  claudePath: string;
  coachModel: string;
  coachStyle: string;
  /** Let the coach read recent daily notes too. */
  coachNotes: boolean;
  /** Daily notes folder; empty = take it from Obsidian's Daily notes settings. */
  notesFolder: string;
  notesDays: number;
  heatmap: "year" | "26w";
}

export const DEFAULT_SETTINGS: ApolloSettings = {
  dataFile: "Apollo/habits.json",
  photosFolder: "",
  messagesFolder: "",
  coachEnabled: false,
  aiProvider: "claude",
  codexPath: "",
  localUrl: "http://localhost:11434",
  localModel: "qwen3.5:4b",
  localCtx: 8192,
  coachDaily: true,
  coachTime: "05:00",
  coachDays: 21,
  claudePath: "",
  coachModel: "",
  coachStyle: "",
  coachNotes: false,
  notesFolder: "",
  notesDays: 7,
  heatmap: "year",
};

export const DATE = "YYYY-MM-DD";
