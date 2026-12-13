import { useMemo, memo } from 'react'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts'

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

interface LatencyChartProps {
  title: string
  stats: LatencyStats
  /** Rolling stream of mean latencies (ns) accumulated from the WebSocket feed. */
  history: number[]
  color: string
  unit: string
}

function formatValue(ns: number, unit: string): string {
  if (unit === 'μs') {
    return `${(ns / 1000).toFixed(2)} μs`
  }
  if (ns < 1000) return `${ns.toFixed(1)} ns`
  if (ns < 1000000) return `${(ns / 1000).toFixed(2)} μs`
  return `${(ns / 1000000).toFixed(2)} ms`
}

function LatencyChartImpl({ title, stats, history, color, unit }: LatencyChartProps) {
  // Build the chart series from the real accumulated stream, not random data.
  const series = useMemo(
    () => history.map((value, i) => ({ time: i, value })),
    [history]
  )

  const latest = history.length ? history[history.length - 1] : 0
  const p99 = stats.p99_ns

  // Give the Y axis real range. With near-constant data Recharts' auto domain
  // collapsed to a zero-height span and printed the same tick label twice,
  // so the labels drew on top of each other.
  const yDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    if (history.length === 0) return ['auto', 'auto']
    const lo = Math.min(...history)
    const hi = Math.max(...history)
    const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.05 || 1
    return [lo - pad, hi + pad]
  }, [history])

  const tiles = [
    { label: 'Min', value: stats.min_ns, color: 'text-teal-400' },
    { label: 'Mean', value: stats.mean_ns, color: 'text-gray-100' },
    { label: 'P99', value: stats.p99_ns, color: 'text-yellow-400' },
    { label: 'Max', value: stats.max_ns, color: 'text-red-400' },
  ]

  const percentiles = [
    { label: 'P50', value: stats.p50_ns, color: 'text-green-400' },
    { label: 'P90', value: stats.p90_ns, color: 'text-blue-400' },
    { label: 'P99', value: stats.p99_ns, color: 'text-yellow-400' },
    { label: 'P99.9', value: stats.p999_ns, color: 'text-orange-400' },
    { label: 'P99.99', value: stats.p9999_ns, color: 'text-red-400' },
  ]

  return (
    <div className="latency-card">
      <div className="flex items-center justify-between" style={{marginBottom: 'clamp(6px, 0.5vw + 4px, 10px)'}}>
        <h3 style={{fontSize: 'clamp(12px, 0.7vw + 10px, 15px)', fontWeight: '600', color: '#f3f4f6'}} className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />
          {title}
        </h3>
        <span style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af'}}>
          {stats.count.toLocaleString()} samples
        </span>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-4 gap-1.5" style={{marginBottom: 'clamp(6px, 0.5vw + 4px, 10px)'}}>
        {tiles.map(t => (
          <div key={t.label} className="stat-tile p-fluid-sm">
            <div className="stat-label">{t.label}</div>
            <div className={`font-mono ${t.color}`} style={{fontSize: 'clamp(10px, 0.6vw + 9px, 12px)'}}>{formatValue(t.value, unit)}</div>
          </div>
        ))}
      </div>

      {/* Live chart */}
      <div className="chart-box">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
            <XAxis
              dataKey="time"
              stroke="#6b7280"
              fontSize={10}
              tickFormatter={() => ''}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              stroke="#6b7280"
              fontSize={10}
              width={54}
              tickFormatter={(val) => formatValue(val, unit)}
              axisLine={false}
              tickLine={false}
              domain={yDomain}
              tickCount={3}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#0f172a',
                border: '1px solid #334155',
                borderRadius: '10px',
                color: 'white',
                fontSize: '12px',
              }}
              formatter={(value: number) => [formatValue(value, unit), 'Mean latency']}
              labelFormatter={() => ''}
            />
            <ReferenceLine
              y={p99}
              stroke="#ef4444"
              strokeDasharray="5 5"
              strokeWidth={1}
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              activeDot={{ r: 4 }}
              name="Mean latency"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Live value + percentile badges */}
      <div className="percentile-badges">
        <span className="pct-badge pct-live border-teal-500/30 bg-teal-500/10 text-teal-300">
          live: {formatValue(latest, unit)}
        </span>
        {percentiles.map(p => (
          <span key={p.label} className={`pct-badge pct-pct border-gray-800 bg-gray-800/60 ${p.color}`}>
            {p.label}: {formatValue(p.value, unit)}
          </span>
        ))}
      </div>
    </div>
  )
}

// Charts re-render only when their own slice of data changes.
export const LatencyChart = memo(LatencyChartImpl)
