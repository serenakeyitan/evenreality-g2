// Conversation state for one session: rolling transcript turns, scores per dim,
// per-agent isolation. Persisted via bridge.setLocalStorage so background
// migration + reloads don't lose state.

import type { Agent } from './agents'

export type Turn = {
  speaker: 'them' | 'me'
  text: string
  ts: number
  // If 'me', record which suggestion the user picked (for transcript fidelity).
  yourChoice?: { say: string; dims: string[] }
}

export type Suggestion = {
  say: string
  dims: string[]
  icon: string
}

// "always" was removed — it triggered too aggressively (every utterance fires
// the LLM, even when there is no question). Power users can still bypass smart
// gating by tapping R1 (manual trigger).
export type Mode = 'silent' | 'smart'

export type SessionState = {
  agentId: string
  turns: Turn[]
  scores: Record<string, number>     // dim → cumulative XP
  picks: number                       // count of chosen suggestions
  mode: Mode
}

const MAX_TURNS = 24                  // sliding window cap
const PROMPT_HISTORY = 8              // how many recent turns to ship to LLM

export function newSession(agent: Agent): SessionState {
  return {
    agentId: agent.id,
    turns: [],
    scores: {},
    picks: 0,
    mode: 'smart',
  }
}

export function pushTurn(state: SessionState, turn: Turn) {
  state.turns.push(turn)
  if (state.turns.length > MAX_TURNS) {
    state.turns = state.turns.slice(-MAX_TURNS)
  }
}

export function recordPick(state: SessionState, choice: Suggestion) {
  state.picks += 1
  const weight = 10 / Math.max(1, choice.dims.length)
  for (const d of choice.dims) {
    state.scores[d] = (state.scores[d] ?? 0) + weight
  }
  pushTurn(state, {
    speaker: 'me',
    text: choice.say,
    ts: Date.now(),
    yourChoice: { say: choice.say, dims: choice.dims },
  })
}

export function recentForPrompt(state: SessionState): string {
  const tail = state.turns.slice(-PROMPT_HISTORY)
  return tail
    .map((t) => {
      if (t.speaker === 'me' && t.yourChoice) {
        return `Me: "${t.text}"  [chose +${t.yourChoice.dims.join(' +')}]`
      }
      if (t.speaker === 'me') return `Me: "${t.text}"`
      return `Them: "${t.text}"`
    })
    .join('\n')
}

export function topScores(state: SessionState, n = 3): Array<[string, number]> {
  return Object.entries(state.scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
}

export function shortScoreLine(state: SessionState): string {
  const top = topScores(state, 3)
  if (!top.length) return ''
  return top.map(([d, v]) => `+${Math.round(v)} ${d.slice(0, 4)}`).join(' ')
}
