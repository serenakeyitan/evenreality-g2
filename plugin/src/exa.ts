// Lightweight EXA web search wrapper.
//
// Goes through the configurator/relay so the API key stays off the WebView.
// Returns a small markdown digest of the top results, suitable for splicing
// into an LLM prompt as factual grounding.
//
// Used by agents flagged `useSearch: true` (Negotiation, Translate, custom
// DIY agents) to ground suggestions in real-world facts (live numbers,
// company info, definitions).

const RELAY_URL = 'http://localhost:8766/exa'

export type ExaResult = {
  title: string
  url: string
  text: string
}

export async function search(query: string, n = 3): Promise<ExaResult[]> {
  try {
    const res = await fetch(RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, n }),
    })
    if (!res.ok) return []
    const data = await res.json()
    return (data.results ?? []) as ExaResult[]
  } catch {
    return []
  }
}

export function digest(results: ExaResult[]): string {
  if (!results.length) return ''
  return results
    .map((r, i) => {
      const snippet = r.text.replace(/\s+/g, ' ').slice(0, 200)
      return `(${i + 1}) ${r.title}\n    ${snippet}`
    })
    .join('\n\n')
}

// Heuristic — should we search for this turn? Yes if it contains a number,
// proper noun, year, percent, or quoted span. Cheap pre-filter to avoid
// burning EXA quota on small talk.
const SEARCH_WORTHY = /\b(\d{4}|\d+%|\$\d|[A-Z][a-z]+\s+[A-Z][a-z]+|"[^"]+"|million|billion|series [a-z])/i

export function shouldSearch(text: string): boolean {
  if (text.length < 8) return false
  return SEARCH_WORTHY.test(text)
}
