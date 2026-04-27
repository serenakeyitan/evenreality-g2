// Map top-2 scoring dimensions → archetype label. Pure lookup — no LLM.

const TABLE: Array<[string, string, string]> = [
  ['Confidence', 'Authority', 'The Founder'],
  ['Confidence', 'Humor', 'The Charming Pro'],
  ['Confidence', 'Storytelling', 'The Stage Closer'],
  ['Empathy', 'Vulnerability', 'The Connector'],
  ['Curiosity', 'Storytelling', 'The Anthropologist'],
  ['Boldness', 'Mystery', 'The Heat-Seeker'],
  ['Humility', 'Storytelling', 'The Quiet Builder'],
  ['Anchor', 'Probe', 'The Negotiator'],
  ['Listen', 'Validate', 'The Therapist'],
  ['Disclose', 'Humor', 'The Friend'],
  ['Bridge', 'Acknowledge', 'The Diplomat'],
  ['Probe', 'Curiosity', 'The Detective'],
]

export function archetypeFor(scores: Record<string, number>): string {
  const top = Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 2)
  if (top.length < 2) return top[0]?.[0] ? `The ${top[0][0]}` : 'The Listener'
  const [a, b] = [top[0][0], top[1][0]]
  for (const [x, y, label] of TABLE) {
    if ((x === a && y === b) || (x === b && y === a)) return label
  }
  return `The ${a}/${b}`
}
