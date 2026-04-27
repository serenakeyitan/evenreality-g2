// HUD layout + render helpers — screen-state-driven.
//
// Layout philosophy:
//   - 3 logical zones: HEADER (top, ~30px) / BODY (middle) / LEGEND (bottom, ~28px)
//   - LEGEND is only painted when actions are needed (SUGGESTING, MENU).
//   - LISTENING and CONFIRMED are calm; no legend.
//   - Avoid Unicode glyphs that the firmware font lacks (▸ ↑ ↓ ⊙ ✓).
//     Use plain ASCII: "1." "2." ">" "*" "-" etc.
//
// Three text containers (declared at startup, never recreated):
//   #1 HEADER    — agent + scores OR menu title
//   #2 BODY      — main content (multi-line)
//   #3 LEGEND    — gesture hint row (kept empty when not needed)
//
// All updates are textContainerUpgrade — no flicker, no rebuild.

import {
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import type { Agent } from './agents'
import type { Suggestion, Mode, SessionState } from './session'

const tcp = (data: Partial<TextContainerProperty>) =>
  new TextContainerProperty(data)
const tcu = (data: Partial<TextContainerUpgrade>) => new TextContainerUpgrade(data)

export const HEADER_ID = 1
export const BODY_ID = 2
export const LEGEND_ID = 3

const HEADER_NAME = 'header'
const BODY_NAME = 'body'
const LEGEND_NAME = 'legend'

// ---- vertical layout ----
const HEADER_H = 30
const LEGEND_H = 28
const BODY_Y = HEADER_H
const BODY_H = 288 - HEADER_H - LEGEND_H

// ============================================================
// boot
// ============================================================
export async function createLayout(bridge: EvenAppBridge): Promise<number> {
  return bridge.createStartUpPageContainer(
    new CreateStartUpPageContainer({
      containerTotalNum: 3,
      textObject: [
        tcp({
          containerID: HEADER_ID,
          containerName: HEADER_NAME,
          xPosition: 0,
          yPosition: 0,
          width: 576,
          height: HEADER_H,
          paddingLength: 4,
          borderWidth: 0,
          isEventCapture: 0,
          content: 'LEVELPOD',
        }),
        tcp({
          containerID: BODY_ID,
          containerName: BODY_NAME,
          xPosition: 0,
          yPosition: BODY_Y,
          width: 576,
          height: BODY_H,
          paddingLength: 8,
          borderWidth: 0,
          isEventCapture: 1, // gestures land here
          content: 'Booting...',
        }),
        tcp({
          containerID: LEGEND_ID,
          containerName: LEGEND_NAME,
          xPosition: 0,
          yPosition: 288 - LEGEND_H,
          width: 576,
          height: LEGEND_H,
          paddingLength: 4,
          borderWidth: 0,
          isEventCapture: 0,
          content: '',
        }),
      ],
    }),
  )
}

// ============================================================
// generic helpers
// ============================================================
async function setHeader(bridge: EvenAppBridge, content: string) {
  await bridge.textContainerUpgrade(
    tcu({
      containerID: HEADER_ID,
      containerName: HEADER_NAME,
      contentOffset: 0,
      contentLength: 0,
      content,
    }),
  )
}

async function setBody(bridge: EvenAppBridge, content: string) {
  await bridge.textContainerUpgrade(
    tcu({
      containerID: BODY_ID,
      containerName: BODY_NAME,
      contentOffset: 0,
      contentLength: 0,
      content,
    }),
  )
}

async function setLegend(bridge: EvenAppBridge, content: string) {
  await bridge.textContainerUpgrade(
    tcu({
      containerID: LEGEND_ID,
      containerName: LEGEND_NAME,
      contentOffset: 0,
      contentLength: 0,
      content,
    }),
  )
}

// ============================================================
// header builders
// ============================================================
function compactScores(agent: Agent, state: SessionState): string {
  const top = Object.entries(state.scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
  if (!top.length) return ''
  return top
    .map(([dim, val]) => {
      const code =
        agent.iconMap?.[dim] ?? dim.slice(0, 3).toUpperCase()
      return `${code}${Math.round(val)}`
    })
    .join(' ')
}

function agentHeader(agent: Agent, state: SessionState): string {
  const scores = compactScores(agent, state)
  const name = agent.name.toUpperCase()
  return scores ? `${name}   ${scores}` : name
}

// truncate to keep a single line legible at HUD width
function clip(s: string, max = 70): string {
  return s.length > max ? s.slice(0, max - 1) + '...' : s
}

// ============================================================
// SCREEN 1 — LISTENING
// ============================================================
export async function paintListening(
  bridge: EvenAppBridge,
  agent: Agent,
  state: SessionState,
  lastThemSaid: string | null,
) {
  await setHeader(bridge, agentHeader(agent, state))
  const lines = [
    'Listening...',
    '',
    lastThemSaid ? `Last: "${clip(lastThemSaid, 60)}"` : '',
  ].filter((s) => s !== null)
  await setBody(bridge, lines.join('\n'))
  await setLegend(bridge, '') // calm: no legend on idle screen
}

// ============================================================
// SCREEN 2 — SUGGESTING
// ============================================================
export async function paintSuggesting(
  bridge: EvenAppBridge,
  agent: Agent,
  trigger: string,
  suggestions: Suggestion[],
) {
  await setHeader(bridge, `${agent.name.toUpperCase()}   "${clip(trigger, 36)}"`)
  const lines = suggestions.map((s, i) => {
    const dimCodes = s.dims
      .map((d) => agent.iconMap?.[d] ?? d.slice(0, 3).toUpperCase())
      .join('+')
    return `${i + 1}. ${clip(s.say, 50)}   [${dimCodes}]`
  })
  await setBody(bridge, lines.join('\n\n'))
  await setLegend(bridge, '1.up  2.tap  3.dn   2x.skip')
}

// ============================================================
// SCREEN 3 — CONFIRMED  (auto-returns to listening after delay)
// ============================================================
export async function paintConfirmed(
  bridge: EvenAppBridge,
  agent: Agent,
  state: SessionState,
  pick: Suggestion,
) {
  await setHeader(bridge, agentHeader(agent, state))
  const dimList = pick.dims.map((d) => `+5 ${d}`).join('   ')
  const body =
    `OK "${clip(pick.say, 60)}"\n\n` +
    `${dimList}\n\n` +
    `Returning to listen...`
  await setBody(bridge, body)
  await setLegend(bridge, '')
}

// ============================================================
// SCREEN 4 — MENU
// ============================================================
export type MenuView = {
  cursor: number
  agentName: string
  modeLabel: string
}

export async function paintMenu(bridge: EvenAppBridge, view: MenuView) {
  await setHeader(bridge, 'MENU')
  const items = [
    { key: 'agent', label: 'Agent', value: view.agentName },
    { key: 'mode', label: 'Mode', value: view.modeLabel },
    { key: 'summary', label: 'Summary', value: 'show recap' },
    { key: 'exit', label: 'Exit', value: 'end session' },
  ]
  // Firmware font is proportional — padEnd-based column alignment looks ragged.
  // Use an explicit separator instead.
  const lines = items.map((it, i) => {
    const cursor = i === view.cursor ? '> ' : '  '
    return `${cursor}${it.label}  -  ${it.value}`
  })
  await setBody(bridge, lines.join('\n'))
  await setLegend(bridge, 'up/dn move  tap select  2x close')
}

// ============================================================
// SUMMARY (rebuild — single big text box)
// ============================================================
export async function paintSummary(
  bridge: EvenAppBridge,
  state: SessionState,
  archetype: string,
) {
  const top = Object.entries(state.scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
  const bars = top
    .map(([dim, val]) => {
      const filled = Math.min(10, Math.round(val / 5))
      const bar = '#'.repeat(filled) + '-'.repeat(10 - filled)
      return `${bar} +${Math.round(val)} ${dim}`
    })
    .join('\n')
  const content =
    `Session Recap\n` +
    `-------------\n` +
    `${state.turns.length} exchanges\n` +
    `${state.picks} chosen suggestions\n\n` +
    `${bars}\n\n` +
    `Style: "${archetype}"\n\n` +
    `(2x to exit)`
  await bridge.rebuildPageContainer(
    new RebuildPageContainer({
      containerTotalNum: 1,
      textObject: [
        tcp({
          containerID: BODY_ID,
          containerName: BODY_NAME,
          xPosition: 0,
          yPosition: 0,
          width: 576,
          height: 288,
          paddingLength: 12,
          borderWidth: 0,
          isEventCapture: 1,
          content,
        }),
      ],
    }),
  )
}

// transient "thinking..." while LLM runs
export async function paintThinking(
  bridge: EvenAppBridge,
  agent: Agent,
  state: SessionState,
  trigger: string,
) {
  await setHeader(bridge, `${agent.name.toUpperCase()}   "${clip(trigger, 36)}"`)
  await setBody(bridge, '\n  thinking . . .\n\n  (will appear in 5-10s)')
  await setLegend(bridge, '2x.cancel')
}

// Paint an animated thinking dot sequence so the user sees the system is alive
// during the LLM call. Returns a stop function.
export function startThinkingAnim(
  bridge: EvenAppBridge,
  agent: Agent,
  trigger: string,
): () => void {
  const frames = [
    '\n  thinking .\n\n  (5-10s)',
    '\n  thinking . .\n\n  (5-10s)',
    '\n  thinking . . .\n\n  (5-10s)',
    '\n  thinking . . . .\n\n  (5-10s)',
  ]
  let i = 0
  const tick = () => {
    void setHeader(
      bridge,
      `${agent.name.toUpperCase()}   "${clip(trigger, 36)}"`,
    )
    void setBody(bridge, frames[i % frames.length])
    void setLegend(bridge, '2x.cancel')
    i++
  }
  tick() // immediate first frame
  const id = window.setInterval(tick, 500)
  return () => window.clearInterval(id)
}
