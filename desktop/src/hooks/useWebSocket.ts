import { useRef, useState, useCallback, useEffect } from 'react'
import type { ConnectionStatus } from '../types'

const INITIAL_BACKOFF = 1000
const MAX_BACKOFF = 30000
const BACKOFF_MULTIPLIER = 2

interface UseWebSocketReturn {
  status: ConnectionStatus
  error: string | null
  lastMessage: Record<string, unknown> | null
  send: (data: Record<string, unknown>) => void
  reconnect: () => void
  disconnect: () => void
}

export function useWebSocket(url: string): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null)
  const backoffRef = useRef(INITIAL_BACKOFF)
  const [status, setStatus] = useState<ConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const [lastMessage, setLastMessage] = useState<Record<string, unknown> | null>(null)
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
    }

    ws.onmessage = (event) => {
      if (!mountedRef.current) return
      try {
        const data = JSON.parse(event.data)
        setLastMessage(data)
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
        // Auto-reconnect with exponential backoff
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
    }
  }, [])

  const reconnect = useCallback(() => {
    disconnect()
    intentionalCloseRef.current = false
    backoffRef.current = INITIAL_BACKOFF
    connect()
  }, [connect, disconnect])

  // Connect on mount
  useEffect(() => {
    mountedRef.current = true
    connect()
    return () => {
      mountedRef.current = false
      intentionalCloseRef.current = true
      wsRef.current?.close()
    }
  }, [connect])

  return { status, error, lastMessage, send, reconnect, disconnect }
}
