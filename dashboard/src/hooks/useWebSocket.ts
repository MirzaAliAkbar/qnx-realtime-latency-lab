import { useEffect, useRef, useState, useCallback } from 'react'

interface UseWebSocketOptions {
  onOpen?: () => void
  onClose?: () => void
  onMessage?: (event: MessageEvent) => void
  onError?: (error: Event) => void
  reconnect?: boolean
  reconnectInterval?: number
}

interface UseWebSocketReturn {
  sendMessage: (message: string) => void
  readyState: number
  lastMessage: MessageEvent | null
}

export function useWebSocket(
  url: string,
  options: UseWebSocketOptions = {}
): UseWebSocketReturn {
  const {
    onOpen,
    onClose,
    onMessage,
    onError,
    reconnect = true,
    reconnectInterval = 3000,
  } = options
  
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [readyState, setReadyState] = useState<number>(WebSocket.CONNECTING)
  const [lastMessage, setLastMessage] = useState<MessageEvent | null>(null)
  
  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return
    
    try {
      const ws = new WebSocket(url)
      wsRef.current = ws
      
      ws.onopen = () => {
        setReadyState(WebSocket.OPEN)
        onOpen?.()
      }
      
      ws.onclose = () => {
        setReadyState(WebSocket.CLOSED)
        onClose?.()
        
        if (reconnect) {
          reconnectTimeoutRef.current = setTimeout(() => {
            connect()
          }, reconnectInterval)
        }
      }
      
      ws.onmessage = (event) => {
        setLastMessage(event)
        onMessage?.(event)
      }
      
      ws.onerror = (error) => {
        onError?.(error)
      }
    } catch (e) {
      console.error('WebSocket connection failed:', e)
      if (reconnect) {
        reconnectTimeoutRef.current = setTimeout(() => {
          connect()
        }, reconnectInterval)
      }
    }
  }, [url, onOpen, onClose, onMessage, onError, reconnect, reconnectInterval])
  
  const sendMessage = useCallback((message: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(message)
    } else {
      console.warn('WebSocket not connected, message not sent:', message)
    }
  }, [])
  
  useEffect(() => {
    connect()
    
    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
      }
      if (wsRef.current) {
        wsRef.current.close()
      }
    }
  }, [connect])
  
  return {
    sendMessage,
    readyState,
    lastMessage,
  }
}