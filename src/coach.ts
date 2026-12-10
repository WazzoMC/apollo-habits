import { Platform, requestUrl, RequestUrlResponse, TFile } from "obsidian";
import { moment } from "./time";
import type ApolloPlugin from "./main";
import { bestStreak, counts, daysText, firstDay, goalText, key, minState, pct, rate, scheduled, streak, value } from "./stats";
import { AIProvider, DATE, LOCAL_DEFAULTS, Moment } from "./types";

/* The coach runs Claude Code on this computer (`claude -p`), so it uses the
 * Claude subscription you're logged into there. Desktop only. */

let shellEnv: { path: string; bins: Record<string, string> } | null = null;

interface NodeMods { cp: typeof import("child_process"); fs: typeof import("fs"); os: typeof import("os"); path: typeof import("path") }
/** Node modules, loaded only on desktop and only when the coach runs, so the plugin still loads on mobile. */
async function node(): Promise<NodeMods> {
  if (Platform.isDesktop) {
    const [cp, fs, os, path] = await Promise.all([import("child_process"), import("fs"), import("os"), import("path")]);
    return { cp, fs, os, path };
  }
  throw new Error("This AI option needs the desktop app.");
}

/** Ask the user's login shell for its PATH and where the CLIs are (Obsidian doesn't inherit PATH on macOS). */
async function readShell(): Promise<{ path: string; bins: Record<string, string> }> {
  if (shellEnv) return shellEnv;
  const { cp } = await node();
  const sh = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  return new Promise((resolve) => {
    cp.execFile(sh, ["-ilc", 'echo "__APOLLO__$PATH"; echo "__claude__$(command -v claude)"; echo "__codex__$(command -v codex)"'], { timeout: 8000 }, (_err, out) => {
      const text = String(out || "");
      const p = /__APOLLO__(.*)/.exec(text)?.[1]?.trim() || "";
      const bins: Record<string, string> = {};
      for (const b of ["claude", "codex"]) {
        const c = new RegExp(`__${b}__(.*)`).exec(text)?.[1]?.trim() || "";
        if (c.startsWith("/")) bins[b] = c;
      }
      shellEnv = { path: p, bins };
      resolve(shellEnv);
    });
  });
}

/** Find a command-line tool ("claude" or "codex"): the configured path, the usual install spots, or the login shell. */
export async function findCli(name: "claude" | "codex", configured: string): Promise<string | null> {
  if (!Platform.isDesktopApp) return null;
  const { fs, os, path } = await node();
  const home = os.homedir();
  const expand = (p: string) => (p.startsWith("~") ? path.join(home, p.slice(1)) : p);
  if (configured.trim()) return fs.existsSync(expand(configured.trim())) ? expand(configured.trim()) : null;
  const guesses = [
    path.join(home, ".local/bin", name), path.join(home, ".claude/local", name),
    "/opt/homebrew/bin/" + name, "/usr/local/bin/" + name, "/usr/bin/" + name,
    path.join(home, ".npm-global/bin", name), path.join(home, ".bun/bin", name), path.join(home, ".cargo/bin", name),
    path.join(home, ".homebrew/bin", name), path.join(home, ".codex/bin", name),
  ];
  for (const g of guesses) if (fs.existsSync(g)) return g;
  const s = await readShell();
  return s.bins[name] && fs.existsSync(s.bins[name]) ? s.bins[name] : null;
}
export const findClaude = (configured: string) => findCli("claude", configured);

async function envFor(claude: string): Promise<NodeJS.ProcessEnv> {
  const { os, path } = await node();
  const home = os.homedir();
  const s = await readShell();
  const extra = [path.dirname(claude), path.join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const all = [...(s.path ? s.path.split(":") : []), ...(process.env.PATH || "").split(":"), ...extra].filter(Boolean);
  return { ...process.env, PATH: [...new Set(all)].join(":") };
}

/** Run a CLI with the prompt as an argument and the data on stdin; resolves with stdout. */
async function spawnCli(bin: string, args: string[], stdin: string, timeoutMs: number, label: string): Promise<string> {
  const { cp, os } = await node();
  const env = await envFor(bin);
  return new Promise((resolve, reject) => {
    // Run from a temp folder so it doesn't pick up a project's CLAUDE.md / AGENTS.md.
    const child = cp.spawn(bin, args, { cwd: os.tmpdir(), env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const t = window.setTimeout(() => { child.kill(); reject(new Error(`${label} took too long. Try again.`)); }, timeoutMs);
    child.stdout.on("data", (b: Buffer) => (out += b.toString()));
    child.stderr.on("data", (b: Buffer) => (err += b.toString()));
    child.on("error", (e: Error) => { window.clearTimeout(t); reject(e); });
    child.on("close", (code: number | null) => {
      window.clearTimeout(t);
      if (code === 0) resolve(out);
      else reject(new Error((err || out || `${label} exited with code ${code}`).trim().split("\n").slice(-3).join(" ")));
    });
    child.stdin.write(stdin);
    child.stdin.end();
  });
}

export async function runClaude(claude: string, instruction: string, stdin: string, model: string, timeoutMs = 240000): Promise<string> {
  const args = ["-p", instruction];
  if (model.trim()) args.push("--model", model.trim());
  let out: string;
  try {
    // Don't keep a transcript of the coach's runs in ~/.claude/projects.
    out = await spawnCli(claude, [...args, "--no-session-persistence"], stdin, timeoutMs, "Claude Code");
  } catch (e) {
    // Older Claude Code versions don't know the flag: run without it.
    if (!/no-session-persistence|unknown option/i.test((e as Error).message)) throw e;
    out = await spawnCli(claude, args, stdin, timeoutMs, "Claude Code");
  }
  out = out.trim();
  if (!out) throw new Error("Claude Code gave an empty answer.");
  return out;
}

export async function runCodex(codex: string, instruction: string, stdin: string, model: string, timeoutMs = 240000): Promise<string> {
  const { fs, os, path } = await node();
  const outFile = path.join(os.tmpdir(), `apollo-codex-${Date.now()}.txt`);
  // Codex wants a git repo unless told otherwise; it runs read-only by default.
  const args = ["exec", "--skip-git-repo-check", "--ephemeral", "-o", outFile];
  if (model.trim()) args.push("--model", model.trim());
  args.push(instruction);
  const stdout = await spawnCli(codex, args, stdin, timeoutMs, "Codex");
  let text: string;
  try { text = fs.readFileSync(outFile, "utf8"); fs.unlinkSync(outFile); } catch { text = stdout; }
  text = text.trim();
  if (!text) throw new Error("Codex gave an empty answer.");
  return text;
}

const stripThinking = (t: string) => t.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

/** Local model through Ollama's own API (lets us set the context size and turn thinking off). */
export async function runOllama(url: string, model: string, ctx: number, system: string, user: string): Promise<string> {
  const base = url.replace(/\/+$/, "");
  const body = (think: boolean) => JSON.stringify({
    model, stream: false, ...(think ? { think: false } : {}),
    options: { num_ctx: ctx },
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  });
  let res: RequestUrlResponse;
  try {
    res = await requestUrl({ url: base + "/api/chat", method: "POST", contentType: "application/json", body: body(true), throw: false });
    if (res.status >= 400 && /think/i.test(res.text)) {
      res = await requestUrl({ url: base + "/api/chat", method: "POST", contentType: "application/json", body: body(false), throw: false });
    }
  } catch (e) {
    throw new Error(`Couldn't reach Ollama at ${base}. Is the Ollama app running? (${(e as Error).message})`, { cause: e });
  }
  if (res.status === 404 && /not found/i.test(res.text)) throw new Error(`Ollama doesn't have "${model}" yet. Run: ollama pull ${model}`);
  if (res.status >= 400) throw new Error(`Ollama error ${res.status}: ${res.text.slice(0, 200)}`);
  const json = res.json as { message?: { content?: string } } | undefined;
  const text = stripThinking(json?.message?.content ?? "");
  if (!text) throw new Error("The local model gave an empty answer. Try a bigger context size or another model.");
  return text;
}

/** Any OpenAI-compatible server (LM Studio, llama.cpp server, Jan…). */
export async function runOpenAICompat(url: string, model: string, system: string, user: string): Promise<string> {
  const base = url.replace(/\/+$/, "");
  let res: RequestUrlResponse;
  try {
    res = await requestUrl({
      url: base + "/chat/completions", method: "POST", contentType: "application/json", throw: false,
      body: JSON.stringify({ model: model || undefined, stream: false, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    });
  } catch (e) {
    throw new Error(`Couldn't reach the local server at ${base}. Is it running? (${(e as Error).message})`, { cause: e });
  }
  if (res.status >= 400) throw new Error(`Local server error ${res.status}: ${res.text.slice(0, 200)}`);
  const json = res.json as { choices?: { message?: { content?: string } }[] } | undefined;
  const text = stripThinking(json?.choices?.[0]?.message?.content ?? "");
  if (!text) throw new Error("The local model gave an empty answer.");
  return text;
}

export const PROVIDER_NAMES: Record<AIProvider, string> = {
  claude: "Claude Code", codex: "Codex", ollama: "Ollama (local)", openai: "LM Studio / local server",
};
export const isLocal = (p: AIProvider) => p === "ollama" || p === "openai";

/** Send one prompt (instruction + data) to whichever AI is picked in settings. */
export async function runAI(plugin: ApolloPlugin, instruction: string, data: string, timeoutMs = 240000): Promise<string> {
  const s = plugin.settings;
  switch (s.aiProvider) {
    case "codex": {
      const codex = await findCli("codex", s.codexPath);
      if (!codex) throw new Error("Couldn't find Codex. Install it with `brew install --cask codex` (or `curl -fsSL https://chatgpt.com/codex/install.sh | sh`), run `codex` once to sign in, then press Test again. Still not found? Run `which codex` and paste the path in settings.");
      return runCodex(codex, instruction, data, s.coachModel, timeoutMs);
    }
    case "ollama":
      return runOllama(s.localUrl || LOCAL_DEFAULTS.ollama.url, s.localModel || LOCAL_DEFAULTS.ollama.model, s.localCtx, instruction, data);
    case "openai":
      return runOpenAICompat(s.localUrl || LOCAL_DEFAULTS.openai.url, s.localModel, instruction, data);
    default: {
      const claude = await findCli("claude", s.claudePath);
      if (!claude) throw new Error("Couldn't find Claude Code. Install it, run `claude` once to log in, or set its path in settings.");
      return runClaude(claude, instruction, data, s.coachModel, timeoutMs);
    }
  }
}

/** Where the daily notes live: the plugin setting, else Obsidian's Daily notes core plugin. */
function dailyConfig(plugin: ApolloPlugin): { folder: string; format: string } {
  // Not part of the public API, so read it defensively.
  const app = plugin.app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { instance?: { options?: { folder?: string; format?: string } } } | null } };
  const core = app.internalPlugins?.getPluginById?.("daily-notes")?.instance?.options ?? {};
  const folder = (plugin.settings.notesFolder || core.folder || "").replace(/^\/+|\/+$/g, "");
  return { folder, format: core.format || "YYYY-MM-DD" };
}

/** Strip a daily note down to what someone actually wrote (no empty template tables, embeds, frontmatter). */
export function cleanNote(text: string, max = 3000): string {
  const out: string[] = [];
  for (const raw of text.replace(/^---\n[\s\S]*?\n---\n?/, "").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const t = line.trim();
    if (t.startsWith("![[") || t.startsWith("%%")) continue;
    if (t.startsWith("|")) {
      if (/^\|[\s\-:|]+\|?$/.test(t)) continue; // separator row
      const cells = t.replace(/^\||\|$/g, "").split("|").map((c) => c.replace(/\*\*/g, "").trim()).filter((c) => c && !/^-+$/.test(c));
      if (cells.length <= 1) continue; // empty or label-only rows (e.g. a bare "4AM")
      out.push("| " + cells.join(" | "));
      continue;
    }
    if (/^([-*+]|\d+[.)])(\s+\[[ xX]\])?\s*:?\s*$/.test(t)) continue; // empty bullet / checkbox
    if (/^\d+\)\s*$/.test(t)) continue;
    out.push(line.length > 220 ? line.slice(0, 220) + "…" : line);
  }
  // Drop headings with nothing under them (e.g. an empty "## Journaling:").
  const kept = out.filter((l, i) => {
    if (!/^#{1,6}\s/.test(l.trim())) return true;
    for (let j = i + 1; j < out.length; j++) {
      if (!out[j].trim()) continue;
      return !/^#{1,6}\s/.test(out[j].trim());
    }
    return false;
  });
  let res = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (res.length > max) res = res.slice(0, max) + "\n…(cut)";
  return res;
}

async function dailyNotes(plugin: ApolloPlugin, today: Moment): Promise<string> {
  const { folder, format } = dailyConfig(plugin);
  const parts: string[] = [];
  for (let i = plugin.settings.notesDays - 1; i >= 0; i--) {
    const d = today.clone().subtract(i, "day");
    const path = (folder ? folder + "/" : "") + d.format(format) + ".md";
    const f = plugin.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) continue;
    const body = cleanNote(await plugin.app.vault.cachedRead(f));
    if (body) parts.push(`### ${d.format("ddd D MMM")}${i === 0 ? " (today)" : ""}\n${body}`);
  }
  return parts.join("\n\n");
}

/** Plain-text summary of the habits and the last N days, piped to Claude. */
export async function buildData(plugin: ApolloPlugin, today: Moment, days: number): Promise<string> {
  const data = plugin.store.data;
  const H = data.habits;
  const lines: string[] = [];
  lines.push("HABITS");
  for (const h of H) {
    const kind = h.type === "check" ? "tick box" : `number${h.min !== undefined && h.max !== undefined ? ` ${h.min}–${h.max}` : ""}${h.unit ? " " + h.unit : ""}${goalText(h) && h.goal != null ? `, goal ${goalText(h)}` : ", no goal (just tracked)"}`;
    lines.push(`- ${h.icon} ${h.name}: ${kind}; scheduled ${daysText(h)}${h.minimum && counts(h) ? "; part of the Minimum Day" : ""}`);
  }
  lines.push("", `HABIT LOG (last ${days} days, oldest first; ✓ done, ✗ missed, · not scheduled, ? before tracking started on ${data.startDate}, — no number)`);
  lines.push(["date", ...H.map((h) => h.icon + " " + h.name), "Minimum day"].join(" | "));
  const from = today.clone().subtract(days - 1, "day");
  for (const d = from.clone(); !d.isAfter(today, "day"); d.add(1, "day")) {
    const k = key(d);
    const cells = H.map((h) => {
      const v = value(data, k, h);
      if (h.type === "number") return typeof v === "number" ? String(v) : "—";
      if (v === true) return "✓";
      if (k < data.startDate) return "?";
      if (!scheduled(h, d)) return "·";
      return d.isSame(today, "day") ? "(not yet)" : "✗";
    });
    const ms = minState(data, d, today);
    const msTxt = { done: "✅", miss: "❌", open: "(open)", off: "rest day", before: "?", future: "", logged: "", empty: "" }[ms];
    lines.push([d.format("ddd D MMM"), ...cells, msTxt].join(" | "));
  }
  const st = (d: Moment) => minState(data, d, today);
  lines.push("", `Minimum Day streak: ${streak(st, today)} (best ${bestStreak(st, firstDay(data), today)}). Last 7 days: ${pct(rate(st, today.clone().subtract(6, "day"), today))}. Last 30 days: ${pct(rate(st, today.clone().subtract(29, "day"), today))}.`);
  if (plugin.settings.coachNotes) {
    const notes = await dailyNotes(plugin, today);
    if (notes) lines.push("", `DAILY NOTES (last ${plugin.settings.notesDays} days: journal, to-dos, timetable; cleaned up)`, notes);
  }
  const recent = data.coach.slice(0, 3).map((c) => `(${c.date}${c.q ? `, asked "${c.q}"` : ""}) ${c.text.replace(/\s+/g, " ").slice(0, 300)}`);
  if (recent.length) lines.push("", "YOUR LAST MESSAGES (don't repeat yourself):", ...recent);
  return lines.join("\n");
}

const ROLE = "You are Apollo, a warm, honest habit coach living inside the user's Obsidian habits page. Their habit data comes with this message (piped in, or as the user message).";
const RULES = "Be specific to the data; no generic productivity advice. Bad days get kindness plus 'never miss twice', not guilt. Don't invent data. Don't use tools, don't run commands, don't read files; just answer. Plain markdown, no headings, no tables. Talk to the user as 'you'.";

/** How the coach writes unless the user writes their own style in settings. */
export const DEFAULT_STYLE = [
  "Open with one warm sentence that shows you actually read their day (what they did, what changed, what they wrote).",
  "Then three short parts, each starting with a bold label:",
  "**Win:** one specific thing they did well, with real numbers or times.",
  "**Worth watching:** one honest pattern or slip, backed by the numbers (e.g. a sleep score going 79 → 87 → 60).",
  "**Today:** one small, concrete next step tied to their Minimum Day (say **Tonight:** in the evening).",
  "Motivate them and be honest about where they can do better, in the same message. No guilt, no filler. Use their habit emojis. Under 120 words.",
].join("\n");
function notesRule(plugin: ApolloPlugin) {
  return plugin.settings.coachNotes ? "Their recent daily notes come with the data too: use them to see how they actually spent their time (journal, to-dos, timetable, gratitude). Refer to them naturally; don't quote long passages." : "";
}
function styleRule(style: string) { return "HOW TO WRITE:\n" + (style.trim() || DEFAULT_STYLE); }

/** Short name of the AI that wrote a message, shown next to it on the page. */
export function aiLabel(s: { aiProvider: AIProvider; coachModel: string; localModel: string }): string {
  const name = { claude: "Claude Code", codex: "Codex", ollama: "Ollama", openai: "LM Studio" }[s.aiProvider];
  const model = isLocal(s.aiProvider) ? s.localModel : s.coachModel;
  return model.trim() ? `${name} · ${model.trim()}` : name;
}

export function instruction(plugin: ApolloPlugin, kind: "daily" | "manual", today: Moment): string {
  const when = kind === "daily"
    ? `It's the morning of ${today.format("dddd D MMMM")}. Write the morning check-in: how yesterday (${today.clone().subtract(1, "day").format("dddd")}) went, and what the recent trend says.`
    : `It's ${moment().format("dddd D MMMM, HH:mm")}. The user tapped "Coach me": check in on today so far and the recent trend, and tell them what to do next.`;
  return [ROLE, when, RULES, notesRule(plugin), styleRule(plugin.settings.coachStyle)].filter(Boolean).join("\n");
}

export async function askCoach(plugin: ApolloPlugin, kind: "daily" | "manual"): Promise<void> {
  const s = plugin.settings;
  const today = moment().startOf("day");
  const text = await runAI(plugin, instruction(plugin, kind, today), await buildData(plugin, today, s.coachDays));
  plugin.store.addCoach({ date: today.format(DATE), at: new Date().toISOString(), kind, q: kind === "daily" ? "🌅 Morning check-in" : "✨ Coach me", by: aiLabel(s), text });
}

/** One of the suggested questions: the answer is saved on the page like a coach message. */
export async function askQuestion(plugin: ApolloPlugin, label: string, prompt: string): Promise<void> {
  const s = plugin.settings;
  const today = moment().startOf("day");
  const ins = [ROLE, `It's ${moment().format("dddd D MMMM, HH:mm")}. The user asked: "${prompt}"`,
    "Answer that question first and directly, in under 160 words. Keep the tone of HOW TO WRITE below; use its bold labels only where they fit the question.", RULES, notesRule(plugin), styleRule(s.coachStyle)].filter(Boolean).join("\n");
  const text = await runAI(plugin, ins, await buildData(plugin, today, s.coachDays));
  plugin.store.addCoach({ date: today.format(DATE), at: new Date().toISOString(), kind: "question", q: label, by: aiLabel(s), text });
}

export interface ChatMsg { role: "user" | "assistant"; text: string }

/** Free chat: the whole conversation is sent each time (stateless, so it never mixes with other Claude Code sessions). */
export async function askChat(plugin: ApolloPlugin, history: ChatMsg[]): Promise<string> {
  const s = plugin.settings;
  const today = moment().startOf("day");
  const convo = history.map((m) => `${m.role === "user" ? "USER" : "APOLLO"}: ${m.text}`).join("\n\n");
  const ins = [ROLE, `It's ${moment().format("dddd D MMMM, HH:mm")}. You're in a chat with the user. The conversation is at the end of the data; reply to the user's last message.`,
    "Be conversational and concise (under 180 words unless they ask for more). Keep the tone of HOW TO WRITE below, but don't force its labels into a chat. It's fine to ask one short follow-up question.", RULES, notesRule(plugin), styleRule(s.coachStyle)].filter(Boolean).join("\n");
  return runAI(plugin, ins, (await buildData(plugin, today, s.coachDays)) + "\n\nCONVERSATION\n" + convo);
}

/** Suggested questions shown under the coach message. */
export const QUESTIONS: { label: string; prompt: string }[] = [
  { label: "⭐ Rate my day", prompt: "Rate my day today out of 10 from my habits (and my daily note if you have it). Say why in two lines, and the one thing that would have made it a 10." },
  { label: "🧭 Get back on track", prompt: "I want to get back on track. Give me a simple plan for the next 3 days based on what my data shows: small, concrete, starting with the minimum." },
  { label: "🎯 What matters most", prompt: "Analyze my data and tell me the single most important thing for me to focus on right now, and why." },
  { label: "📊 This week vs last", prompt: "Compare this week with last week: what improved, what slipped, and one thing to change." },
  { label: "😴 Sleep & habits", prompt: "Look at my sleep score next to my other habits (and my notes if you have them). Do you see a link? Be honest if there isn't enough data yet." },
];
