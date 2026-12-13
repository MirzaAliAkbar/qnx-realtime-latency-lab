import { useState, useCallback } from 'react'
import { LatencyChart } from './components/LatencyChart'
import { APSPartitionView } from './components/APSPartitionView'
import { MsgPassBenchTable } from './components/MsgPassBenchTable'
import { ConfigPanel } from './components/ConfigPanel'
import { ExportPanel } from './components/ExportPanel'
import { useWebSocket } from './hooks/useWebSocket'

// Types matching the QNX resource manager JSON output
interface LatencyStats {
  count: number
  min_ns: number
  max_ns: number
  mean_ns: number
  stddev_ns: number
  p50_ns: number
  p90_ns: number
  p99_ns: number
  p999_ns: number
  p9999_ns: number
}

interface LatencyData {
  scheduling: LatencyStats
  interrupt: LatencyStats
  message_passing: LatencyStats
  priority_inheritance: LatencyStats
  cross_core: LatencyStats
  aps_switch: LatencyStats
}

interface APSPartition {
  name: string
  id: number
  budget_percent: number
  used_percent: number
  bankruptcy_count: number
  critical: boolean
}

interface APSData {
  partition_count: number
  partitions: APSPartition[]
}

interface MsgPassResult {
  payload_size: number
  msg_send_recv_p50: number
  msg_send_recv_p99: number
  pulse_p50: number
  cross_partition: boolean
}

interface MsgPassData {
  result_count: number
  results: MsgPassResult[]
}

interface DashboardData {
  version: string
  timestamp_ns: number
  elapsed_ns: number
  measurement_active: boolean
  cycles_per_sec: number
  cpu_count: number
  latency: LatencyData
  aps: APSData
  msgpass: MsgPassData
  simulated?: boolean
}

const LATENCY_TYPES = [
  { key: 'scheduling', label: 'Scheduling Latency', color: '#00D4AA', unit: 'μs' },
  { key: 'interrupt', label: 'Interrupt Latency', color: '#FF6B6B', unit: 'μs' },
  { key: 'message_passing', label: 'Message Passing', color: '#4ECDC4', unit: 'μs' },
  { key: 'priority_inheritance', label: 'Priority Inheritance', color: '#FFD93D', unit: 'μs' },
  { key: 'cross_core', label: 'Cross-Core Migration', color: '#6C5CE7', unit: 'μs' },
  { key: 'aps_switch', label: 'APS Partition Switch', color: '#A29BFE', unit: 'μs' },
] as const

function formatNs(ns: number): string {
  if (ns < 1000) return `${ns.toFixed(1)} ns`
  if (ns < 1000000) return `${(ns / 1000).toFixed(2)} μs`
  return `${(ns / 1000000).toFixed(2)} ms`
}

// Number of live samples kept for each rolling chart series.
const HISTORY_LENGTH = 120

export function App() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [connected, setConnected] = useState(false)
  const [selectedTypes, setSelectedTypes] = useState<string[]>(
    LATENCY_TYPES.map(t => t.key)
  )
  // Rolling time-series per latency type, appended on every WebSocket message.
  const [history, setHistory] = useState<Record<string, number[]>>({})
  
  const handleMessage = useCallback((event: MessageEvent) => {
    try {
      const parsed = JSON.parse(event.data) as DashboardData & { type?: string }
      // Ignore control frames (e.g. the initial {type:'config'}) and any frame
      // that does not carry a latency block; only real measurement frames
      // update the dashboard state.
      if (parsed.type === 'config' || !parsed.latency) return
      setData(parsed)
      setConnected(true)
      
      if (parsed.latency) {
        setHistory(prev => {
          const next: Record<string, number[]> = { ...prev }
          for (const [key, stats] of Object.entries(parsed.latency)) {
            if (!stats) continue
            const series = (next[key] ?? []).slice()
            // Hold the last value when a counter reports no new samples yet.
            const value = stats.count === 0
              ? (series[series.length - 1] ?? 0)
              : stats.mean_ns
            series.push(value)
            if (series.length > HISTORY_LENGTH) series.shift()
            next[key] = series
          }
          return next
        })
      }
    } catch (e) {
      console.error('Failed to parse WebSocket message:', e)
    }
  }, [])
  
  const { sendMessage } = useWebSocket('ws://localhost:9000', {
    onOpen: () => setConnected(true),
    onClose: () => setConnected(false),
    onMessage: handleMessage,
    reconnect: true,
    reconnectInterval: 3000,
  })
  
  // Send config updates
  const updateConfig = useCallback((config: Partial<DashboardData>) => {
    sendMessage(JSON.stringify({ type: 'config', ...config }))
  }, [sendMessage])
  
  // Start/stop measurement
  const toggleMeasurement = useCallback((active: boolean) => {
    sendMessage(JSON.stringify({ 
      type: 'devctl', 
      command: active ? 'LATENCY_DEVCTL_START' : 'LATENCY_DEVCTL_STOP' 
    }))
  }, [sendMessage])
  
  if (!data) {
    return (
      <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-4 border-teal-400 border-t-transparent mx-auto mb-4"></div>
          <h1 className="text-2xl font-bold">QNX Latency Lab</h1>
          <p className="text-gray-400 mt-2">Connecting to target...</p>
          <p className="text-gray-500 text-sm mt-4">WebSocket: {connected ? 'Connected' : 'Connecting...'}</p>
        </div>
      </div>
    )
  }
  
  const latencyEntries = Object.entries(data.latency).filter(([key]) => 
    selectedTypes.includes(key)
  )
  
  return (
    <div className="min-h-screen bg-gray-950 text-white font-mono">
      {/* Header */}
      <header className="bg-gray-900 border-b border-gray-800 px-6 py-4 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 bg-teal-500 rounded-lg flex items-center justify-center font-bold text-xl">
              QNX
            </div>
            <div>
              <h1 className="text-2xl font-bold">Real-Time Latency Lab</h1>
              <p className="text-gray-400 text-sm">QNX 8.0 • Microkernel • Deterministic</p>
            </div>
          </div>
          
          <div className="flex items-center gap-4">
            <div className={`w-3 h-3 rounded-full ${data.measurement_active ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
            <span className="text-sm">
              {data.measurement_active ? 'MEASURING' : 'IDLE'}
            </span>
            {data.simulated && (
              <span className="text-xs font-bold text-yellow-400 px-3 py-1 bg-yellow-500/20 border border-yellow-500/30 rounded animate-pulse">
                ⚠ SIMULATED DATA
              </span>
            )}
            <span className="text-gray-500 text-sm px-2 py-1 bg-gray-800 rounded">
              {formatNs(data.elapsed_ns)} elapsed
            </span>
            <button
              onClick={() => toggleMeasurement(!data.measurement_active)}
              className={`px-4 py-2 rounded font-mono text-sm ${data.measurement_active 
                ? 'bg-red-600 hover:bg-red-700' 
                : 'bg-green-600 hover:bg-green-700'}`}
            >
              {data.measurement_active ? 'STOP' : 'START'}
            </button>
          </div>
        </div>
      </header>
      
      {/* Main Content */}
      <main className="max-w-7xl mx-auto p-6 space-y-6">
        {/* Latency Charts Grid */}
        <section>
          <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
            <span className="w-8 h-8 bg-teal-500/20 rounded flex items-center justify-center">
              📊
            </span>
            Latency Measurements
          </h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {latencyEntries.map(([key, stats]) => {
              const typeInfo = LATENCY_TYPES.find(t => t.key === key)
              if (!typeInfo || stats.count === 0) return null
              
              return (
                <LatencyChart
                  key={key}
                  title={typeInfo.label}
                  stats={stats}
                  history={history[key] ?? []}
                  color={typeInfo.color}
                  unit={typeInfo.unit}
                />
              )
            })}
          </div>
        </section>
        
        {/* APS Partitions & Message Passing */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* APS Partition View */}
          <section>
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-500/20 rounded flex items-center justify-center">
                ⚡
              </span>
              Adaptive Partitioning (APS)
            </h2>
            <APSPartitionView partitions={data.aps.partitions} />
          </section>
          
          {/* Message Passing Benchmark */}
          <section>
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-orange-500/20 rounded flex items-center justify-center">
                📨
              </span>
              Message Passing Benchmark
            </h2>
            <MsgPassBenchTable results={data.msgpass.results} />
          </section>
        </div>
        
        {/* Control Panels */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <ConfigPanel 
            config={data} 
            onUpdate={updateConfig}
            selectedTypes={selectedTypes}
            onTypesChange={setSelectedTypes}
          />
          <ExportPanel data={data} />
        </div>
      </main>
      
      {/* Footer */}
      <footer className="bg-gray-900 border-t border-gray-800 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between text-sm text-gray-400">
          <span>QNX Real-Time Latency Lab v1.0</span>
          <span>WebSocket: {connected ? '🟢 Connected' : '🔴 Disconnected'}</span>
          <span>CPU: {data.cpu_count} cores • {data.cycles_per_sec.toLocaleString()} Hz</span>
          {data.simulated && (
            <span className="text-yellow-400">⚠ SIMULATED MODE - QEMU/QNX NOT REQUIRED</span>
          )}
        </div>
      </footer>
    </div>
  )
}