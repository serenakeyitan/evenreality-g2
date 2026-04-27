// Layer-1 trigger logic. Decides when to fire the LLM call without spending
// a token. Runs on each finalized transcript line.

import type { Mode } from './session'

const QUESTION_RE = /^(why|how|what|when|where|who|can you|do you|did you|tell me|could you|would you|are you|is it|do we|should we|will you)\b/i

export type TriggerReason =
  | { kind: 'question' }
  | { kind: 'final' }
  | { kind: 'manual' }
  | null

export function evaluate(
  text: string,
  speaker: 'them' | 'me',
  isFinal: boolean,
  mode: Mode,
  lastFireTs: number,
  manual: boolean,
): TriggerReason {
  if (manual) return { kind: 'manual' }
  if (mode === 'silent') return null
  if (speaker !== 'them') return null

  // Throttle: never fire more than once per 3.5s in auto modes.
  if (Date.now() - lastFireTs < 3500) return null

  // SMART — fire on every final, but the LLM is allowed to return [] for
  // non-actionable utterances. ASR doesn't reliably add "?" at end of spoken
  // questions, so regex was missing too many cases. We trade a few wasted
  // LLM calls for never-missing a real question.
  return { kind: 'final' }
}
