// Levelpod plugin — screen-state-driven.

import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { PRESETS, loadAllAgents, type Agent } from './agents'
import {
  newSession,
  pushTurn,
  recordPick,
  type SessionState,
  type Suggestion,
  type Mode,
} from './session'
import { evaluate } from './triggers'
import { suggest, cancelInflight } from './llm'
import { AudioBridge } from './audio'
import { classify } from './input'
import { archetypeFor } from './archetypes'
import {
  createLayout,
  paintListening,
  paintSuggesting,
  paintConfirmed,
  paintMenu,
  paintSummary,
  startThinkingAnim,
} from './hud'
import { type Screen, MENU_ORDER } from './screen'

// ---------- DOM debug ----------
const statusEl = document.getElementById('status')!
const logEl = document.getElementById('log')!
function devlog(msg: string, cls: 'log' | 'ok' | 'err' = 'log') {
  const line = document.createElement('div')
  line.className = cls
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`
  logEl.prepend(line)
  console.log(`[lp] ${msg}`)
}

// ---------- App state ----------
let state: SessionState
let agent: Agent
let allAgents: Agent[] = [...PRESETS]
let suggestions: Suggestion[] = []
let lastFireTs = 0
let pendingFire = false
let bridge: Awaited<ReturnType<typeof waitForEvenAppBridge>>
let audio: AudioBridge

let screen: Screen = 'listening'
let lastThemSaid: string | null = null

// for SUGGESTING screen — what triggered it
let suggestingTrigger = ''

// MENU state
let menuCursor = 0
let menuReturnScreen: Screen = 'listening'

const MODES: Mode[] = ['smart', 'silent']

// Summary auto-trigger threshold
const SUMMARY_AFTER_PICKS = Infinity // disabled; summary comes from menu

async function main() {
  statusEl.textContent = 'waiting for bridge…'
  bridge = await waitForEvenAppBridge()
  devlog('bridge ready', 'ok')

  agent = PRESETS[0]
  state = newSession(agent)

  const code = await createLayout(bridge)
  devlog(`createStartUpPageContainer → ${code}`, code === 0 ? 'ok' : 'err')
  statusEl.textContent = `HUD live (code ${code})`
  if (code !== 0) return

  await renderScreen()

  // ---- Audio pipeline ----
  audio = new AudioBridge(async (msg) => {
    if (msg.speaker !== 'them') return
    devlog(`brain ${msg.type}: "${msg.text}"`)

    if (msg.type === 'partial') {
      lastThemSaid = msg.text
      // Only repaint LISTENING with new "Last:" — don't disrupt other screens.
      if (screen === 'listening') await renderScreen()
      return
    }

    // FINAL
    pushTurn(state, { speaker: 'them', text: msg.text, ts: msg.ts })
    lastThemSaid = msg.text
    if (screen === 'listening') await renderScreen()

    if (screen !== 'listening') return // don't fire while user is reading suggestions/menu

    const reason = evaluate(msg.text, msg.speaker, true, state.mode, lastFireTs, false)
    if (!reason) return
    // If a previous call is still in flight, cancel it — newer is better.
    if (pendingFire) {
      devlog('cancelling previous in-flight LLM call')
      cancelInflight()
    }
    await fireSuggestion(msg.text, reason)
  })
  audio.connect()

  // ---- Open mic ----
  const micOk = await bridge.audioControl(true)
  devlog(`audioControl → ${micOk}`, micOk ? 'ok' : 'err')

  // ---- Subscribe to all events ----
  bridge.onEvenHubEvent((ev) => {
    if (ev.audioEvent?.audioPcm) {
      audio.pushPcm(ev.audioEvent.audioPcm)
      return
    }
    const action = classify(ev)
    if (action) {
      devlog(`gesture: ${action} (screen=${screen})`)
      void onGesture(action)
    }
  })

  bridge.onLaunchSource((src) => devlog(`launch source: ${src}`, 'ok'))

  // ---- Periodically reload custom agents ----
  void refreshAgents()
  setInterval(() => void refreshAgents(), 3000)
}

async function refreshAgents() {
  try {
    allAgents = await loadAllAgents()
  } catch {
    // configurator down; keep what we have
  }
}

// ============================================================
// screen routing
// ============================================================
async function renderScreen() {
  switch (screen) {
    case 'listening':
      await paintListening(bridge, agent, state, lastThemSaid)
      break
    case 'suggesting':
      await paintSuggesting(bridge, agent, suggestingTrigger, suggestions)
      break
    case 'confirmed':
      // CONFIRMED is painted directly when entered, not re-derived here.
      break
    case 'menu':
      await paintMenu(bridge, {
        cursor: menuCursor,
        agentName: agent.name,
        modeLabel: modeLabel(state.mode),
      })
      break
  }
}

function modeLabel(m: Mode): string {
  if (m === 'silent') return 'silent (manual only)'
  return 'smart (auto-trigger)'
}

async function transition(next: Screen) {
  screen = next
  await renderScreen()
}

// ============================================================
// gesture handling — meaning depends on screen
// ============================================================
async function onGesture(action: ReturnType<typeof classify>) {
  // Manual trigger overrides any screen — fire suggestion based on most recent
  // "them" turn the user heard.
  if (action === 'manual_trigger') {
    if (lastThemSaid && !pendingFire) {
      devlog('manual trigger via triple-swipe', 'ok')
      await fireSuggestion(lastThemSaid, { kind: 'manual' })
    }
    return
  }
  // Double-click is the universal MENU toggle.
  if (action === 'cycle_mode') {
    if (screen === 'menu') {
      // close menu, return to where we were
      await transition(menuReturnScreen)
    } else if (screen === 'suggesting') {
      // skip current suggestions
      suggestions = []
      suggestingTrigger = ''
      devlog('skipped suggestions', 'log')
      await transition('listening')
    } else {
      menuReturnScreen = screen
      menuCursor = 0
      await transition('menu')
    }
    return
  }

  // Per-screen handlers
  if (screen === 'menu') {
    await onMenuGesture(action)
    return
  }
  if (screen === 'suggesting') {
    await onSuggestingGesture(action)
    return
  }
  if (screen === 'listening') {
    // No-op for taps on listening — we ignore stray clicks.
    devlog(`ignored gesture on listening: ${action}`)
    return
  }
  // confirmed: ignore (auto-advances)
}

async function onSuggestingGesture(action: ReturnType<typeof classify>) {
  if (action !== 'pick_1' && action !== 'pick_2' && action !== 'pick_3') return
  // While "thinking…", suggestions array is empty — silently swallow taps so
  // user doesn't get a spew of "no suggestion #N" warnings (and so they don't
  // accidentally pick something that arrives mid-tap).
  if (!suggestions.length) {
    devlog('still thinking, gesture ignored')
    return
  }
  const idx = action === 'pick_1' ? 0 : action === 'pick_2' ? 1 : 2
  const pick = suggestions[idx]
  if (!pick) {
    devlog(`no suggestion #${idx + 1}`)
    return
  }
  recordPick(state, pick)
  devlog(`picked #${idx + 1}: "${pick.say}" → +${pick.dims.join(' +')}`, 'ok')

  // CONFIRMED screen for 1.5s, then back to LISTENING
  screen = 'confirmed'
  await paintConfirmed(bridge, agent, state, pick)
  setTimeout(async () => {
    if (screen === 'confirmed') {
      suggestions = []
      suggestingTrigger = ''
      await transition('listening')
    }
  }, 1500)
}

async function onMenuGesture(action: ReturnType<typeof classify>) {
  if (action === 'pick_1') {
    menuCursor = (menuCursor - 1 + MENU_ORDER.length) % MENU_ORDER.length
    await renderScreen()
    return
  }
  if (action === 'pick_3') {
    menuCursor = (menuCursor + 1) % MENU_ORDER.length
    await renderScreen()
    return
  }
  if (action === 'pick_2') {
    // select current item
    const item = MENU_ORDER[menuCursor]
    if (item === 'agent') {
      const idx = allAgents.findIndex((a) => a.id === agent.id)
      const next = allAgents[(idx + 1) % allAgents.length]
      agent = next
      state = newSession(agent)
      devlog(`agent → ${agent.name}`, 'ok')
      await renderScreen()
    } else if (item === 'mode') {
      state.mode = state.mode === 'smart' ? 'silent' : 'smart'
      devlog(`mode → ${state.mode}`)
      await renderScreen()
    } else if (item === 'summary') {
      const arc = archetypeFor(state.scores)
      await paintSummary(bridge, state, arc)
      // We stay in "menu" semantically — double-click to exit summary.
      // (Double-click handler will return us to listening.)
      menuReturnScreen = 'listening'
    } else if (item === 'exit') {
      try {
        await bridge.shutDownPageContainer(0)
      } catch {
        // shutdown may not work in simulator; just go back
        await transition('listening')
      }
    }
  }
}

// ============================================================
// LLM trigger
// ============================================================
async function fireSuggestion(latest: string, reason: { kind: string }) {
  pendingFire = true
  lastFireTs = Date.now()
  const fireTs = lastFireTs
  let stopAnim: (() => void) | null = null
  try {
    suggestingTrigger = latest
    screen = 'suggesting'
    suggestions = [] // ensure we don't show stale suggestions during think
    stopAnim = startThinkingAnim(bridge, agent, latest)
    const ss = await suggest(agent, state, latest, reason as never)

    // Drop result if a newer fire has happened in the meantime.
    if (fireTs !== lastFireTs) {
      devlog(`stale LLM result dropped (newer fire at ${lastFireTs})`)
      return
    }
    if (!ss.length) {
      devlog('LLM returned empty — no help needed')
      await transition('listening')
      return
    }
    suggestions = ss
    await renderScreen()
    devlog(`got ${ss.length} suggestions`, 'ok')
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      devlog('LLM aborted (newer call took over)')
      return
    }
    devlog(`LLM error: ${e?.message ?? e}`, 'err')
    await transition('listening')
  } finally {
    if (stopAnim) stopAnim()
    if (fireTs === lastFireTs) {
      pendingFire = false
    }
  }
}

// ---- Dev helpers ----
;(window as any).lp = {
  state: () => state,
  agent: () => agent,
  screen: () => screen,
  fire: (text: string) => fireSuggestion(text, { kind: 'manual' }),
  switch: async (idx: number) => {
    if (allAgents[idx]) {
      agent = allAgents[idx]
      state = newSession(agent)
      await renderScreen()
      devlog(`switched → ${agent.name}`, 'ok')
    }
  },
  summary: async () => {
    const arc = archetypeFor(state.scores)
    await paintSummary(bridge, state, arc)
  },
  agents: () => allAgents,
  mode: () => state.mode,
}

main().catch((e) => {
  statusEl.textContent = 'fatal'
  devlog(`fatal: ${e?.message ?? e}`, 'err')
})
