# Levelpod

> Conversation as character build. A programmable on-face conversation copilot for the Even Realities G2.

5 scenario agents (Interview / Date / Negotiation / Translate / Social) + DIY agent + RPG-style personality dimension scoring.

See [`DESIGN.md`](DESIGN.md) for the full design rationale.

---

## Stack

```
┌── G2 Simulator (or real G2)
│      ↓ runs at http://localhost:5173
├── Plugin (Vite + TypeScript + @evenrealities/even_hub_sdk)
│      ↓ ws://localhost:8765 (binary PCM)
├── Brain (Python: faster-whisper + websockets)
│      ↓ http://localhost:8766/llm (proxied)
├── Configurator + LLM relay (Express)
│      ↓ uses ANTHROPIC_API_KEY env var
└── Anthropic Claude Haiku 4.5
```

---

## Prerequisites

- **Node.js** ≥ 22
- **Python** ≥ 3.10
- **Anthropic API key** — `export ANTHROPIC_API_KEY=sk-ant-...`
- **Even Hub Simulator** + CLI installed globally:
  ```bash
  npm install -g @evenrealities/evenhub-simulator @evenrealities/evenhub-cli
  ```

---

## First-time setup

```bash
# Configurator + LLM relay
cd configurator && npm install && cd ..

# Plugin
cd plugin && npm install && cd ..

# Brain (Python venv)
cd brain
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..
```

---

## Run

Open 4 terminals.

**Terminal 1 — Plugin (Vite dev server)**
```bash
cd plugin && npm run dev
# serves on http://localhost:5173
```

**Terminal 2 — Configurator + LLM relay**
```bash
export ANTHROPIC_API_KEY=sk-ant-...
cd configurator && node server.js
# serves on http://localhost:8766
```

**Terminal 3 — Brain (transcription)**
```bash
cd brain && source .venv/bin/activate
python brain.py
# listens on ws://localhost:8765
# first run downloads Whisper tiny.en (~40MB)
```

**Terminal 4 — Simulator**
```bash
evenhub-simulator http://localhost:5173 --automation-port 9898
# pick your audio input the first time
# the HUD window opens on your desktop
```

---

## Test it

1. Open the simulator window. You should see:
   - Top: `Interview (smart)`
   - Middle: empty bordered box
   - Bottom: `Agent: Interview / Speak — suggestions appear here.`
2. Speak into your laptop mic. Trigger box should fill with partial transcript.
3. Finish a sentence (especially with a `?`) — within ~3s suggestions appear.
4. Click in the simulator window to pick suggestion #2 (single-click default).
5. Or use `curl -X POST http://127.0.0.1:9898/api/input -d '{"action":"up"}' -H "Content-Type: application/json"` for swipe up = pick #1.

### Switch agents (dev console)

In the plugin webview's devtools, run:
```js
window.lp.switch(1)   // 0 = Interview, 1 = Date, 2 = Negotiation, ...
window.lp.fire("salary expectations?")    // bypass mic, trigger a suggestion
window.lp.summary()                         // show end-of-session recap
```

### Create a custom agent

Open http://localhost:8766/ in a browser. Fill the form. Save. The plugin polls every 3s and adds it to the agent pool.

---

## Demo automation API

The simulator's HTTP automation lets you script demos:

```bash
# Health
curl http://127.0.0.1:9898/api/ping

# Screenshot the HUD
curl http://127.0.0.1:9898/api/screenshot/glasses -o hud.png

# Read plugin console (incremental)
curl 'http://127.0.0.1:9898/api/console?since_id=0'

# Send gesture
curl -X POST http://127.0.0.1:9898/api/input \
  -H 'Content-Type: application/json' \
  -d '{"action":"click"}'   # or "up" / "down" / "double_click"
```

---

## Design constraints (the 60-second TL;DR)

- HUD: 576×288, 4-bit greyscale, max 3 lines visible at once
- Per-line budget: ~50 chars (English, with kerning)
- Suggestions are tagged with personality dimensions; each pick scores +10 XP
  spread across the chosen dims
- Default trigger mode is `smart`: only fires on questions or finalized utterances
- Background-keep-alive supported via `setBackgroundState` (TODO in v1)

---

## Hackathon footnote

Built April 26, 2026 for AGI House × Even Realities Proactive Agent Build Day.

Pre-existing libraries used:
- `@evenrealities/even_hub_sdk` 0.0.10
- `@evenrealities/evenhub-simulator` 0.7.3
- `@evenrealities/evenhub-cli` 0.1.13
- `faster-whisper` 1.2.1 (CTranslate2)
- Anthropic Claude Haiku 4.5

Original: plugin (`plugin/`), brain (`brain/`), configurator (`configurator/`), agent prompts, scoring + dimension system, HUD layout, archetype table.
