"""
Levelpod brain.

WebSocket server on ws://localhost:8765.
Receives raw PCM (16kHz S16LE mono, 100ms chunks = 3200 bytes) from the
plugin and emits transcripts.

v1 simplification: no speaker diarization. Every utterance is labeled "them"
(the user's "me" turns are recorded directly by the plugin when they pick a
suggestion).

Transcript pipeline:
  PCM bytes -> rolling buffer (1s window) -> silero VAD -> faster-whisper

Output JSON frames:
  {"type": "partial", "speaker": "them", "text": "...", "ts": 1234567890}
  {"type": "final",   "speaker": "them", "text": "...", "ts": 1234567890}
  {"type": "ready"}                          # at startup
  {"type": "error",  "message": "..."}
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from collections import deque

import numpy as np
import websockets
from faster_whisper import WhisperModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("brain")

PORT = int(os.environ.get("BRAIN_PORT", "8765"))
MODEL_NAME = os.environ.get("WHISPER_MODEL", "base.en")
SAMPLE_RATE = 16000
CHUNK_BYTES = 3200          # 100ms at 16kHz S16LE mono
SILENCE_GAP_MS = 600        # silence required to commit a "final"
MIN_SPEECH_MS = 600         # skip blips shorter than this (less hallucination)
MAX_BUFFER_S = 12           # cap rolling buffer
MAX_SPEECH_S = 6            # force a final if speech runs longer than this
RMS_VAD_THRESHOLD = 1500    # int16 RMS gate; below this = silence.
                            # Higher = require louder speech to wake up (avoids
                            # Whisper hallucinating on hum/keyboard/HVAC).


def pcm_to_float(pcm: bytes) -> np.ndarray:
    if len(pcm) % 2:
        pcm = pcm[:-1]
    a = np.frombuffer(pcm, dtype=np.int16)
    return (a.astype(np.float32) / 32768.0)


def rms(samples: np.ndarray) -> float:
    if len(samples) == 0:
        return 0.0
    return float(np.sqrt(np.mean((samples * 32768.0) ** 2)))


class Session:
    def __init__(self, model: WhisperModel, ws):
        self.model = model
        self.ws = ws
        self.buf: deque[np.ndarray] = deque()  # float32 chunks
        self.buf_samples = 0
        self.last_speech_ms = 0
        self.last_partial_ms = 0
        self.in_speech = False
        self.speech_started_ms: float | None = None

    def _now_ms(self) -> float:
        return time.time() * 1000

    async def feed(self, pcm: bytes):
        samples = pcm_to_float(pcm)
        loud = rms(samples) > RMS_VAD_THRESHOLD
        now = self._now_ms()

        self.buf.append(samples)
        self.buf_samples += len(samples)

        # Cap buffer to 12s — drop oldest.
        while self.buf_samples > SAMPLE_RATE * MAX_BUFFER_S:
            old = self.buf.popleft()
            self.buf_samples -= len(old)

        if loud:
            if not self.in_speech:
                self.in_speech = True
                self.speech_started_ms = now
            self.last_speech_ms = now

            # Force a final if speech has been continuous for too long.
            # Whisper sometimes hallucinates a non-stop monologue from noise;
            # this breaks the loop and lets the LLM run on what we have.
            if (
                self.speech_started_ms is not None
                and (now - self.speech_started_ms) > MAX_SPEECH_S * 1000
            ):
                await self._transcribe(final=True)
                self.in_speech = False
                self.speech_started_ms = None
                self.buf.clear()
                self.buf_samples = 0
                return

            # Emit a partial every ~600ms while speaking.
            if now - self.last_partial_ms > 600:
                self.last_partial_ms = now
                await self._transcribe(final=False)
        else:
            if self.in_speech and (now - self.last_speech_ms) > SILENCE_GAP_MS:
                # Speaker just paused → commit final.
                if self.speech_started_ms is None or (now - self.speech_started_ms) >= MIN_SPEECH_MS:
                    await self._transcribe(final=True)
                # Reset for next utterance.
                self.in_speech = False
                self.speech_started_ms = None
                self.buf.clear()
                self.buf_samples = 0
            elif not self.in_speech:
                # Stay silent — drop old samples from buffer to avoid stale audio.
                # Keep just last 200ms in case speech starts mid-chunk.
                while self.buf_samples > SAMPLE_RATE * 0.2:
                    old = self.buf.popleft()
                    self.buf_samples -= len(old)

    async def _transcribe(self, final: bool):
        if self.buf_samples < SAMPLE_RATE * 0.4:
            return
        audio = np.concatenate(list(self.buf))
        # Whisper is sync; run in thread to avoid blocking the WS.
        loop = asyncio.get_event_loop()
        text = await loop.run_in_executor(None, self._whisper_call, audio)
        if not text:
            return
        msg = {
            "type": "final" if final else "partial",
            "speaker": "them",
            "text": text,
            "ts": int(time.time() * 1000),
        }
        try:
            await self.ws.send(json.dumps(msg))
        except websockets.ConnectionClosed:
            pass
        log.info("%s: %s", msg["type"], text)

    def _whisper_call(self, audio: np.ndarray) -> str:
        segments, _info = self.model.transcribe(
            audio,
            language="en",
            beam_size=1,
            vad_filter=False,
            condition_on_previous_text=False,
            no_speech_threshold=0.7,        # stricter — drop most "no speech" blips
            log_prob_threshold=-1.0,        # drop low-confidence segments
        )
        out = " ".join(seg.text.strip() for seg in segments).strip()
        # Reject obvious hallucinations: short conversational filler that
        # consistently fires the LLM but never deserves a suggestion.
        FILLER = {
            "", "you", "okay", "ok", "thank you", "thanks", "uh", "um",
            "awesome", "right", "yeah", "yes", "no", "oh", "or", "and", "but",
            "go by", "go", "what", "huh", "hmm", "mm", "mhm",
        }
        normalized = out.lower().rstrip(".!?, ").strip()
        if normalized in FILLER:
            return ""
        # Also reject very short utterances unless they contain a question word.
        if len(normalized) < 8 and not any(
            q in normalized for q in ("?", "why", "how", "what", "when", "where", "who", "which")
        ):
            return ""
        return out


async def handler(ws):
    log.info("client connected: %s", ws.remote_address)
    sess = Session(MODEL, ws)
    try:
        await ws.send(json.dumps({"type": "ready", "model": MODEL_NAME}))
        async for msg in ws:
            if isinstance(msg, bytes):
                await sess.feed(msg)
            else:
                try:
                    parsed = json.loads(msg)
                except Exception:
                    log.warning("bad text frame: %r", msg[:80])
                    continue
                action = parsed.get("action")
                log.info("control: %s", parsed)
                if action == "session_reset":
                    sess.buf.clear()
                    sess.buf_samples = 0
                    sess.in_speech = False
    except websockets.ConnectionClosed:
        pass
    log.info("client disconnected")


async def main():
    log.info("loading whisper model: %s", MODEL_NAME)
    global MODEL
    MODEL = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8")
    log.info("model loaded — listening on ws://localhost:%d", PORT)
    async with websockets.serve(handler, "localhost", PORT, max_size=2 ** 20):
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
