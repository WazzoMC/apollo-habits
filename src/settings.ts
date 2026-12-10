import { AbstractInputSuggest, App, Modal, Notice, Platform, PluginSettingTab, Setting, TFolder, moment } from "obsidian";
import type ApolloPlugin from "./main";
import { makeId } from "./store";
import { daysText, goalText } from "./stats";
import { DEFAULT_STYLE, isLocal, PROVIDER_NAMES, runAI } from "./coach";
import { AIProvider, Habit, LOCAL_DEFAULTS } from "./types";

class FolderSuggest extends AbstractInputSuggest<TFolder> {
  constructor(app: App, private input: HTMLInputElement, private onPick: (v: string) => void) { super(app, input); }
  getSuggestions(q: string): TFolder[] {
    const s = q.toLowerCase();
    return this.app.vault.getAllLoadedFiles()
      .filter((f): f is TFolder => f instanceof TFolder && f.path !== "/" && f.path.toLowerCase().includes(s))
      .slice(0, 50);
  }
  renderSuggestion(f: TFolder, el: HTMLElement) { el.setText(f.path); }
  selectSuggestion(f: TFolder) { this.input.value = f.path; this.onPick(f.path); this.close(); }
}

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
  constructor(app: App, private msg: string, private ok: () => void) { super(app); }
  onOpen() {
    this.contentEl.createEl("p", { text: this.msg });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setDestructive().setButtonText("Remove").onClick(() => { this.ok(); this.close(); }));
  }
}

export class ApolloSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: ApolloPlugin) { super(app, plugin); }

  display() {
    const { containerEl } = this;
    const p = this.plugin;
    containerEl.empty();
    containerEl.addClass("apollo-settings");

    // ── Habits ──
    new Setting(containerEl).setName("Habits").setHeading();
    const list = containerEl.createDiv({ cls: "apollo-habit-list" });
    const habits = p.store.data.habits;
    if (!habits.length) list.createDiv({ cls: "apollo-muted", text: "No habits yet." });
    habits.forEach((h, i) => {
      const bits = [h.type === "check" ? "tick box" : "number", goalText(h), daysText(h), h.minimum ? "⭐ minimum" : ""].filter(Boolean);
      new Setting(list).setName(`${h.icon}  ${h.name}`).setDesc(bits.join(" · "))
        .addExtraButton((b) => b.setIcon("arrow-up").setTooltip("Move up").setDisabled(i === 0).onClick(() => { p.store.moveHabit(h.id, -1); this.display(); }))
        .addExtraButton((b) => b.setIcon("arrow-down").setTooltip("Move down").setDisabled(i === habits.length - 1).onClick(() => { p.store.moveHabit(h.id, 1); this.display(); }))
        .addExtraButton((b) => b.setIcon("pencil").setTooltip("Edit").onClick(() => new HabitModal(p, h, () => this.display()).open()))
        .addExtraButton((b) => b.setIcon("trash-2").setTooltip("Remove").onClick(() =>
          new ConfirmModal(this.app, `Remove ${h.icon} ${h.name}? Its history is deleted too.`, () => { p.store.removeHabit(h.id); this.display(); }).open()));
    });
    new Setting(containerEl).addButton((b) => b.setCta().setButtonText("+ Add habit").onClick(() => new HabitModal(p, null, () => this.display()).open()));

    // ── Page ──
    new Setting(containerEl).setName("Page").setHeading();
    new Setting(containerEl).setName("Photos folder").setDesc("A random photo from this folder sits at the top of the page. Click it for another. Empty = no photo.")
      .addSearch((s) => {
        s.setPlaceholder("Folder").setValue(p.settings.photosFolder).onChange(async (v) => { p.settings.photosFolder = v.trim(); await p.saveSettings(); });
        new FolderSuggest(this.app, s.inputEl, (v) => { p.settings.photosFolder = v; void p.saveSettings(); });
      });
    new Setting(containerEl).setName("Messages folder").setDesc("Notes in this folder: every line is one short message, shown on the page. Click it for another. Empty = none.")
      .addSearch((s) => {
        s.setPlaceholder("Folder").setValue(p.settings.messagesFolder).onChange(async (v) => { p.settings.messagesFolder = v.trim(); await p.saveSettings(); });
        new FolderSuggest(this.app, s.inputEl, (v) => { p.settings.messagesFolder = v; void p.saveSettings(); });
      });
    new Setting(containerEl).setName("Data file").setDesc("Your habits and log live in this JSON file in your vault. Changing it starts from that file (a new one is created if missing).")
      .addText((t) => t.setValue(p.settings.dataFile).onChange(async (v) => { p.settings.dataFile = v.trim() || "Apollo/habits.json"; await p.saveSettings(); }))
      .addButton((b) => b.setButtonText("Load").onClick(async () => { await p.store.flush(); await p.store.load(p.settings.dataFile); new Notice("Apollo: data file loaded"); this.display(); }));
    const BLOCK = "```apollo\n```";
    const homeDesc = createFragment((f) => {
      f.appendText("Paste this into any note (e.g. your homepage) for the small version: status, streak, today's habits and the week. Write ");
      f.createEl("code", { text: "```apollo full" });
      f.appendText(" on the first line instead to show the whole page in a note.");
      f.createEl("pre", { cls: "apollo-snippet" }).createEl("code", { text: BLOCK });
    });
    new Setting(containerEl).setName("Home view").setDesc(homeDesc)
      .addButton((b) => b.setButtonText("Copy").onClick(() => {
        void navigator.clipboard.writeText(BLOCK).then(() => new Notice("Copied. Paste it into your note."));
      }));

    // ── Coach ──
    new Setting(containerEl).setName("Coach (AI)").setHeading();
    new Setting(containerEl).setName("Turn on the coach")
      .setDesc("An AI reads your last few weeks of habits and writes short messages on the page, answers questions and chats. Nothing else from your vault is sent (unless you turn on daily notes below).")
      .addToggle((t) => t.setValue(p.settings.coachEnabled).onChange(async (v) => { p.settings.coachEnabled = v; await p.saveSettings(); this.display(); }));
    if (!p.settings.coachEnabled) return;

    const prov = p.settings.aiProvider;
    new Setting(containerEl).setName("AI")
      .setDesc(isLocal(prov)
        ? "🔒 Local: runs on your own computer. Nothing leaves it."
        : `☁️ ${PROVIDER_NAMES[prov]} runs on this computer but sends the data to ${prov === "claude" ? "Anthropic" : "OpenAI"} using the account you're logged into. Desktop only.`)
      .addDropdown((d) => {
        (Object.keys(PROVIDER_NAMES) as AIProvider[]).forEach((k) => d.addOption(k, PROVIDER_NAMES[k]));
        d.setValue(prov).onChange(async (v) => {
          const next = v as AIProvider;
          // Swap in the right default address/model when moving between local servers.
          if (isLocal(next)) {
            const knownUrls = Object.values(LOCAL_DEFAULTS).map((x) => x.url);
            if (!p.settings.localUrl || knownUrls.includes(p.settings.localUrl)) p.settings.localUrl = LOCAL_DEFAULTS[next].url;
            if (next === "ollama" && !p.settings.localModel) p.settings.localModel = LOCAL_DEFAULTS.ollama.model;
          }
          p.settings.aiProvider = next;
          await p.saveSettings();
          this.display();
        });
      });

    if (!isLocal(prov) && !Platform.isDesktopApp) {
      containerEl.createDiv({ cls: "apollo-muted", text: `${PROVIDER_NAMES[prov]} runs in a terminal on a computer, so it's not available on this device. Messages it wrote still show up on the page. A local server on your network works here.` });
    }

    if (prov === "claude" || prov === "codex") {
      const isClaude = prov === "claude";
      new Setting(containerEl).setName(`${PROVIDER_NAMES[prov]} path`).setDesc("Leave empty to find it automatically (works for the usual installs on Mac and Linux).")
        .addText((t) => t.setPlaceholder("auto").setValue(isClaude ? p.settings.claudePath : p.settings.codexPath)
          .onChange(async (v) => { if (isClaude) p.settings.claudePath = v.trim(); else p.settings.codexPath = v.trim(); await p.saveSettings(); }));
      new Setting(containerEl).setName("Model").setDesc(isClaude ? "Optional, e.g. sonnet or opus. Empty = Claude Code's default." : "Optional. Empty = Codex's default.")
        .addText((t) => t.setPlaceholder("default").setValue(p.settings.coachModel).onChange(async (v) => { p.settings.coachModel = v.trim(); await p.saveSettings(); }));
    } else {
      new Setting(containerEl).setName("Server address")
        .setDesc(prov === "ollama" ? "Ollama's address. Default: http://localhost:11434" : "The server's OpenAI-compatible address. LM Studio: http://localhost:1234/v1")
        .addText((t) => t.setPlaceholder(LOCAL_DEFAULTS[prov].url).setValue(p.settings.localUrl).onChange(async (v) => { p.settings.localUrl = v.trim(); await p.saveSettings(); }));
      new Setting(containerEl).setName("Model")
        .setDesc(prov === "ollama" ? "Must be pulled first (ollama pull <name>). 8 GB: qwen3.5:4b · old/slow laptop: qwen3.5:2b · 16 GB+: qwen3.5:9b or gemma4:e4b" : "The model id shown in your server. Empty = whatever is loaded.")
        .addText((t) => t.setPlaceholder(prov === "ollama" ? "qwen3.5:4b" : "auto").setValue(p.settings.localModel).onChange(async (v) => { p.settings.localModel = v.trim(); await p.saveSettings(); }));
      if (prov === "ollama") {
        new Setting(containerEl).setName("Context size").setDesc("How much text the model can read at once. Bigger needs more memory. 8192 fits 8 GB with a 4B model; lower it if answers fail.")
          .addDropdown((d) => { for (const n of [4096, 8192, 16384, 32768]) d.addOption(String(n), String(n)); d.setValue(String(p.settings.localCtx)).onChange(async (v) => { p.settings.localCtx = Number(v); await p.saveSettings(); }); });
      }
    }

    new Setting(containerEl).setName("Check the connection").setDesc("Sends a tiny test message to the AI you picked.")
      .addButton((b) => b.setButtonText("Test").onClick(async () => {
        b.setDisabled(true).setButtonText("Testing…");
        try {
          const out = await runAI(p, "Reply with exactly: Apollo coach is ready.", "(no data, this is a connection test)", 90000);
          new Notice(`✅ ${PROVIDER_NAMES[p.settings.aiProvider]}: ${out.slice(0, 80)}`, 8000);
        } catch (e) { new Notice("❌ " + (e as Error).message, 12000); }
        b.setDisabled(false).setButtonText("Test");
      }));

    new Setting(containerEl).setName("Morning message").setDesc("Once a day, after this time, the coach writes about yesterday. Obsidian has to be open (it catches up when you open it).")
      .addToggle((t) => t.setValue(p.settings.coachDaily).onChange(async (v) => { p.settings.coachDaily = v; await p.saveSettings(); }))
      .addText((t) => { t.setPlaceholder("05:00").setValue(p.settings.coachTime).onChange(async (v) => { if (/^\d{1,2}:\d{2}$/.test(v.trim())) { p.settings.coachTime = v.trim(); await p.saveSettings(); } }); t.inputEl.addClass("apollo-small-input"); });
    new Setting(containerEl).setName("Days of history").setDesc("How many days of habits the coach reads.")
      .addSlider((s) => s.setLimits(7, 60, 1).setValue(p.settings.coachDays).onChange(async (v) => { p.settings.coachDays = v; await p.saveSettings(); }));
    const style = new Setting(containerEl).setName("How the coach writes")
      .setDesc("These are the coach's writing rules. Change them however you like; Reset brings back the default (warm opener, then Win · Worth watching · Today).");
    style.addTextArea((t) => {
      t.setValue(p.settings.coachStyle.trim() || DEFAULT_STYLE).onChange(async (v) => {
        p.settings.coachStyle = v.trim() === DEFAULT_STYLE ? "" : v;
        await p.saveSettings();
      });
      t.inputEl.rows = 8;
      t.inputEl.addClass("apollo-style-input");
    });
    style.addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip("Reset to default").onClick(async () => {
      p.settings.coachStyle = "";
      await p.saveSettings();
      this.display();
    }));
    new Setting(containerEl).setName("Read my daily notes")
      .setDesc("Also gives the coach your last few daily notes (journal, to-dos, timetable; empty template parts are stripped), so it can see how you actually spent your time. " + (isLocal(prov) ? "With a local AI they stay on your computer." : `They're sent through ${PROVIDER_NAMES[prov]} like the habit data. Pick a local AI above to keep them on your computer.`))
      .addToggle((t) => t.setValue(p.settings.coachNotes).onChange(async (v) => { p.settings.coachNotes = v; await p.saveSettings(); this.display(); }));
    if (p.settings.coachNotes) {
      new Setting(containerEl).setName("Days of daily notes").setDesc("How many of the most recent daily notes it reads." + (isLocal(prov) ? " Small local models do better with 3–5." : ""))
        .addSlider((s) => s.setLimits(1, 14, 1).setValue(p.settings.notesDays).onChange(async (v) => { p.settings.notesDays = v; await p.saveSettings(); }));
      new Setting(containerEl).setName("Daily notes folder").setDesc("Empty = use the folder and date format from Obsidian's Daily notes settings.")
        .addSearch((s) => {
          s.setPlaceholder("auto").setValue(p.settings.notesFolder).onChange(async (v) => { p.settings.notesFolder = v.trim(); await p.saveSettings(); });
          new FolderSuggest(this.app, s.inputEl, (v) => { p.settings.notesFolder = v; void p.saveSettings(); });
        });
    }
  }
}
