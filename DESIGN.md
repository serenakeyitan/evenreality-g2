# Levelpod — Design Doc

> **Conversation as character build.**
> A programmable on-face copilot for the Even Realities G2.
> 5 scenario agents + DIY agent + RPG-style personality dimensions.

---

## 1. Positioning

> "Glint shows answers. Cue remembers people. **Levelpod lets you build a personality.**"

| | Cluely (desktop) | Glint (G2) | Cue (G2) | **Levelpod (G2)** |
|---|---|---|---|---|
| Form factor | Mac screen | Glasses HUD | Glasses HUD | **Glasses HUD** |
| Output | Long answers | Streaming text | Person card | **3 ranked phrases w/ personality dims** |
| User agency | None — accept answer | Pick agent | None — auto recognize | **Pick which version of self to play** |
| Accumulation | None | None | Per-person memory | **Cross-session personality build** |
| Differentiator | First mover | Multi-agent platform | Voiceprint memory | **RPG-ification of conversation** |

**Tagline candidates (pick one in demo):**
1. *"Conversation as character build."*
2. *"Pick your voice. Build your character."*
3. *"What if every reply was a +1 to a trait you chose?"*

---

## 2. Core Loop (the 6-second cycle)

```
[t=0]   Other person speaks
[t=1.5] Layer-1 trigger fires (silence / question / R1 press)
[t=1.6] Build prompt with: agent + history + last turn
[t=2.0] Stream LLM (Claude Haiku 4.5)
[t=3.0] First suggestion lands on HUD
[t=4.0] All 3 suggestions visible, each tagged w/ +Dimensions
[t=4.5] User picks 1/2/3 via TOUCH single-click
[t=4.6] +Dimensions accumulate to personality store
[t=5.0] HUD fades; user speaks the chosen line (or improvises)
```

End-of-session screen:

```
┌─── Today's Build ───┐
│ 18 conversations    │
│ ████████░░ +47 Conf │
│ ██████░░░░ +28 Emp  │
│ ████░░░░░░ +15 Auth │
│ ███████░░░ +33 Hum  │
│ Style: Charming Pro │
└─────────────────────┘
```

---

## 3. Architecture

```
┌──────────────────────────────────────────────────────────────┐
│ DEMO LAPTOP                                                  │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  brain.py  (ws://localhost:8765)                       │ │
│  │  • faster-whisper (tiny.en or base.en streaming)       │ │
│  │  • Resemblyzer (1v1 me/them diarization)               │ │
│  │  • Returns: { speaker, text, is_final, ts }            │ │
│  └────────────────────────────────────────────────────────┘ │
│                          ▲                                   │
│                          │ WebSocket binary (PCM) + JSON     │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  plugin/ (Vite + TS, runs in WebView)                  │ │
│  │  • bridge.audioControl(true) → audioEvent.audioPcm     │ │
│  │  • Forward PCM to brain over WS                        │ │
│  │  • Layer-1 trigger logic                               │ │
│  │  • Build prompt + Anthropic streaming                  │ │
│  │  • textContainerUpgrade for HUD                        │ │
│  │  • TOUCH/R1 handlers → personality scoring             │ │
│  │  • setBackgroundState for resume                       │ │
│  └────────────────────────────────────────────────────────┘ │
│                          ▲                                   │
│                          │ http://localhost:5173             │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  evenhub-simulator                                     │ │
│  │  • Renders HUD on laptop screen (demo visible)         │ │
│  │  • Emits audioEvent every 100ms (16kHz S16LE)          │ │
│  │  • Inputs via /api/input or click in window            │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  configurator/ (Vite, http://localhost:5174)           │ │
│  │  • DIY agent web form                                  │ │
│  │  • POST → small Express endpoint → shared state file   │ │
│  │  • Plugin polls or reads via WS                        │ │
│  └────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### Why a Python brain?

- `faster-whisper` and `Resemblyzer` are Python-native; WASM ports exist but slower
- Keeps WebView lean (no model loading in browser)
- Cue already validated this exact stack
- WS is the only coupling — easy to swap out later

### Data contract

**Plugin → Brain (binary frame):** raw PCM bytes (16kHz S16LE mono, ~3200 bytes per 100ms chunk)

**Plugin → Brain (text frame):**
```json
{ "type": "control", "action": "calibrate_user" | "session_reset" }
```

**Brain → Plugin (text frame):**
```json
// partial transcript
{ "type": "partial", "speaker": "them" | "me", "text": "...", "ts": 1234567890 }
// final transcript (committed when speaker pauses 800ms+)
{ "type": "final", "speaker": "them" | "me", "text": "...", "ts": 1234567890 }
// calibration done
{ "type": "calibrated", "ok": true }
```

---

## 4. Hardware/SDK constraints (from full SDK read)

| Constraint | Number | Implication |
|---|---|---|
| HUD resolution | 576×288, 4-bit grey | Text-only UI |
| Line height | 27px (LVGL fixed) | Max 10 lines, realistically 7 |
| Single line capacity | ~80 chars (English) | Suggestions must be ≤50 chars to leave room for `+Dim` tags |
| Containers per page | max 12 (8 text + 4 image + lists) | We use 3 text only |
| `isEventCapture: 1` | exactly one container | Suggestions container is the active one |
| `textContainerUpgrade` | flicker-free, max 2000 chars | Use for all live updates |
| `rebuildPageContainer` | flickers, use sparingly | Use only for agent switch + summary |
| Audio | 16kHz S16LE PCM mono, 100ms chunks | Matches simulator emission |
| IMU | 100–1000ms pacing (P100..P1000) | Not used in v1 |
| Background | headless WebView migration via `setBackgroundState` | Required for "phone locked" demo |
| Network | fetch + WS, must whitelist domains in `app.json` | Whitelist anthropic + localhost |
| Storage | `bridge.setLocalStorage` (string KV), browser storage unreliable | Chunk session @ 50KB |
| Gestures | press / double-press / swipe up / swipe down (× temple + R1) | Map: see §6 |

---

## 5. HUD layout (3 text containers)

```
y=0   ┌─────────────────────────────────────────────┐ ← #1 STATUS
      │ Interview · 🔔  ⚡17 🌱8 🎯12              │   h=30, no border
y=30  ├─────────────────────────────────────────────┤ ← #2 TRIGGER
      │ Them: "expected salary range?"              │   h=36, border=1
y=66  ├─────────────────────────────────────────────┤ ← #3 SUGGESTIONS (event capture)
      │                                             │   h=222, padding=8
      │ ⚡ "$135k base + equity"   +Auth +Conf       │
      │ 🌱 "Flexible — what's your band?"   +Hum    │
      │ 🎯 "Your last senior hire?"   +Probe        │
      │                                             │
y=288 └─────────────────────────────────────────────┘
```

- **STATUS** — agent name, mode (🔇/🔔/📢), running personality scores
- **TRIGGER** — last "them" utterance that fired the suggestion (also acts as ASR sanity check)
- **SUGGESTIONS** — the 3 phrases; this container is `isEventCapture: 1`

State machine on SUGGESTIONS:
- Empty `▒▒▒` → showing 3 → faded after 5s

---

## 6. Input map

| Surface | Gesture | Action |
|---|---|---|
| Temple touchpad | Single-click | Confirm / select highlighted suggestion |
| Temple touchpad | Double-click | Cycle mode 🔇 → 🔔 → 📢 |
| Temple touchpad | Swipe up | Pick suggestion 1 (top) |
| Temple touchpad | Swipe down | Pick suggestion 3 (bottom) |
| R1 ring | Single-click | Manual trigger ("help me now") |
| R1 ring | Double-click | Open agent selector list |

In simulator: only `up` / `down` / `click` / `double_click` via `/api/input`. R1 not modeled — **for sim demo we use temple gestures for everything**.

Mapping for simulator:
- click → pick #2 (middle)
- up → pick #1
- down → pick #3
- double_click → cycle mode

---

## 7. Layer-1 trigger logic (local, no LLM)

```ts
function shouldTrigger(turn: Turn, mode: Mode, lastFireTs: number): boolean {
  if (mode === 'always') return turn.is_final && turn.speaker === 'them'
  if (mode === 'silent') return false  // R1 only

  // SMART (default)
  if (turn.speaker !== 'them') return false
  if (Date.now() - lastFireTs < 4000) return false  // throttle

  if (turn.text.includes('?')) return true
  if (/^(why|how|what|when|where|who|can you|do you|did you|tell me)/i.test(turn.text)) return true
  if (turn.is_final) return true  // they finished a thought

  return false
}
```

R1 manual fire bypasses everything.

---

## 8. Prompt template

```
You are a real-time conversation copilot displayed on smart glasses (HUD,
576×288, max 50 chars per suggestion line).

SCENARIO: {agent.name}
SCENARIO BRIEF: {agent.brief}

PERSONALITY DIMENSIONS available for this scenario:
{agent.dimensions}

USER OBJECTIVE: {agent.objective}

CONVERSATION SO FAR (oldest → newest):
{recent_8_turns}

The other person JUST said:
"{latest_turn}"

{trigger_context}  // "User pressed help" or "Auto trigger"

YOUR TASK
Generate exactly 3 suggested phrases the user can say next.
Each must:
- Be max 10 words (≤50 chars including punctuation)
- Score 1–2 personality dimensions from the list above
- Be different in approach (not paraphrases of one idea)
- Sound human, not LLM-y. No "as an AI". No "I would suggest".

OUTPUT JSON ARRAY ONLY. No preamble. No code fences.
[
  {"say": "...", "dims": ["X", "Y"], "icon": "⚡"},
  {"say": "...", "dims": ["Z"],     "icon": "🌱"},
  {"say": "...", "dims": ["W"],     "icon": "🎯"}
]

Icon hints (pick the one matching the vibe):
⚡ bold/assertive | 🌱 humble/vulnerable | 🎯 curious/probing
💎 warm/empathic | 🔥 playful/witty
```

---

## 9. Five preset agents

### 9.1 Interview
```yaml
name: Interview
brief: User is in a job interview. Wants the offer. Sound competent, not arrogant.
objective: Land the role with strong-but-flexible terms.
dimensions:
  - Confidence: project competence and conviction
  - Authority: lead with credibility, results, ownership
  - Humility: acknowledge gaps, show coachability
  - Curiosity: ask about the team/role/challenges
  - Storytelling: use specific examples + metrics
```

### 9.2 Date
```yaml
name: Date
brief: First date. Build chemistry, not interview vibes.
objective: Make them want a second date.
dimensions:
  - Vulnerability: share something real
  - Humor: light playful or genuine wit
  - Mystery: leave them wanting more
  - Empathy: validate before pivoting
  - Boldness: take a small social risk
```

### 9.3 Negotiation
```yaml
name: Negotiation
brief: Price/terms negotiation. Never accept first offer.
objective: Better outcome than walking in.
dimensions:
  - Anchor: first credible number
  - Concede: small give-back to build rapport
  - Probe: ask what's behind their position
  - Walk-Away: signal alternative without bluffing
  - Rapport: humanize the deal
```

### 9.4 Translate
```yaml
name: Translate
brief: User is non-native in English; other person speaks fluent English.
objective: Stay in conversation without breaking flow.
dimensions:
  - Clarify: confirm meaning
  - Acknowledge: signal you're following
  - Bridge: simple English back
  - Probe: ask gracefully when unclear
  - Affirm: positive social signal
```

### 9.5 Social
```yaml
name: Social
brief: Networking, party, small talk. User feels stuck.
objective: Move the conversation forward.
dimensions:
  - Listening: reflect what they said
  - Disclose: parallel from your life
  - Question: open follow-up
  - Validate: emotional acknowledgement
  - Redirect: change topic gracefully
```

---

## 10. DIY agent (Option A: Web form)

`configurator/` is a tiny Vite app at `localhost:5174`:

```
┌─ Levelpod Configurator ─────────────────┐
│                                          │
│ Agent name: [_______________]            │
│                                          │
│ Brief / situation:                       │
│ [_____________________________________]  │
│                                          │
│ Your objective:                          │
│ [_____________________________________]  │
│                                          │
│ Dimensions (one per line, name: desc):   │
│ ┌──────────────────────────────────────┐ │
│ │ Confidence: project conviction       │ │
│ │ Empathy: validate emotion first      │ │
│ │ Probe: ask what's underneath         │ │
│ └──────────────────────────────────────┘ │
│                                          │
│ [ Save & Activate ]                      │
└──────────────────────────────────────────┘
```

On submit → POST to `localhost:8766/agents` (a tiny Express server) → file `~/.levelpod/agents.json` → plugin polls every 2s OR receives WS push.

In demo: judge fills "applying for engineering manager role at Stripe, has 6yo kid, wants $250k base" → click Save → switch agent on glasses → run conversation.

---

## 11. Personality scoring system

```ts
type Score = Record<string /*dim*/, number>

function applyChoice(scores: Score, dims: string[]) {
  const weight = 10 / dims.length  // single-dim = +10, dual = +5/+5
  for (const d of dims) scores[d] = (scores[d] ?? 0) + weight
}
```

Persisted to `bridge.setLocalStorage('lp.scores.<agent>', JSON.stringify(scores))`.

Cross-session aggregation (used in summary screen): sum across all agents' scores.

---

## 12. End-of-session summary screen

Triggered by:
- Session inactive 90s
- User holds R1 (or in sim: long press not modeled → auto after N choices)
- Manual via `/api/input` for demo

Render via `rebuildPageContainer` (one big text container):

```
Session Recap
─────────────
12 exchanges
4 chosen suggestions

Personality build:
████████░░ +47 Confidence
██████░░░░ +28 Empathy
████░░░░░░ +15 Authority
███████░░░ +33 Humor

Style: "The Charming Pro"
```

The "style" label comes from a tiny LLM call: top 2 dims → archetype name from a fixed list:
- Confidence + Authority = "The Founder"
- Confidence + Humor = "The Charming Pro"
- Empathy + Vulnerability = "The Connector"
- Curiosity + Storytelling = "The Anthropologist"
- Boldness + Mystery = "The Heat-Seeker"
- ... (~10 archetypes)

---

## 13. File layout

```
levelpod/
├── DESIGN.md                  ← this file
├── README.md                  ← runbook
├── package.json               ← workspace root
├── app.json                   ← evenhub manifest
├── plugin/
│   ├── package.json
│   ├── vite.config.ts
│   ├── index.html
│   └── src/
│       ├── main.ts            ← bootstrap
│       ├── bridge.ts          ← waitForEvenAppBridge wrapper
│       ├── hud.ts             ← container layout + render
│       ├── audio.ts           ← mic loop + WS to brain
│       ├── llm.ts             ← Anthropic streaming
│       ├── triggers.ts        ← Layer-1 logic
│       ├── session.ts         ← turns + scores + persistence
│       ├── agents.ts          ← 5 presets + DIY load
│       ├── archetypes.ts      ← style label table
│       └── input.ts           ← gesture handlers
├── brain/
│   ├── pyproject.toml
│   ├── README.md
│   └── brain.py               ← WS server + Whisper + Resemblyzer
└── configurator/
    ├── package.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── main.ts
        └── server.ts          ← tiny Express on :8766
```

---

## 14. Risk register

| Risk | Severity | Mitigation |
|---|---|---|
| BLE hop latency adds 500ms+ | M | Use simulator for demo; only use real glasses in finale |
| Whisper tiny.en confuses words | M | Add streaming partial display so users see ASR and can cancel |
| Resemblyzer me/them swaps | H | Calibrate user voice once at session start; if confidence < 0.7 fall back to "always them" |
| Anthropic rate limit / cost | L | Throttle to 1 call / 4s in SMART mode |
| Simulator audio device picker | M | Document `--list-audio-input-devices` flow in README |
| Demo live ASR fails | H | Pre-record transcript fallback file, switch via env flag |
| Evenhub sideload fails | H | Simulator-only demo path is golden; sideload is bonus |
| Judge wears glasses but no R1 | L | Map all gestures to temple touchpad |

---

## 15. Demo storyboard (5 min)

| t | What happens | HUD shows |
|---|---|---|
| 0:00 | Open: tagline, 1-line positioning vs Cluely/Glint/Cue | (slide) |
| 0:20 | Show simulator window + 3 containers empty | empty layout |
| 0:30 | Switch to **Interview** agent | `Interview · 🔔` |
| 0:40 | Co-host plays HR, asks "Why are you leaving?" | `Them: "why leaving?"` + 3 suggestions |
| 0:55 | Pick 🌱 → score updates | `+Hum +Mat` flash |
| 1:10 | HR asks "Salary expectation?" | new 3 suggestions |
| 1:20 | Pick ⚡ → +Conf +Auth | scores in status bar climb |
| 1:40 | Switch to **Date** agent | `Date · 🔔` |
| 1:50 | Co-host plays date, says "I just got back from Japan" | 3 reply options |
| 2:10 | Show DIY: open localhost:5174, type new agent ("pitching to AGI House judges") | (browser visible) |
| 2:30 | Save → switch to that agent on HUD | `AGIHouse Pitch · 🔔` |
| 2:40 | Judge asks a real question | suggestions for that agent |
| 3:00 | Summary screen: 4 conversations, score bars, "Charming Pro" | full session recap |
| 3:30 | Hand glasses to judge for 30s live test | (real device) |
| 4:00 | Vision slide: voice DIY + marketplace + cross-session character growth | (slide) |
| 4:30 | Q&A buffer | |

---

## 16. Hour-by-hour build plan

| Hr | Goal | Done when |
|---|---|---|
| 0–1 | Skeleton: monorepo, `app.json`, plugin scaffolds, simulator boots | sim shows "hello" container |
| 1–2 | Audio: mic → brain → faster-whisper → text echoed in console | partials/finals stream |
| 2–3 | Resemblyzer calibration + me/them tagging | console shows correct labels |
| 3–4 | LLM: Anthropic streaming + 1 preset agent + HUD update | 1 trigger → 3 suggestions render |
| 4–5 | All 5 presets + Layer-1 triggers + score accumulation | demo flow runs cleanly |
| 5–6 | DIY web form + Express + agent reload on glasses | judge can add agent live |
| 6–6.5 | Summary screen + archetype label | end-of-session triggers cleanly |
| 6.5–7 | Demo polish: deck, fallback recording, sideload to real G2 | full demo runs twice without intervention |

---

## 17. Open questions / decisions deferred

- Whisper model size — start with `tiny.en` (40MB), bump to `base.en` (75MB) only if quality bad
- Anthropic model — Claude Haiku 4.5 default, fall back to Sonnet 4.6 if Haiku quality insufficient
- Calibration UX — for hackathon: hardcoded "user reads 1 sentence" at first launch
- Simulator vs real glasses for mid-demo — simulator for the chess-clock middle, real glasses only at end
- Voice DIY (Option C) — explicitly skipped for v1; mentioned as v2 vision

---

## 18. Footnotes (for hackathon submission)

Per AGI House rules, here's what we built today vs. what we brought in:

**Built today (April 26, 2026):**
- Plugin (`plugin/`)
- Brain Python server (`brain/`) — initial scaffold from Cue's `app.py` architecture, but fully rewritten for our use case
- Configurator web form (`configurator/`)
- 5 preset agent prompts + dimension system
- HUD layout + state machine
- Score persistence + summary screen

**Pre-existing (referenced or forked):**
- `@evenrealities/even_hub_sdk` — official SDK
- `@evenrealities/evenhub-simulator` — official simulator
- `@evenrealities/evenhub-cli` — official CLI
- `@evenrealities/pretext` — official font measurement
- `nickustinov/stt-even-g2` — referenced for SDK integration patterns (MIT)
- `abhishekj720/Cue-evenRealitiesG2` — referenced for Python brain architecture (license check)
- `faster-whisper`, `Resemblyzer`, `silero-vad` — open source ML libraries
- `@anthropic-ai/sdk` — for Claude API
