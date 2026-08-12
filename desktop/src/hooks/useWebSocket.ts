import { useRef, useState, useCallback, useEffect } from 'react'
import type { ConnectionStatus } from '../types'

const INITIAL_BACKOFF = 1000
const MAX_BACKOFF = 30000
const BACKOFF_MULTIPLIER = 2

interface UseWebSocketReturn {
  status: ConnectionStatus
  error: string | null
  send: (data: Record<string, unknown>) => void
  reconnect: () => void
  disconnect: () => void
}

export function useWebSocket(
  url: string,
  onMessage: (data: Record<string, unknown>) => void,
): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null)
  const backoffRef = useRef(INITIAL_BACKOFF)
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage
  // Buffer messages sent before the WebSocket is OPEN so they aren't
  // silently dropped. Flushed in onopen.
  const pendingRef = useRef<Record<string, unknown>[]>([])
  const [status, setStatus] = useState<ConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const intentionalCloseRef = useRef(false)

  const connect = useCallback(() => {
    intentionalCloseRef.current = false
    if (wsRef.current?.readyState === WebSocket.OPEN) return
    if (wsRef.current?.readyState === WebSocket.CONNECTING) return

    setStatus('connecting')
    setError(null)

    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      if (!mountedRef.current) return
      setStatus('connected')
      backoffRef.current = INITIAL_BACKOFF
      // Flush any messages queued while the socket was connecting
      for (const msg of pendingRef.current) {
        ws.send(JSON.stringify(msg))
      }
      pendingRef.current = []
    }

    ws.onmessage = (event) => {
      if (!mountedRef.current) return
      try {
        const data = JSON.parse(event.data)
        onMessageRef.current(data)
      } catch {
        // ignore malformed messages
      }
    }

    ws.onerror = () => {
      if (!mountedRef.current) return
      setError('WebSocket connection error')
    }

    ws.onclose = () => {
      if (!mountedRef.current) return
      setStatus('disconnected')
      if (!intentionalCloseRef.current) {
        const delay = backoffRef.current
        backoffRef.current = Math.min(delay * BACKOFF_MULTIPLIER, MAX_BACKOFF)
        setTimeout(() => {
          if (mountedRef.current && !intentionalCloseRef.current) {
            connect()
          }
        }, delay)
      }
    }
  }, [url])

  const disconnect = useCallback(() => {
    intentionalCloseRef.current = true
    wsRef.current?.close()
    wsRef.current = null
    setStatus('disconnected')
  }, [])

  const send = useCallback((data: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(data))
    } else {
      // Queue messages sent before the socket is open; flushed in onopen
      pendingRef.current.push(data)
    }
  }, [])

  const reconnect = useCallback(() => {
    disconnect()
    intentionalCloseRef.current = false
    backoffRef.current = INITIAL_BACKOFF
    connect()
  }, [connect, disconnect])

  useEffect(() => {
    mountedRef.current = true
    connect()
    return () => {
      mountedRef.current = false
      intentionalCloseRef.current = true
      wsRef.current?.close()
    }
  }, [connect])

  return { status, error, send, reconnect, disconnect }
}
