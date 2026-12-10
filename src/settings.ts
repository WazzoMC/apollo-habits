import { App, Modal, Notice, Platform, PluginSettingTab, Setting, SettingDefinitionGroup, SettingDefinitionItem, SettingDefinitionList } from "obsidian";
import { moment } from "./time";
import type ApolloPlugin from "./main";
import { makeId } from "./store";
import { daysText, goalText } from "./stats";
import { DEFAULT_STYLE, isLocal, PROVIDER_NAMES, runAI } from "./coach";
import { AIProvider, Habit, LOCAL_DEFAULTS } from "./types";

export class HabitModal extends Modal {
  private h: Habit;
  constructor(private plugin: ApolloPlugin, habit: Habit | null, private done: () => void) {
    super(plugin.app);
    this.h = habit
      ? (JSON.parse(JSON.stringify(habit)) as Habit)
      : { id: "", name: "", icon: "✅", type: "check", days: [], minimum: false, goal: null, goalDir: "atLeast" };
  }

  onOpen() {
    this.titleEl.setText(this.h.id ? "Edit habit" : "New habit");
    this.draw();
  }

  private draw() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("apollo-modal");
    const h = this.h;
    new Setting(contentEl).setName("Name").addText((t) => t.setPlaceholder("Read 10 pages").setValue(h.name).onChange((v) => (h.name = v)));
    new Setting(contentEl).setName("Emoji").addText((t) => { t.setValue(h.icon).onChange((v) => (h.icon = v.trim() || "•")); t.inputEl.addClass("apollo-emoji-input"); });
    new Setting(contentEl).setName("Type").setDesc("Tick box, or a number you type in (like a sleep score).")
      .addDropdown((d) => d.addOption("check", "✅ Tick box").addOption("number", "🔢 Number").setValue(h.type)
        .onChange((v) => { h.type = v as Habit["type"]; this.draw(); }));
    if (h.type === "number") {
      const num = (v: string) => (v.trim() === "" || isNaN(Number(v)) ? undefined : Number(v));
      new Setting(contentEl).setName("Range").setDesc("Lowest and highest value allowed (optional).")
        .addText((t) => { t.setPlaceholder("min").setValue(h.min?.toString() ?? "").onChange((v) => (h.min = num(v))); t.inputEl.addClass("apollo-small-input"); })
        .addText((t) => { t.setPlaceholder("max").setValue(h.max?.toString() ?? "").onChange((v) => (h.max = num(v))); t.inputEl.addClass("apollo-small-input"); });
      new Setting(contentEl).setName("Unit").addText((t) => { t.setPlaceholder("pages, km, h…").setValue(h.unit ?? "").onChange((v) => (h.unit = v.trim() || undefined)); t.inputEl.addClass("apollo-small-input"); });
      new Setting(contentEl).setName("Goal").setDesc("Leave empty to just track the number (it then never counts as missed).")
        .addDropdown((d) => d.addOption("atLeast", "at least").addOption("atMost", "at most").setValue(h.goalDir ?? "atLeast").onChange((v) => (h.goalDir = v as Habit["goalDir"])))
        .addText((t) => { t.setPlaceholder("e.g. 80").setValue(h.goal?.toString() ?? "").onChange((v) => (h.goal = num(v) ?? null)); t.inputEl.addClass("apollo-small-input"); });
    }
    const daysSet = new Setting(contentEl).setName("Days").setDesc("Which days it's expected. None picked = every day.");
    const row = daysSet.controlEl.createDiv({ cls: "apollo-day-picker" });
    for (let w = 1; w <= 7; w++) {
      const b = row.createEl("button", { cls: "apollo-day-btn", text: moment().isoWeekday(w).format("dd") });
      if (h.days.includes(w)) b.addClass("is-on");
      b.onclick = () => { h.days = h.days.includes(w) ? h.days.filter((x) => x !== w) : [...h.days, w].sort(); this.draw(); };
    }
    new Setting(contentEl).setName("Part of the Minimum Day").setDesc("Doing all Minimum habits = ✅ Minimum day, which is what the streak counts. Numbers need a goal to count.")
      .addToggle((t) => t.setValue(h.minimum).onChange((v) => (h.minimum = v)));
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setCta().setButtonText("Save").onClick(() => {
        if (!h.name.trim()) { new Notice("Give the habit a name."); return; }
        h.name = h.name.trim();
        if (h.type === "number" && h.min !== undefined && h.max !== undefined && h.min > h.max) { new Notice("Min is bigger than max."); return; }
        if (!h.id) h.id = makeId(h.name, this.plugin.store.data.habits.map((x) => x.id));
        if (h.type === "check") { delete h.min; delete h.max; delete h.unit; h.goal = null; }
        this.plugin.store.upsertHabit(h);
        this.close();
        this.done();
      }));
  }
}

class ConfirmModal extends Modal {
  constructor(app: App, private msg: string, private ok: () => void, private cancelled?: () => void) { super(app); }
  private done = false;
  onOpen() {
    this.contentEl.createEl("p", { text: this.msg });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setDestructive().setButtonText("Remove").onClick(() => { this.done = true; this.ok(); this.close(); }));
  }
  onClose() { if (!this.done) this.cancelled?.(); }
}

type SettingsRecord = Record<string, unknown>;

/** Settings that change which other settings show up, or their descriptions. */
const STRUCTURAL = new Set(["coachEnabled", "aiProvider", "coachNotes", "coachDaily"]);

export class ApolloSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: ApolloPlugin) { super(app, plugin); }

  getControlValue(key: string): unknown {
    const v = (this.plugin.settings as unknown as SettingsRecord)[key];
    return key === "localCtx" ? String(v) : v;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const p = this.plugin;
    const s = p.settings as unknown as SettingsRecord;
    let v: unknown = typeof value === "string" ? value.trim() : value;
    if (key === "localCtx") v = Number(value);
    if (key === "dataFile" && !v) v = "Apollo/habits.md";
    if (key === "aiProvider") {
      const next = v as AIProvider;
      // Swap in the right default address/model when moving between local servers.
      if (isLocal(next)) {
        const knownUrls = Object.values(LOCAL_DEFAULTS).map((x) => x.url);
        if (!p.settings.localUrl || knownUrls.includes(p.settings.localUrl)) p.settings.localUrl = LOCAL_DEFAULTS[next].url;
        if (next === "ollama" && !p.settings.localModel) p.settings.localModel = LOCAL_DEFAULTS.ollama.model;
      }
    }
    s[key] = v;
    await p.saveSettings();
    if (STRUCTURAL.has(key)) this.update();
    else this.refreshDomState();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const p = this.plugin;
    const set = () => p.settings;
    const habits = p.store.data.habits;
    const coachOn = () => set().coachEnabled;
    const using = (...ps: AIProvider[]) => () => set().coachEnabled && ps.includes(set().aiProvider);
    const prov = set().aiProvider;
    const BLOCK = "```apollo\n```";

    const habitList: SettingDefinitionList = {
      type: "list",
      heading: "Habits",
      emptyState: "No habits yet. Add one with +.",
      addItem: { name: "Add habit", action: () => new HabitModal(p, null, () => this.update()).open() },
      onReorder: (from, to) => { p.store.reorderHabit(from, to); this.update(); },
      onDelete: (i) => {
        const h = p.store.data.habits[i];
        if (!h) return;
        new ConfirmModal(this.app, `Remove ${h.icon} ${h.name}? Its history is deleted too.`,
          () => { p.store.removeHabit(h.id); this.update(); },
          () => this.update()).open();
      },
      items: habits.map((h) => ({
        name: `${h.icon}  ${h.name}`,
        desc: [h.type === "check" ? "tick box" : "number", goalText(h), daysText(h), h.minimum ? "⭐ minimum" : ""].filter(Boolean).join(" · "),
        action: () => new HabitModal(p, h, () => this.update()).open(),
      })),
    };

    const page: SettingDefinitionGroup = {
      type: "group",
      heading: "Page",
      items: [
        { name: "Photos folder", desc: "A random photo from this folder sits at the top of the page. Click it for another. Empty = no photo.", control: { type: "folder", key: "photosFolder", placeholder: "Folder" } },
        { name: "Messages folder", desc: "Notes in this folder: every line is one short message, shown on the page. Click it for another. Empty = none.", control: { type: "folder", key: "messagesFolder", placeholder: "Folder" } },
        {
          name: "Data file",
          desc: "Your habits, log and coach messages live in this note (the data sits in a json block inside it), so they sync and back up like any other note. Change the path, then press Load to switch to that note (a new one is created if missing).",
          render: (setting) => {
            let path = set().dataFile;
            setting.addText((t) => t.setValue(path).onChange((v) => { path = v.trim(); }));
            setting.addButton((b) => b.setButtonText("Load").onClick(async () => {
              set().dataFile = path || "Apollo/habits.md";
              await p.saveSettings();
              await p.store.flush();
              await p.store.load(set().dataFile);
              new Notice("Apollo: data file loaded");
              this.update();
            }));
          },
        },
        {
          name: "Home view",
          desc: createFragment((f) => {
            f.appendText("Paste this into any note (e.g. your homepage) for the small version: status, streak, today's habits and the week. Write ");
            f.createEl("code", { text: "```apollo full" });
            f.appendText(" on the first line instead to show the whole page in a note.");
            f.createEl("pre", { cls: "apollo-snippet" }).createEl("code", { text: BLOCK });
          }),
          render: (setting) => {
            setting.addButton((b) => b.setButtonText("Copy").onClick(async () => {
              await navigator.clipboard.writeText(BLOCK);
              new Notice("Copied. Paste it into your note.");
            }));
          },
        },
      ],
    };

    const coach: SettingDefinitionGroup = {
      type: "group",
      heading: "Coach (AI)",
      items: [
        { name: "Turn on the coach", desc: "An AI reads your last few weeks of habits and writes short messages on the page, answers questions and chats. Nothing else from your vault is sent (unless you turn on daily notes below).", control: { type: "toggle", key: "coachEnabled" } },
        {
          name: "AI",
          desc: isLocal(prov)
            ? "🔒 Local: runs on your own computer. Nothing leaves it."
            : `☁️ ${PROVIDER_NAMES[prov]} runs on this computer but sends the data to ${prov === "claude" ? "Anthropic" : "OpenAI"} using the account you're logged into. Desktop only.`,
          visible: coachOn,
          control: { type: "dropdown", key: "aiProvider", options: PROVIDER_NAMES },
        },
        {
          name: "Not available on this device",
          desc: `${PROVIDER_NAMES[prov]} runs in a terminal on a computer, so it can't run here. Messages it wrote still show up on the page. A local server on your network works here.`,
          visible: () => coachOn() && !isLocal(set().aiProvider) && !Platform.isDesktopApp,
        },
        { name: "Claude Code path", desc: "Leave empty to find it automatically (works for the usual installs on Mac and Linux).", visible: using("claude"), control: { type: "text", key: "claudePath", placeholder: "auto" } },
        { name: "Codex path", desc: "Leave empty to find it automatically (works for the usual installs on Mac and Linux).", visible: using("codex"), control: { type: "text", key: "codexPath", placeholder: "auto" } },
        { name: "Model", desc: "Optional, e.g. sonnet or opus for Claude Code. Empty = the tool's default.", visible: using("claude", "codex"), control: { type: "text", key: "coachModel", placeholder: "default" } },
        {
          name: "Server address",
          desc: prov === "openai" ? "The server's OpenAI-compatible address. LM Studio: http://localhost:1234/v1" : "Ollama's address. Default: http://localhost:11434",
          visible: using("ollama", "openai"),
          control: { type: "text", key: "localUrl", placeholder: prov === "openai" ? LOCAL_DEFAULTS.openai.url : LOCAL_DEFAULTS.ollama.url },
        },
        {
          name: "Local model",
          desc: prov === "openai"
            ? "The model id shown in your server. Empty = whatever is loaded."
            : "Must be pulled first (ollama pull <name>). 8 GB: qwen3.5:4b · old/slow laptop: qwen3.5:2b · 16 GB+: qwen3.5:9b or gemma4:e4b",
          visible: using("ollama", "openai"),
          control: { type: "text", key: "localModel", placeholder: prov === "openai" ? "auto" : "qwen3.5:4b" },
        },
        {
          name: "Context size",
          desc: "How much text the model can read at once. Bigger needs more memory. 8192 fits 8 GB with a 4B model; lower it if answers fail.",
          visible: using("ollama"),
          control: { type: "dropdown", key: "localCtx", options: { "4096": "4096", "8192": "8192", "16384": "16384", "32768": "32768" } },
        },
        {
          name: "Check the connection",
          desc: "Sends a tiny test message to the AI you picked.",
          visible: coachOn,
          render: (setting) => {
            setting.addButton((b) => b.setButtonText("Test").onClick(async () => {
              b.setDisabled(true).setButtonText("Testing…");
              try {
                const out = await runAI(p, "Reply with exactly: Apollo coach is ready.", "(no data, this is a connection test)", 90000);
                new Notice(`✅ ${PROVIDER_NAMES[set().aiProvider]}: ${out.slice(0, 80)}`, 8000);
              } catch (e) {
                new Notice("❌ " + (e as Error).message, 12000);
              }
              b.setDisabled(false).setButtonText("Test");
            }));
          },
        },
        { name: "Morning message", desc: "Once a day, after the time below, the coach writes about yesterday. Obsidian has to be open (it catches up when you open it).", visible: coachOn, control: { type: "toggle", key: "coachDaily" } },
        {
          name: "Morning time",
          desc: "24-hour time, e.g. 05:00.",
          visible: () => coachOn() && set().coachDaily,
          control: { type: "text", key: "coachTime", placeholder: "05:00", validate: (v: string) => (/^\d{1,2}:\d{2}$/.test(v.trim()) ? undefined : "Use HH:MM, e.g. 05:00") },
        },
        { name: "Days of history", desc: "How many days of habits the coach reads.", visible: coachOn, control: { type: "slider", key: "coachDays", min: 7, max: 60, step: 1 } },
        {
          name: "How the coach writes",
          desc: "The coach's writing rules. Change them however you like; ↺ brings back the default (warm opener, then Win · Worth watching · Today).",
          visible: coachOn,
          render: (setting) => {
            setting.addTextArea((t) => {
              t.setValue(set().coachStyle.trim() || DEFAULT_STYLE).onChange(async (v) => {
                set().coachStyle = v.trim() === DEFAULT_STYLE ? "" : v;
                await p.saveSettings();
              });
              t.inputEl.rows = 8;
              t.inputEl.addClass("apollo-style-input");
            });
            setting.addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip("Reset to default").onClick(async () => {
              set().coachStyle = "";
              await p.saveSettings();
              this.update();
            }));
          },
        },
        {
          name: "Read my daily notes",
          desc: "Also gives the coach your last few daily notes (journal, to-dos, timetable; empty template parts are stripped), so it can see how you actually spent your time. "
            + (isLocal(prov) ? "With a local AI they stay on your computer." : `They're sent through ${PROVIDER_NAMES[prov]} like the habit data. Pick a local AI above to keep them on your computer.`),
          visible: coachOn,
          control: { type: "toggle", key: "coachNotes" },
        },
        { name: "Days of daily notes", desc: "How many of the most recent daily notes it reads." + (isLocal(prov) ? " Small local models do better with 3–5." : ""), visible: () => coachOn() && set().coachNotes, control: { type: "slider", key: "notesDays", min: 1, max: 14, step: 1 } },
        { name: "Daily notes folder", desc: "Empty = use the folder and date format from Obsidian's Daily notes settings.", visible: () => coachOn() && set().coachNotes, control: { type: "folder", key: "notesFolder", placeholder: "auto" } },
      ],
    };

    return [habitList, page, coach];
  }
}
