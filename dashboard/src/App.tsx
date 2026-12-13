import { useState, useCallback, useMemo } from 'react'
import { LatencyChart } from './components/LatencyChart'
import { APSPartitionView } from './components/APSPartitionView'
import { MsgPassBenchTable } from './components/MsgPassBenchTable'
import { AnomalyPanel } from './components/AnomalyPanel'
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

  // Derived KPI values computed in render (no derived state to keep in sync).
  const kpis = useMemo(() => {
    if (!data) return null
    const active = Object.values(data.latency).filter(s => s && s.count > 0)
    const worstP99 = active.length ? Math.max(...active.map(s => s.p99_ns)) : 0
    const msgP50 = data.msgpass?.results?.length
      ? Math.min(...data.msgpass.results.map(r => r.msg_send_recv_p50))
      : 0
    return {
      schedMean: data.latency.scheduling?.mean_ns ?? 0,
      worstP99,
      msgP50,
      partitions: data.aps?.partitions?.length ?? 0,
      samples: data.latency.scheduling?.count ?? 0,
    }
  }, [data])

  // Stable key→label map for the diagnostics panel. Declared above the
  // early return so the hook order never changes when data arrives.
  const metricLabels = useMemo(
    () => Object.fromEntries(LATENCY_TYPES.map(t => [t.key, t.label])),
    []
  )

  if (!data) {
    return (
      <div className="min-h-screen bg-gray-950 text-gray-100 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-4 border-teal-400 border-t-transparent mx-auto mb-6"></div>
          <h1 className="text-2xl font-bold">QNX Latency Lab</h1>
          <p className="text-gray-400 mt-2">Connecting to target…</p>
          <p className="text-gray-500 text-sm mt-4">
            WebSocket: {connected ? '🟢 Connected' : 'Connecting…'}
          </p>
        </div>
      </div>
    )
  }

  const latencyEntries = Object.entries(data.latency).filter(([key]) =>
    selectedTypes.includes(key)
  )

  return (
    <div className="h-screen bg-gray-950 text-gray-100 font-mono flex flex-col overflow-hidden">
      {/* Header */}
      <header className="shrink-0 bg-gray-900/80 backdrop-blur border-b border-gray-800 px-4 md:px-6 py-2.5 md:py-3 z-20">
        <div className="w-full flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2 md:gap-3">
            <div className="w-8 h-8 md:w-10 md:h-10 bg-gradient-to-br from-teal-400 to-teal-600 rounded-xl flex items-center justify-center font-bold text-xs md:text-sm text-gray-950 shadow-lg shadow-teal-500/20">
              QNX
            </div>
            <div>
              <h1 className="text-lg md:text-xl font-bold leading-tight">Real-Time Latency Lab</h1>
              <p className="text-gray-400 text-[10px] md:text-xs">QNX 8.0 · Microkernel · Deterministic</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center md:justify-end gap-2 md:gap-3">
            <span className={`pill ${
              data.measurement_active
                ? 'border-green-500/40 bg-green-500/10 text-green-400'
                : 'border-gray-700 bg-gray-800/60 text-gray-400'
            }`}>
              <span className={`w-1.5 h-1.5 md:w-2 md:h-2 rounded-full ${
                data.measurement_active ? 'bg-green-500 status-live' : 'bg-gray-500'
              }`} />
              {data.measurement_active ? 'MEASURING' : 'IDLE'}
            </span>

            <span className="pill border-gray-700 bg-gray-800/60 text-gray-300 text-xs">
              ⏱ {formatNs(data.elapsed_ns)} elapsed
            </span>

            {data.simulated && (
              <span className="pill border-yellow-500/40 bg-yellow-500/10 text-yellow-400 text-xs">
                ⚠ SIMULATED DATA
              </span>
            )}

            <button
              onClick={() => toggleMeasurement(!data.measurement_active)}
              className={`px-3 md:px-4 py-1.5 rounded-lg font-mono text-xs md:text-sm font-semibold transition-colors ${
                data.measurement_active
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-green-600 hover:bg-green-700 text-white'
              }`}
            >
              {data.measurement_active ? 'STOP' : 'START'}
            </button>
          </div>
        </div>
      </header>

      {/* KPI strip */}
      {kpis && (
        <div className="border-b border-gray-800 bg-gray-900/40 px-4 md:px-6 py-2 md:py-3">
          <div className="w-full grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2 md:gap-3">
            <div className="stat-tile">
              <div className="stat-label">Scheduling Mean</div>
              <div className="stat-value text-teal-400">{formatNs(kpis.schedMean)}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Worst P99</div>
              <div className="stat-value text-yellow-400">{formatNs(kpis.worstP99)}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">MsgPass P50 (0 B)</div>
              <div className="stat-value text-blue-400">{formatNs(kpis.msgP50)}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">APS Partitions</div>
              <div className="stat-value text-purple-400">{kpis.partitions}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Samples</div>
              <div className="stat-value text-gray-200">{kpis.samples.toLocaleString()}</div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="w-full flex-1 min-h-0 overflow-y-auto p-3 md:p-4 grid grid-cols-12 gap-3 md:gap-4 content-start items-start">
        {/* Left column: latency charts + control panels */}
        <div className="col-span-12 xl:col-span-8 flex flex-col gap-3 md:gap-4 min-w-0">
          <section>
            <h2 className="section-title">
              <span className="icon-badge bg-teal-500/15 text-teal-400">📊</span>
              Latency Measurements
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 md:gap-4">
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

          {/* Control Panels */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
            <ConfigPanel
              config={data}
              onUpdate={updateConfig}
              selectedTypes={selectedTypes}
              onTypesChange={setSelectedTypes}
            />
            <ExportPanel data={data} />
          </div>
        </div>

        {/* Right column: diagnostics + APS + Message Passing */}
        <div className="col-span-12 xl:col-span-4 flex flex-col gap-3 md:gap-4 min-w-0">
          <section className="ai-panel">
            <AnomalyPanel history={history} labels={metricLabels} />
          </section>

          <section className="aps-panel">
            <h2 className="section-title">
              <span className="icon-badge bg-purple-500/15 text-purple-400">⚡</span>
              Adaptive Partitioning (APS)
            </h2>
            <APSPartitionView partitions={data.aps.partitions} />
          </section>

          <section className="msg-panel">
            <h2 className="section-title">
              <span className="icon-badge bg-orange-500/15 text-orange-400">📨</span>
              Message Passing Benchmark
            </h2>
            <MsgPassBenchTable results={data.msgpass.results} />
          </section>
        </div>
      </main>

      {/* Footer */}
      <footer className="shrink-0 border-t border-gray-800 bg-gray-900/60 px-4 md:px-6 py-2 md:py-3">
        <div className="w-full flex flex-col md:flex-row flex-wrap items-center justify-between gap-2 text-[10px] md:text-xs text-gray-500">
          <span>QNX Real-Time Latency Lab v1.0</span>
          <span>WebSocket: {connected ? '🟢 Connected' : '🔴 Disconnected'}</span>
          <span>CPU: {data.cpu_count} cores · {data.cycles_per_sec.toLocaleString()} Hz</span>
          {data.simulated && (
            <span className="text-yellow-400">⚠ SIMULATED MODE — QEMU/QNX NOT REQUIRED</span>
          )}
        </div>
      </footer>
    </div>
  )
}