import { Component, FuzzySuggestModal, ItemView, MarkdownRenderChild, Modal, Notice, Platform, Plugin, Setting, TAbstractFile, TFile, TFolder, Vault, WorkspaceLeaf } from "obsidian";
import { moment } from "./time";
import { ApolloSettings, DEFAULT_SETTINGS, DATE, Habit } from "./types";
import { Store } from "./store";
import { PageState, Renderer } from "./render";
import { ApolloSettingTab } from "./settings";
import { askCoach, askQuestion, ChatMsg, isLocal } from "./coach";
import { ChatModal } from "./chat";
import { isDone } from "./stats";

export const VIEW_TYPE = "apollo-habits-view";
const IMG = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "heic"];

/** Something on screen that redraws when the data changes, without jumping. */
class Target {
  private comp: Component | null = null;
  private waiting = false;
  constructor(
    private el: HTMLElement,
    private owner: Component,
    private draw: (into: HTMLElement, comp: Component) => void,
    private scroller: () => HTMLElement | null,
  ) {}

  refresh() {
    // Don't redraw under the user's fingers while they type a number.
    const a = activeDocument.activeElement as HTMLElement | null;
    if (a && a.tagName === "INPUT" && this.el.contains(a)) {
      if (!this.waiting) {
        this.waiting = true;
        a.addEventListener("blur", () => { this.waiting = false; window.setTimeout(() => this.refresh(), 0); }, { once: true });
      }
      return;
    }
    const sc = this.scroller();
    const top = sc ? sc.scrollTop : 0;
    // Build the new content off-screen, then swap in one go: the height never drops to zero, so nothing jumps.
    const comp = new Component();
    this.owner.addChild(comp);
    const fresh = createDiv();
    this.draw(fresh, comp);
    this.el.replaceChildren(...Array.from(fresh.childNodes));
    if (this.comp) this.owner.removeChild(this.comp);
    this.comp = comp;
    if (sc) sc.scrollTop = top;
  }

  destroy() { if (this.comp) this.owner.removeChild(this.comp); this.comp = null; }
}

class ApolloView extends ItemView {
  private target: Target | null = null;
  st: PageState = { day: moment().format(DATE), range: 30, picker: false, pickMonth: moment().format("YYYY-MM"), year: null, photo: Math.floor(Math.random() * 1e4), msg: Math.floor(Math.random() * 1e4) };
  constructor(leaf: WorkspaceLeaf, private plugin: ApolloPlugin) { super(leaf); }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Habits"; }
  getIcon() { return "flame"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("apollo-view");
    const host = this.contentEl.createDiv();
    this.target = new Target(host, this, (into, comp) => {
      if (!this.plugin.store.loaded) { into.createDiv({ cls: "apollo-muted", text: "Loading…" }); return; }
      // Keep "today" fresh if the page stays open past midnight.
      if (moment(this.st.day).isAfter(moment(), "day")) this.st.day = moment().format(DATE);
      this.plugin.renderer.page(into, this.st, comp, () => this.target?.refresh());
    }, () => this.contentEl);
    this.plugin.targets.add(this.target);
    this.target.refresh();
  }

  async onClose() {
    if (this.target) { this.plugin.targets.delete(this.target); this.target.destroy(); }
  }
}

class BlockChild extends MarkdownRenderChild {
  private target: Target | null = null;
  st: PageState = { day: moment().format(DATE), range: 30, picker: false, pickMonth: moment().format("YYYY-MM"), year: null, photo: Math.floor(Math.random() * 1e4), msg: Math.floor(Math.random() * 1e4) };
  constructor(el: HTMLElement, private plugin: ApolloPlugin, private full: boolean) { super(el); }
  onload() {
    this.target = new Target(this.containerEl, this, (into, comp) => {
      if (!this.plugin.store.loaded) { into.createDiv({ cls: "apollo-muted", text: "Loading habits…" }); return; }
      if (this.full) this.plugin.renderer.page(into, this.st, comp, () => this.target?.refresh());
      else this.plugin.renderer.home(into);
    }, () => this.containerEl.closest<HTMLElement>(".markdown-preview-view, .cm-scroller"));
    this.plugin.targets.add(this.target);
    this.target.refresh();
  }
  onunload() { if (this.target) { this.plugin.targets.delete(this.target); this.target.destroy(); } }
}

class NumberModal extends Modal {
  constructor(private plugin: ApolloPlugin, private h: Habit) { super(plugin.app); }
  onOpen() {
    const k = moment().format(DATE);
    const cur = this.plugin.store.data.log[k]?.[this.h.id];
    this.titleEl.setText(`${this.h.icon} ${this.h.name}`);
    let val = typeof cur === "number" ? String(cur) : "";
    const save = () => {
      const n = Number(val);
      this.plugin.store.set(k, this.h.id, val.trim() === "" || isNaN(n) ? undefined : n);
      this.close();
    };
    new Setting(this.contentEl).setName("Today").addText((t) => {
      t.inputEl.type = "number";
      t.setValue(val).onChange((v) => (val = v));
      t.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
      window.setTimeout(() => t.inputEl.focus(), 50);
    }).addButton((b) => b.setCta().setButtonText("Save").onClick(save));
  }
}

class LogModal extends FuzzySuggestModal<Habit> {
  constructor(private plugin: ApolloPlugin) { super(plugin.app); this.setPlaceholder("Log a habit for today…"); }
  getItems() { return this.plugin.store.data.habits; }
  getItemText(h: Habit) {
    const k = moment().format(DATE);
    return `${h.icon} ${h.name}${isDone(this.plugin.store.data, k, h) ? "  ✓" : ""}`;
  }
  onChooseItem(h: Habit) {
    if (h.type === "number") { new NumberModal(this.plugin, h).open(); return; }
    const k = moment().format(DATE);
    const now = !isDone(this.plugin.store.data, k, h);
    this.plugin.store.set(k, h.id, now);
    new Notice(`${h.icon} ${h.name} ${now ? "✓" : "unticked"}`);
  }
}

export default class ApolloPlugin extends Plugin {
  settings!: ApolloSettings;
  store!: Store;
  renderer!: Renderer;
  targets = new Set<Target>();
  coachBusy = false;
  coachError = "";
  chat: ChatMsg[] = [];
  chatBusy = false;
  private lastDailyTry = 0;
  private msgCache: string[] | null = null;
  private msgLoading = false;

  async onload() {
    await this.loadSettings();
    this.store = new Store(this.app);
    this.renderer = new Renderer(this);
    this.store.on("change", () => this.refreshAll());

    this.registerView(VIEW_TYPE, (leaf) => new ApolloView(leaf, this));
    this.addSettingTab(new ApolloSettingTab(this.app, this));
    this.addRibbonIcon("flame", "Open habits", () => this.openPage());
    this.addCommand({ id: "open", name: "Open habits page", callback: () => this.openPage() });
    this.addCommand({ id: "log", name: "Log a habit for today", callback: () => new LogModal(this).open() });
    this.addCommand({
      id: "chat", name: "Chat with the coach",
      checkCallback: (checking) => {
        if (!this.coachAvailable()) return false;
        if (!checking) this.openChat();
        return true;
      },
    });
    this.addCommand({
      id: "coach", name: "Ask the coach now",
      checkCallback: (checking) => {
        if (!this.coachAvailable()) return false;
        if (!checking) void this.runCoach("manual");
        return true;
      },
    });
    this.registerObsidianProtocolHandler("apollo", () => this.openPage());
    this.registerMarkdownCodeBlockProcessor("apollo", (src, el, ctx) => {
      ctx.addChild(new BlockChild(el, this, src.trim().toLowerCase() === "full"));
    });

    const onFile = (f: TAbstractFile, oldPath?: string) => {
      void this.store.onFileChanged(f);
      const mf = this.settings.messagesFolder;
      if (mf && (f.path.startsWith(mf + "/") || oldPath?.startsWith(mf + "/"))) { this.msgCache = null; this.refreshAll(); }
      const pf = this.settings.photosFolder;
      if (pf && (f.path.startsWith(pf + "/") || oldPath?.startsWith(pf + "/")) && !(f instanceof TFile && f.path === this.settings.dataFile)) this.refreshAll();
    };
    this.registerEvent(this.app.vault.on("modify", (f) => onFile(f)));
    this.registerEvent(this.app.vault.on("create", (f) => onFile(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => onFile(f)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => onFile(f, old)));

    this.app.workspace.onLayoutReady(async () => {
      try {
        const moved = await this.store.migrateToNote(this.settings.dataFile);
        if (moved !== this.settings.dataFile) { this.settings.dataFile = moved; await this.saveData(this.settings); }
      } catch (e) {
        console.error("Apollo: couldn't move the data into a note", e);
      }
      await this.store.load(this.settings.dataFile);
      window.setTimeout(() => this.maybeDailyCoach(), 15000);
    });
    this.registerInterval(window.setInterval(() => this.maybeDailyCoach(), 5 * 60 * 1000));
    // Redraw once just after midnight so "today" moves on.
    this.registerInterval(window.setInterval(() => { if (moment().format("HH:mm") === "00:01") this.refreshAll(); }, 60 * 1000));
  }

  onunload() { void this.store?.flush(); }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<ApolloSettings> | null);
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.msgCache = null;
    this.refreshAll();
  }

  refreshAll() { for (const t of this.targets) t.refresh(); }

  async openPage() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (existing) { void this.app.workspace.revealLeaf(existing); return; }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }

  photos(): TFile[] {
    const f = this.settings.photosFolder && this.app.vault.getAbstractFileByPath(this.settings.photosFolder);
    if (!(f instanceof TFolder)) return [];
    const out: TFile[] = [];
    Vault.recurseChildren(f, (c) => { if (c instanceof TFile && IMG.includes(c.extension.toLowerCase())) out.push(c); });
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  messages(): string[] {
    if (this.msgCache) return this.msgCache;
    if (!this.msgLoading) void this.loadMessages();
    return [];
  }

  private async loadMessages() {
    const f = this.settings.messagesFolder && this.app.vault.getAbstractFileByPath(this.settings.messagesFolder);
    const files: TFile[] = [];
    if (f instanceof TFolder) Vault.recurseChildren(f, (c) => { if (c instanceof TFile && c.extension === "md") files.push(c); });
    else if (f instanceof TFile && f.extension === "md") files.push(f);
    this.msgLoading = true;
    const out: string[] = [];
    try {
      for (const file of files) {
        const text = (await this.app.vault.cachedRead(file)).replace(/^---\n[\s\S]*?\n---\n?/, "");
        for (let line of text.split("\n")) {
          line = line.trim();
          if (!line || line.startsWith("#") || line.startsWith("%%") || line.startsWith("![[") || line === "---") continue;
          line = line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^>\s*/, "").replace(/^\[[ x]\]\s*/, "").trim();
          if (line) out.push(line);
        }
      }
    } finally { this.msgLoading = false; }
    const had = this.msgCache ? this.msgCache.length : -1;
    this.msgCache = out;
    if (out.length || had > 0) this.refreshAll();
  }

  /** CLI providers need a computer; local servers work anywhere Obsidian can reach them. */
  coachAvailable(): boolean {
    return this.settings.coachEnabled && (Platform.isDesktopApp || isLocal(this.settings.aiProvider));
  }

  openChat(first?: string) { new ChatModal(this, first).open(); }

  async runCoach(kind: "daily" | "manual", q?: { label: string; prompt: string }) {
    if (this.coachBusy) return;
    this.coachBusy = true;
    this.coachError = "";
    this.refreshAll();
    try {
      if (q) await askQuestion(this, q.label, q.prompt);
      else await askCoach(this, kind);
    } catch (e) {
      this.coachError = "Coach: " + (e as Error).message;
      if (kind === "manual") new Notice(this.coachError, 8000);
      console.error("Apollo coach:", e);
    } finally {
      this.coachBusy = false;
      this.refreshAll();
    }
  }

  private maybeDailyCoach() {
    const s = this.settings;
    if (!this.coachAvailable() || !s.coachDaily || this.coachBusy || !this.store.loaded || this.store.error) return;
    const data = this.store.data;
    if (!data.habits.length) return;
    const [hh, mm] = s.coachTime.split(":").map(Number);
    const due = moment().startOf("day").add(hh || 0, "hours").add(mm || 0, "minutes");
    if (moment().isBefore(due)) return;
    const today = moment().format(DATE);
    if (data.coach.some((c) => c.date === today && c.kind === "daily")) return;
    // Only bother if something was logged in the window the coach reads.
    const from = moment().subtract(s.coachDays, "days").format(DATE);
    if (!Object.keys(data.log).some((k) => k >= from)) return;
    if (Date.now() - this.lastDailyTry < 30 * 60 * 1000) return;
    this.lastDailyTry = Date.now();
    void this.runCoach("daily");
  }
}
