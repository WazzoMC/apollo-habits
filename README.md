# Apollo Habits

A calm, minimal habits page for Obsidian.

- **One page** (its own tab) with everything: tap to log, a ◀ ▶ day picker for forgotten days, a this-week grid, streaks, 7/30-day rates, a 26-week heatmap and line charts for number habits (e.g. a 1–100 sleep score, with a 7-day average).
- **Minimum Day**: mark the habits that matter most with ⭐. Doing all of them = a ✅ minimum day, which is what the 🔥 streak counts. "Never miss twice" nudges after a slip.
- **Edit habits in settings**: add, rename, remove, reorder; tick box or number (range, unit, optional goal at least / at most); pick the days.
- **Home view**: put a code block with the language `apollo` in any note for a small version (status, streak, today's habits, week strip). Use `apollo` with the word `full` inside for the whole page.
- **Photos and messages** from folders you pick (every line of every note in the messages folder is one message).
- **Coach (optional)**: an AI reads your last few weeks of habits and writes a short message on the page every morning (while Obsidian is open), answers suggested questions (⭐ Rate my day, 🧭 Get back on track…) and chats with you. Optionally it also reads your recent daily notes. Pick **Claude Code**, **Codex**, or a **local AI** (Ollama / LM Studio) that never sends anything off your computer. See [Setting up the coach](#setting-up-the-coach).
- **Your data stays yours**: everything is in one ordinary note in your vault (default `Apollo/habits.md`, the data sits in a `json` block inside it). Because it's a normal note, Obsidian Sync, iCloud, Git and every other sync method carry it with no extra settings, and it survives uninstalling the plugin.

Works on desktop and mobile (the coach is desktop only).

## Setting up the coach

Settings → Apollo Habits → **Coach (AI)** → turn it on → pick an **AI** → press **Test**.

| AI | Where your data goes | Needs | Works on phone |
|---|---|---|---|
| Claude Code | Anthropic, through your Claude account | Claude Code installed + logged in | No (runs on a computer) |
| Codex | OpenAI, through your ChatGPT/OpenAI account | Codex CLI installed + logged in | No |
| Ollama (local) | **Stays on your computer** | Ollama + a model (free) | Yes, if the phone can reach the computer running Ollama |
| LM Studio / local server | **Stays on your computer** | LM Studio (or any OpenAI-compatible server) | Same as above |

If you turn on **Read my daily notes**, those notes go wherever the habit data goes. Want your journal to stay private? Use a local AI.

### Claude Code
1. Install it: `curl -fsSL https://claude.ai/install.sh | bash` (or see the [Claude Code docs](https://docs.claude.com/en/docs/claude-code)).
2. Run `claude` once in a terminal and log in.
3. In Apollo pick **Claude Code** and press **Test**. Leave the path empty; Apollo finds it in the usual places. If it can't, run `which claude` and paste the result.

### Codex
1. Install it, any one of these:
   - Homebrew: `brew install --cask codex`
   - OpenAI's installer: `curl -fsSL https://chatgpt.com/codex/install.sh | sh`
   - npm: `npm install -g @openai/codex`. If this fails with **EACCES / permission denied**, your Node was installed for the whole system; use one of the two options above instead (don't use `sudo`).
2. Run `codex` once in a terminal and choose **Sign in with ChatGPT**.
3. Pick **Codex** and press **Test**. Apollo runs `codex exec` in a temporary folder, read-only. If it's not found, run `which codex` and paste the path into **Codex path**.

### Local AI with Ollama (recommended for privacy)
1. Install [Ollama](https://ollama.com/download) (Mac: the app, or `brew install --cask ollama` · Linux: `curl -fsSL https://ollama.com/install.sh | sh`) and open it. A llama icon appears in the menu bar.
2. Download a model that fits your computer:

   | Your computer | Model | Command |
   |---|---|---|
   | 8 GB RAM (MacBook Air M1–M5, most laptops) | Qwen 3.5 4B (default) | `ollama pull qwen3.5:4b` |
   | Old or slow laptop (e.g. an older ThinkPad) | Qwen 3.5 2B | `ollama pull qwen3.5:2b` |
   | 16 GB RAM or more | Qwen 3.5 9B or Gemma 4 E4B | `ollama pull qwen3.5:9b` |

3. In Apollo pick **Ollama (local)**, type the model name (e.g. `qwen3.5:4b`) and press **Test**.
4. Tips: small models do better with **3–5 days of daily notes**. If answers fail, lower **Context size** to 4096. The first answer after a restart is slower while the model loads.

**Use your fast computer from a slow one (or your phone).** On the computer running Ollama, let it listen on your network (Mac: `launchctl setenv OLLAMA_HOST 0.0.0.0` then restart Ollama; Linux: set `OLLAMA_HOST=0.0.0.0` for the service). On the other device set **Server address** to `http://<that computer's IP>:11434`. Only do this on a network you trust.

### LM Studio (or any OpenAI-compatible server)
1. Install [LM Studio](https://lmstudio.ai) and open it once. Search for a model (e.g. Qwen 3.5 4B; on a Mac pick an **MLX** version if there is one, it's built for Apple chips) and download it.
   Start the server in the **Developer** tab, or in a terminal: `lms server start`.
2. In Apollo pick **LM Studio / local server**. The address is `http://localhost:1234/v1`. Leave the model empty to use whatever is loaded, then press **Test**.
   llama.cpp's `llama-server`, Jan and similar tools work the same way: give their `/v1` address.

## Where your data lives

| What | Where |
|---|---|
| Your habits, your log and the coach's messages (last 30) | One note in your vault (Settings → Apollo Habits → **Data file**, default `Apollo/habits.md`). It syncs and backs up like any other note. Versions before 0.1.3 used a `.json` file; Apollo moves it into the note by itself and keeps the old file as `.json.bak`. |
| Plugin settings | `.obsidian/plugins/apollo-habits/data.json` |
| Chat with the coach | Only in memory while Obsidian is open. **New chat** or restarting clears it. |
| Photos and messages | The folders you pick. Apollo only reads them. |
| What the AI sees | Each time the coach runs, Apollo builds a summary (your habits, the last few weeks of ticks and numbers, and, if you turned it on, your recent daily notes) and hands it to the AI you picked. Nothing is sent anywhere else. |
| Claude Code | Runs with `--no-session-persistence`, so it doesn't keep a transcript on your computer. Anthropic handles the request under your Claude account's privacy settings. |
| Codex | Runs with `--ephemeral` (no session files on disk). OpenAI handles the request under your account's settings. |
| Ollama / LM Studio | Everything stays on your computer (or the machine you point it at). |

## Disclosures

- **Network:** the plugin makes no network requests by itself. If you pick **Ollama** or **LM Studio**, it talks to the address you set (by default a server on your own computer).
- **Third-party services (optional):** if you pick **Claude Code** or **Codex**, Apollo runs that program on your computer, and the program sends the habit summary (and daily notes if enabled) to Anthropic or OpenAI. Those services need their own accounts, which may be paid. The coach is off by default.
- **Files outside the vault (desktop only, coach only):** to run Claude Code or Codex, Apollo looks for the program in the usual install folders, asks your login shell where it is, runs it from your system's temporary folder, and reads Codex's answer from a temporary file it then deletes.
- No ads, no telemetry, no account needed for the plugin itself. Open source under the MIT license.

## Build from source (developers only)

You don't need this to use Apollo: install it from **Settings → Community plugins → Browse** and Obsidian downloads the finished files. This is only for changing the code.


```
npm install
npm run build      # → main.js
```

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/apollo-habits/` and enable it.

## Data format

Inside the note, in a ```` ```json ```` block:

```json
{
  "version": 1,
  "startDate": "2026-12-10",
  "habits": [{ "id": "read", "name": "Read", "icon": "📖", "type": "check", "days": [], "minimum": true }],
  "log": { "2026-12-10": { "read": true, "sleep": 82 } },
  "coach": [{ "date": "2026-12-10", "at": "…", "kind": "daily", "text": "…" }]
}
```

`id`s never change, so renaming a habit keeps its history.

## Roadmap

- Garmin watch app → small inbox → entries pulled into the data file
- Automatic sleep score
