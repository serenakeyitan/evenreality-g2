// Levelpod Configurator
//
// Two roles in one process:
//   1. Static server for the configurator UI on http://localhost:5174
//   2. JSON store for custom agents at http://localhost:8766/agents
//
// The plugin reads from /agents (whitelisted via app.json). On submit,
// the form POSTs here, we persist to ~/.levelpod/agents.json, and the
// plugin polls every 2s for changes.

import express from 'express'
import cors from 'cors'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const STORE_DIR = join(homedir(), '.levelpod')
const STORE_FILE = join(STORE_DIR, 'agents.json')

async function loadAgents() {
  try {
    const raw = await readFile(STORE_FILE, 'utf-8')
    return JSON.parse(raw)
  } catch {
    return { agents: [] }
  }
}

async function saveAgents(state) {
  if (!existsSync(STORE_DIR)) await mkdir(STORE_DIR, { recursive: true })
  await writeFile(STORE_FILE, JSON.stringify(state, null, 2))
}

const app = express()
app.use(cors())
app.use(express.json({ limit: '64kb' }))
app.use(express.static(join(__dirname, 'public')))

app.get('/agents', async (_req, res) => {
  const state = await loadAgents()
  res.json(state)
})

app.post('/agents', async (req, res) => {
  const { name, brief, objective, dimensions } = req.body ?? {}
  if (!name || !brief) {
    return res.status(400).json({ error: 'name + brief required' })
  }
  const state = await loadAgents()
  const id = `diy.${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${Date.now()}`
  const agent = {
    id,
    name,
    brief,
    objective: objective ?? '',
    dimensions: parseDimensions(dimensions ?? ''),
    createdAt: Date.now(),
  }
  state.agents = [agent, ...(state.agents ?? [])].slice(0, 50)
  await saveAgents(state)
  console.log(`[configurator] saved agent: ${id}`)
  res.json({ ok: true, agent })
})

app.delete('/agents/:id', async (req, res) => {
  const state = await loadAgents()
  state.agents = (state.agents ?? []).filter(a => a.id !== req.params.id)
  await saveAgents(state)
  res.json({ ok: true })
})

// LLM relay — uses the Claude Code CLI ("claude -p") instead of the
// Anthropic API directly, so we ride on the user's existing auth (no key
// to manage). Tradeoff: ~1-2s extra latency per call vs. raw API.
//
// The plugin still POSTs Anthropic-shaped payloads; we extract the user
// prompt and system, then shape the CLI's response back into the
// Anthropic Messages response format the plugin expects.
import { spawn } from 'node:child_process'

function runClaudeCli(systemPrompt, userPrompt) {
  return new Promise((resolve, reject) => {
    // -p = print mode (single response, no interactive)
    // --model haiku = fast/cheap
    // --append-system-prompt = inject our scenario system on top of CC defaults
    // Speed flags:
    //   --tools ""                       skip tool init (~1s)
    //   --no-session-persistence         skip disk session writes (~0.5s)
    //   --disable-slash-commands         skip skill loading (~3s)
    //   --model haiku                    fastest first-token
    //   --output-format stream-json      get incremental tokens (for streaming UI later)
    const args = [
      '-p',
      '--model', 'haiku',
      '--tools', '',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--append-system-prompt', systemPrompt,
    ]
    const proc = spawn('claude', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d) => { stdout += d.toString() })
    proc.stderr.on('data', (d) => { stderr += d.toString() })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`claude cli exit ${code}: ${stderr.slice(0, 200)}`))
      }
      resolve(stdout.trim())
    })
    proc.stdin.write(userPrompt)
    proc.stdin.end()
  })
}

// EXA search relay — keeps the EXA API key off the WebView.
app.post('/exa', async (req, res) => {
  const key = process.env.EXA_API_KEY
  if (!key) {
    return res.status(500).json({ error: 'EXA_API_KEY not set on server' })
  }
  const { query, n = 3 } = req.body ?? {}
  if (!query) return res.status(400).json({ error: 'query required' })
  try {
    const r = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
      },
      body: JSON.stringify({
        query,
        numResults: n,
        contents: { text: { maxCharacters: 400 } },
        type: 'auto',
        useAutoprompt: true,
      }),
    })
    if (!r.ok) {
      const t = await r.text().catch(() => '')
      return res.status(r.status).json({ error: t.slice(0, 300) })
    }
    const data = await r.json()
    const results = (data.results ?? []).map((x) => ({
      title: x.title ?? '',
      url: x.url ?? '',
      text: x.text ?? x.snippet ?? '',
    }))
    res.json({ results })
  } catch (e) {
    res.status(502).json({ error: String(e?.message ?? e) })
  }
})

app.post('/llm', async (req, res) => {
  try {
    const { system = '', messages = [] } = req.body ?? {}
    const userMsg = messages
      .filter((m) => m.role === 'user')
      .map((m) => (typeof m.content === 'string' ? m.content : (m.content?.[0]?.text ?? '')))
      .join('\n\n')
    if (!userMsg) {
      return res.status(400).json({ error: 'no user message' })
    }
    const t0 = Date.now()
    const text = await runClaudeCli(system, userMsg)
    const elapsed = Date.now() - t0
    console.log(`[llm] cli call ${elapsed}ms, ${text.length} chars`)
    // Shape into Anthropic Messages response.
    res.json({
      id: `cli-${Date.now()}`,
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
    })
  } catch (e) {
    console.error('[llm] error', e)
    res.status(502).json({ error: String(e?.message ?? e) })
  }
})

function parseDimensions(text) {
  // Lines of "Name: description" → array of {name, desc}
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [name, ...rest] = line.split(':')
      return { name: name.trim(), desc: rest.join(':').trim() }
    })
    .filter(d => d.name)
    .slice(0, 8)
}

const PORT = 8766
app.listen(PORT, () => {
  console.log(`\n  Levelpod Configurator → http://localhost:${PORT}`)
  console.log(`  Agents store          → ${STORE_FILE}\n`)
})
