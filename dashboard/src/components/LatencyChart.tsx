
import { useMemo } from 'react'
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

export function LatencyChart({ title, stats, history, color, unit }: LatencyChartProps) {
  // Build the chart series from the real accumulated stream, not random data.
  const series = useMemo(
    () => history.map((value, i) => ({ time: i, value })),
    [history]
  )

  const latest = history.length ? history[history.length - 1] : 0
  const p99 = stats.p99_ns

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 h-80 flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-lg text-gray-100">{title}</h3>
        <span className="text-xs text-gray-400">
          {stats.count.toLocaleString()} samples
        </span>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-4 gap-2 mb-3 text-xs">
        <div className="bg-gray-800 rounded p-2">
          <div className="text-gray-400">Min</div>
          <div className="font-mono text-teal-400">{formatValue(stats.min_ns, unit)}</div>
        </div>
        <div className="bg-gray-800 rounded p-2">
          <div className="text-gray-400">Mean</div>
          <div className="font-mono text-white">{formatValue(stats.mean_ns, unit)}</div>
        </div>
        <div className="bg-gray-800 rounded p-2">
          <div className="text-gray-400">P99</div>
          <div className="font-mono text-yellow-400">{formatValue(stats.p99_ns, unit)}</div>
        </div>
        <div className="bg-gray-800 rounded p-2">
          <div className="text-gray-400">Max</div>
          <div className="font-mono text-red-400">{formatValue(stats.max_ns, unit)}</div>
        </div>
      </div>

      {/* Live chart */}
      <div className="flex-1 min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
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
              domain={['auto', 'auto']}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#1f2937',
                border: '1px solid #374151',
                borderRadius: '8px',
                color: 'white',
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
      <div className="flex flex-wrap items-center gap-1 mt-3">
        <span className="px-2 py-1 bg-gray-800 rounded text-xs text-white font-mono">
          live: {formatValue(latest, unit)}
        </span>
        {[
          { label: 'P50', value: stats.p50_ns, color: 'text-green-400' },
          { label: 'P90', value: stats.p90_ns, color: 'text-blue-400' },
          { label: 'P99', value: stats.p99_ns, color: 'text-yellow-400' },
          { label: 'P99.9', value: stats.p999_ns, color: 'text-orange-400' },
          { label: 'P99.99', value: stats.p9999_ns, color: 'text-red-400' },
        ].map(p => (
          <span key={p.label} className={`px-2 py-1 bg-gray-800 rounded text-xs ${p.color}`}>
            {p.label}: {formatValue(p.value, unit)}
          </span>
        ))}
      </div>
    </div>
  )
}
