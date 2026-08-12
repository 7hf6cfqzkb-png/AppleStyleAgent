import { useCallback, useEffect, useRef, useState } from 'react'

const WS_URL = import.meta.env.VITE_STT_WS_URL || 'ws://localhost:8000/ws/stt'

/**
 * Float32 PCM samples → Int16 PCM (little-endian), the format Vosk's
 * KaldiRecognizer.AcceptWaveform expects at the configured sample rate.
 */
function float32ToInt16(f32: Float32Array): Int16Array {
  const i16 = new Int16Array(f32.length)
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]))
    i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  return i16
}

interface SttState {
  recording: boolean
  partialText: string
  error: string | null
  start: () => Promise<void>
  stop: () => void
  /** Reset the accumulated-final buffer without stopping the mic.
   *  Call after sending the recognized text so the next utterance starts
   *  fresh instead of appending to what was already sent. */
  resetBuffer: () => void
}

/**
 * Click-to-record speech recognition backed by the Vosk `/ws/stt` endpoint.
 *
 * Lifecycle: click start → getUserMedia + AudioContext(16kHz) +
 * ScriptProcessor → sends Int16 PCM chunks as binary WS messages → server
 * returns partial/final JSON → click stop → mic stops, WS closes. The
 * latest partial/final text is exposed via `partialText` so the caller can
 * live-paint it into an input box.
 */
export function useStt(): SttState {
  const [recording, setRecording] = useState(false)
  const [partialText, setPartialText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const procRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  // Accumulated *completed* utterances (each Vosk "final" is just the
  // current sentence — not a running transcript). Partial text from the
  // in-progress sentence is appended to this buffer for display, and
  // committed to the buffer when its final arrives.
  const finalizedRef = useRef('')

  const commitFinal = useCallback((text: string) => {
    const clean = text.trim()
    if (!clean) return
    finalizedRef.current = finalizedRef.current
      ? `${finalizedRef.current} ${clean}`
      : clean
    setPartialText(finalizedRef.current)
  }, [])

  const showPartial = useCallback((text: string) => {
    const clean = text.trim()
    const base = finalizedRef.current
    setPartialText(base ? `${base} ${clean}` : clean)
  }, [])

  const stop = useCallback(() => {
    // Tear down audio pipeline. Order matters: disconnect nodes first,
    // then stop tracks, then close context, then close WS (server sends
    // its trailing final in its finally block).
    try {
      procRef.current?.disconnect()
      sourceRef.current?.disconnect()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      if (ctxRef.current && ctxRef.current.state !== 'closed') {
        ctxRef.current.close().catch(() => {})
      }
    } catch {
      // ignore — best-effort cleanup
    }
    try {
      if (wsRef.current && wsRef.current.readyState <= 1) {
        wsRef.current.close()
      }
    } catch {
      // ignore
    }
    procRef.current = null
    sourceRef.current = null
    streamRef.current = null
    ctxRef.current = null
    wsRef.current = null
    setRecording(false)
  }, [])

  const start = useCallback(async () => {
    setError(null)
    setPartialText('')
    finalizedRef.current = ''  // reset accumulated utterances on new recording
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      streamRef.current = stream

      const ctx = new AudioContext({ sampleRate: 16000 })
      ctxRef.current = ctx
      const source = ctx.createMediaStreamSource(stream)
      sourceRef.current = source

      // ScriptProcessor is deprecated but the most broadly supported way
      // to grab raw PCM in webview2. AudioWorklet would need a separate
      // worklet file bundled, which complicates the PyInstaller/Tauri
      // asset pipeline for marginal gain here.
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      procRef.current = proc

      const ws = new WebSocket(WS_URL)
      ws.binaryType = 'arraybuffer'
      wsRef.current = ws

      ws.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data) as { type: string; text?: string; message?: string }
          if (d.type === 'partial' && d.text !== undefined) {
            // Current sentence in progress — show on top of accumulated
            // completed utterances. Does NOT commit to the buffer.
            showPartial(d.text)
          } else if (d.type === 'final' && d.text !== undefined) {
            // Sentence boundary — commit to the buffer so the next
            // partial doesn't overwrite it.
            commitFinal(d.text)
          } else if (d.type === 'error' && d.message) {
            setError(d.message)
          }
        } catch {
          // ignore malformed messages
        }
      }
      ws.onerror = () => {
        setError('语音识别连接失败')
      }

      proc.onaudioprocess = (e) => {
        if (!wsRef.current || wsRef.current.readyState !== 1) return
        const f32 = e.inputBuffer.getChannelData(0)
        const i16 = float32ToInt16(f32)
        wsRef.current.send(i16.buffer)
      }

      // Connect source → proc → destination. The destination connect is
      // a known web audio quirk: ScriptProcessor only fires onaudioprocess
      // when connected through to ctx.destination (even though we don't
      // want to actually play the mic back through the speakers — the
      // connection just drives the graph to pull).
      source.connect(proc)
      proc.connect(ctx.destination)

      setRecording(true)
    } catch (e) {
      const name = (e as DOMException).name || ''
      const msg = (e as DOMException).message || String(e)
      if (name === 'NotAllowedError') {
        // VSCode webview doesn't support getUserMedia — guide user to standalone window
        if (!(window as any).__TAURI__) {
          setError('VSCode 插件窗口不支持语音输入，请使用独立客户端（Ctrl+Shift+P → Agent Grap: Open Standalone Window）')
        } else {
          setError('麦克风权限被拒绝，请在系统设置中允许麦克风访问')
        }
      } else if (name === 'NotFoundError') {
        setError('未检测到麦克风设备')
      } else if (name === 'NotReadableError') {
        setError('麦克风被其他应用占用')
      } else {
        setError(`无法访问麦克风：${msg}`)
      }
      stop()
    }
  }, [stop])

  const resetBuffer = useCallback(() => {
    finalizedRef.current = ''
    setPartialText('')
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => stop()
  }, [stop])

  return { recording, partialText, error, start, stop, resetBuffer }
}
