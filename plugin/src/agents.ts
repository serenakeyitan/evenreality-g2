// Levelpod — agent definitions.
// 5 hard-coded presets + DIY agents loaded from the configurator's
// http://localhost:8766/agents endpoint.

export type Dimension = { name: string; desc: string }

export type Agent = {
  id: string
  name: string
  brief: string
  objective: string
  dimensions: Dimension[]
  // Optional — short ASCII tag (max 4 chars) used in the HUD score line.
  // The HUD font lacks most emoji codepoints, so we use compact text codes
  // (e.g. "CNF", "AUTH", "HUM") instead.
  iconMap?: Record<string, string>
  // If true, fetch EXA web search snippets for the trigger line and inject
  // them into the prompt as grounding facts. Use for scenarios where claims
  // can be checked: Negotiation, Translate (jargon), most DIY agents.
  useSearch?: boolean
}

export const PRESETS: Agent[] = [
  {
    id: 'preset.interview',
    name: 'Interview',
    brief: 'Job interview. User wants the offer. Sound competent, not arrogant.',
    objective: 'Land the role with strong-but-flexible terms.',
    dimensions: [
      { name: 'Confidence', desc: 'project competence and conviction' },
      { name: 'Authority', desc: 'lead with credibility, results, ownership' },
      { name: 'Humility', desc: 'acknowledge gaps, show coachability' },
      { name: 'Curiosity', desc: 'ask thoughtful questions about the role/team' },
      { name: 'Storytelling', desc: 'use specific examples and metrics' },
    ],
    iconMap: {
      Confidence: 'CNF',
      Authority: 'AUT',
      Humility: 'HUM',
      Curiosity: 'CUR',
      Storytelling: 'STY',
    },
  },
  {
    id: 'preset.date',
    name: 'Date',
    brief: 'First date. Build chemistry, not interview vibes.',
    objective: 'Make them want a second date.',
    dimensions: [
      { name: 'Vulnerability', desc: 'share something real and personal' },
      { name: 'Humor', desc: 'light playful or genuine wit' },
      { name: 'Mystery', desc: 'leave them wanting more' },
      { name: 'Empathy', desc: 'validate before pivoting' },
      { name: 'Boldness', desc: 'take a small social risk' },
    ],
    iconMap: {
      Vulnerability: 'VUL',
      Humor: 'HMR',
      Mystery: 'MYS',
      Empathy: 'EMP',
      Boldness: 'BLD',
    },
  },
  {
    id: 'preset.negotiation',
    name: 'Negotiation',
    brief: 'Price/terms negotiation. Never accept first offer.',
    objective: 'Better outcome than walking in.',
    dimensions: [
      { name: 'Anchor', desc: 'first credible number when strategic' },
      { name: 'Concede', desc: 'small give-back to build rapport' },
      { name: 'Probe', desc: 'ask what is behind their position' },
      { name: 'WalkAway', desc: 'signal alternative without bluffing' },
      { name: 'Rapport', desc: 'humanize the deal' },
    ],
    iconMap: {
      Anchor: 'ANC',
      Concede: 'CON',
      Probe: 'PRB',
      WalkAway: 'WLK',
      Rapport: 'RAP',
    },
    useSearch: true,
  },
  {
    id: 'preset.translate',
    name: 'Translate',
    brief: 'User is non-native in English; other person speaks fluent English.',
    objective: 'Stay in conversation without breaking flow.',
    dimensions: [
      { name: 'Clarify', desc: 'confirm meaning before responding' },
      { name: 'Acknowledge', desc: 'signal you are following' },
      { name: 'Bridge', desc: 'use simple English back' },
      { name: 'Probe', desc: 'ask gracefully when unclear' },
      { name: 'Affirm', desc: 'positive social signal' },
    ],
    iconMap: {
      Clarify: 'CLR',
      Acknowledge: 'ACK',
      Bridge: 'BRG',
      Probe: 'PRB',
      Affirm: 'AFM',
    },
    useSearch: true,
  },
  {
    id: 'preset.social',
    name: 'Social',
    brief: 'Networking, party, small talk. User feels stuck.',
    objective: 'Move the conversation forward.',
    dimensions: [
      { name: 'Listen', desc: 'reflect what they said' },
      { name: 'Disclose', desc: 'parallel from your life' },
      { name: 'Question', desc: 'open follow-up' },
      { name: 'Validate', desc: 'emotional acknowledgement' },
      { name: 'Redirect', desc: 'change topic gracefully' },
    ],
    iconMap: {
      Listen: 'LSN',
      Disclose: 'DSC',
      Question: 'ASK',
      Validate: 'VAL',
      Redirect: 'RDR',
    },
  },
]

const CONFIGURATOR_URL = 'http://localhost:8766/agents'

export async function loadCustomAgents(): Promise<Agent[]> {
  try {
    const res = await fetch(CONFIGURATOR_URL)
    if (!res.ok) return []
    const data = await res.json()
    return (data.agents ?? []) as Agent[]
  } catch {
    return []
  }
}

export async function loadAllAgents(): Promise<Agent[]> {
  const custom = await loadCustomAgents()
  return [...PRESETS, ...custom]
}
