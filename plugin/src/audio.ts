// Audio pipeline. Receives PCM Uint8Arrays from the SDK's audioEvent and
// forwards them as binary frames to the brain (Python WS server).
//
// Brain replies with JSON:
//   { type: 'partial' | 'final', speaker: 'them'|'me', text: string, ts: number }

const BRAIN_WS = 'ws://localhost:8765'

export type TranscriptHandler = (msg: {
  type: 'partial' | 'final'
  speaker: 'them' | 'me'
  text: string
  ts: number
}) => void

export class AudioBridge {
  private ws?: WebSocket
  private queue: Uint8Array[] = []
  private connected = false
  private onMsg: TranscriptHandler

  constructor(onMsg: TranscriptHandler) {
    this.onMsg = onMsg
  }

  connect() {
    this.ws = new WebSocket(BRAIN_WS)
    this.ws.binaryType = 'arraybuffer'
    this.ws.onopen = () => {
      this.connected = true
      console.log('[audio] brain connected')
      while (this.queue.length) {
        this.ws!.send(this.queue.shift()!)
      }
    }
    this.ws.onclose = () => {
      this.connected = false
      console.warn('[audio] brain disconnected, retrying in 2s')
      setTimeout(() => this.connect(), 2000)
    }
    this.ws.onerror = (e) => {
      console.warn('[audio] brain ws error', e)
    }
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string)
        if (msg.type === 'partial' || msg.type === 'final') {
          this.onMsg(msg)
        } else {
          console.log('[audio] brain control:', msg)
        }
      } catch (e) {
        console.warn('[audio] bad brain message', ev.data)
      }
    }
  }

  pushPcm(pcm: Uint8Array) {
    if (!this.connected || !this.ws) {
      // Queue up to 1 second of audio (10 chunks); drop the rest.
      if (this.queue.length < 10) this.queue.push(pcm)
      return
    }
    this.ws.send(pcm)
  }

  sendControl(action: string, payload: Record<string, unknown> = {}) {
    if (!this.connected || !this.ws) return
    this.ws.send(JSON.stringify({ type: 'control', action, ...payload }))
  }
}
