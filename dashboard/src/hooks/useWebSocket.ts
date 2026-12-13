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

  // Keep the latest callbacks in a ref. They are usually passed as inline
  // arrow functions, so their identity changes on every render; putting them
  // in the connect() dependency list would recreate the socket on each render.
  const cbRef = useRef({ onOpen, onClose, onMessage, onError })
  cbRef.current = { onOpen, onClose, onMessage, onError }
  
  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return
    if (wsRef.current?.readyState === WebSocket.CONNECTING) return
    
    try {
      const ws = new WebSocket(url)
      wsRef.current = ws
      
      ws.onopen = () => {
        setReadyState(WebSocket.OPEN)
        cbRef.current.onOpen?.()
      }
      
      ws.onclose = () => {
        setReadyState(WebSocket.CLOSED)
        cbRef.current.onClose?.()
        
        if (reconnect) {
          reconnectTimeoutRef.current = setTimeout(() => {
            connect()
          }, reconnectInterval)
        }
      }
      
      ws.onmessage = (event) => {
        setLastMessage(event)
        cbRef.current.onMessage?.(event)
      }
      
      ws.onerror = (error) => {
        cbRef.current.onError?.(error)
      }
    } catch (e) {
      console.error('WebSocket connection failed:', e)
      if (reconnect) {
        reconnectTimeoutRef.current = setTimeout(() => {
          connect()
        }, reconnectInterval)
      }
    }
  }, [url, reconnect, reconnectInterval])
  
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