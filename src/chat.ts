import { Component, MarkdownRenderer, Modal, Notice } from "obsidian";
import type ApolloPlugin from "./main";
import { askChat, ChatMsg, QUESTIONS } from "./coach";

/** A small chat with the coach, like chatting with Claude. Lives in memory until "New chat" or Obsidian closes. */
export class ChatModal extends Modal {
  private comp = new Component();
  private list!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;

  constructor(private plugin: ApolloPlugin, private first?: string) { super(plugin.app); }

  onOpen() {
    this.comp.load();
    this.modalEl.addClass("apollo-chat-modal");
    this.titleEl.setText("✨ Ask the coach");
    const { contentEl } = this;
    contentEl.addClass("apollo", "apollo-chat");
    this.list = contentEl.createDiv({ cls: "apollo-chat-list" });
    const bar = contentEl.createDiv({ cls: "apollo-chat-bar" });
    this.input = bar.createEl("textarea", { cls: "apollo-chat-input", attr: { rows: "2", placeholder: "Ask anything about your habits, your days, what to do next…" } });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void this.send(); }
    });
    const btns = bar.createDiv({ cls: "apollo-chat-btns" });
    this.sendBtn = btns.createEl("button", { cls: "mod-cta apollo-btn", text: "Send" });
    this.sendBtn.onclick = () => this.send();
    const clear = btns.createEl("button", { cls: "apollo-btn", text: "New chat" });
    clear.onclick = () => { this.plugin.chat = []; this.draw(); this.input.focus(); };
    this.draw();
    if (this.first) { this.input.value = this.first; void this.send(); }
    else window.setTimeout(() => this.input.focus(), 50);
  }

  onClose() { this.comp.unload(); this.contentEl.empty(); }

  private draw() {
    this.list.empty();
    const msgs = this.plugin.chat;
    if (!msgs.length) {
      this.list.createDiv({ cls: "apollo-muted", text: "Apollo sees your habits" + (this.plugin.settings.coachNotes ? " and your recent daily notes" : "") + ". Try one:" });
      const row = this.list.createDiv({ cls: "apollo-qs" });
      for (const q of QUESTIONS) {
        const b = row.createEl("button", { cls: "apollo-q", text: q.label });
        b.onclick = () => { this.input.value = q.prompt; void this.send(); };
      }
    }
    for (const m of msgs) {
      const b = this.list.createDiv({ cls: "apollo-bubble is-" + m.role });
      if (m.role === "user") b.setText(m.text);
      else void MarkdownRenderer.render(this.app, m.text, b, "", this.comp);
    }
    if (this.plugin.chatBusy) this.list.createDiv({ cls: "apollo-bubble is-assistant is-typing", text: "Thinking…" });
    this.sendBtn && (this.sendBtn.disabled = this.plugin.chatBusy);
    this.list.scrollTop = this.list.scrollHeight;
  }

  private async send() {
    const text = this.input.value.trim();
    if (!text || this.plugin.chatBusy) return;
    this.input.value = "";
    const history: ChatMsg[] = [...this.plugin.chat, { role: "user", text }];
    this.plugin.chat = history;
    this.plugin.chatBusy = true;
    this.draw();
    try {
      const reply = await askChat(this.plugin, history);
      this.plugin.chat = [...this.plugin.chat, { role: "assistant", text: reply }];
    } catch (e) {
      new Notice("Coach: " + (e as Error).message, 8000);
      this.plugin.chat = this.plugin.chat.slice(0, -1);
      this.input.value = text;
    } finally {
      this.plugin.chatBusy = false;
      if (this.contentEl.isConnected) this.draw();
    }
  }
}
