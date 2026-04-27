// LLM call — Anthropic Claude Haiku 4.5 streaming.
//
// Returns 3 suggestions, each tagged with personality dimensions.
// Schema: [{ say, dims, icon }, ...]
//
// We use a relay (a tiny Express endpoint on localhost:8766/llm) to keep the
// API key off the WebView. The configurator process owns the key (env var)
// and proxies to api.anthropic.com.

import type { Agent } from './agents'
import type { Suggestion, SessionState } from './session'
import type { TriggerReason } from './triggers'
import { recentForPrompt } from './session'
import { search, digest, shouldSearch } from './exa'

const RELAY_URL = 'http://localhost:8766/llm'

// Cancel any in-flight LLM call when a new one starts. The old AbortController
// is signalled, the relay's CLI subprocess will be wasted but the plugin is
// freed immediately for the new request.
let inflightController: AbortController | null = null

export function cancelInflight() {
  if (inflightController) {
    inflightController.abort()
    inflightController = null
  }
}

export async function suggest(
  agent: Agent,
  state: SessionState,
  latestTurn: string,
  reason: TriggerReason,
): Promise<Suggestion[]> {
  const dims = agent.dimensions.map((d) => `- ${d.name}: ${d.desc}`).join('\n')
  const triggerCtx =
    reason?.kind === 'manual'
      ? 'User pressed help button. They feel stuck. Suggest 3 ways to move forward.'
      : 'Auto trigger after the other person finished a thought.'

  // Optional grounding via EXA search — agent must opt in AND the line must
  // look factual (numbers / proper nouns / etc).
  let grounding = ''
  if (agent.useSearch && shouldSearch(latestTurn)) {
    const results = await search(latestTurn, 3)
    if (results.length) {
      grounding = `\n\nWEB SEARCH RESULTS (use only if relevant; ignore otherwise):\n${digest(results)}\n`
    }
  }

  const prompt = `SCENARIO: ${agent.name}
SCENARIO BRIEF: ${agent.brief}
USER OBJECTIVE: ${agent.objective}

PERSONALITY DIMENSIONS available:
${dims}

CONVERSATION SO FAR (oldest first):
${recentForPrompt(state) || '(empty)'}
${grounding}
The other person JUST said:
"${latestTurn}"

CONTEXT: ${triggerCtx}

YOUR TASK
The user wears a copilot on their face — they invoked it because they want help.
Default: GIVE 3 SUGGESTIONS. Be generous; even a casual line ("nice weather")
deserves 3 socially-appropriate replies that score the dimensions.

ONLY return [] in two narrow cases:
- The transcript is obvious noise / single-word filler ("uh", "um", "and", "okay")
- The transcript is clearly NOT directed at the user (e.g. one-sided phone call
  audio that doesn't form a coherent address)

When in doubt, generate 3 suggestions. Empty array is the rare exception.

When you do generate suggestions, each MUST:
- Be max 10 words (≤50 chars including punctuation)
- Score 1–2 personality dimensions from the list above
- Be different in approach (not paraphrases of one idea)
- Sound human, not LLM-y. No "as an AI". No "I would suggest"

OUTPUT JSON ARRAY ONLY. No preamble. No code fences.
Empty case: []
Help case:
[
  {"say": "...", "dims": ["X", "Y"], "icon": ">"},
  {"say": "...", "dims": ["Z"],     "icon": ">"},
  {"say": "...", "dims": ["W"],     "icon": ">"}
]

Use icon ">" for all suggestions.`

  cancelInflight()
  inflightController = new AbortController()
  const res = await fetch(RELAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-4-5',
      max_tokens: 400,
      system:
        'You are a real-time conversation copilot displayed on smart glasses. Output only valid JSON.',
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: inflightController.signal,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>')
    throw new Error(`LLM relay ${res.status}: ${text.slice(0, 200)}`)
  }

  const data = await res.json()
  const raw: string = data.content?.[0]?.text ?? data.text ?? ''
  return parseSuggestions(raw)
}

export function parseSuggestions(raw: string): Suggestion[] {
  // Strip code fences if model added them anyway.
  const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```$/i, '')
  // Find the first [ ... ] block.
  const start = cleaned.indexOf('[')
  const end = cleaned.lastIndexOf(']')
  if (start < 0 || end < 0) {
    throw new Error(`no JSON array in LLM output: ${raw.slice(0, 200)}`)
  }
  const json = cleaned.slice(start, end + 1)
  const arr = JSON.parse(json) as Suggestion[]
  return arr
    .filter((s) => s && typeof s.say === 'string' && Array.isArray(s.dims))
    .slice(0, 3)
    .map((s) => ({
      say: s.say.trim(),
      dims: s.dims.map(String).slice(0, 2),
      icon: '>',
    }))
}
