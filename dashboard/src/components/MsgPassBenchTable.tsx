interface MsgPassResult {
  payload_size: number
  msg_send_recv_p50: number
  msg_send_recv_p99: number
  pulse_p50: number
  cross_partition: boolean
}

interface MsgPassBenchTableProps {
  results: MsgPassResult[]
}

function formatNs(ns: number): string {
  if (ns < 1000) return `${ns.toFixed(1)} ns`
  if (ns < 1000000) return `${(ns / 1000).toFixed(2)} μs`
  return `${(ns / 1000000).toFixed(2)} ms`
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export function MsgPassBenchTable({ results }: MsgPassBenchTableProps) {
  if (!results || results.length === 0) {
    return (
      <div className="card p-6 text-center text-gray-500 text-sm">
        No message passing benchmark data available.
      </div>
    )
  }

  const minLatency = Math.min(...results.map(r => r.msg_send_recv_p50))

  return (
    <div className="card p-4 h-full overflow-auto">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500 border-b border-gray-800">
              <th className="pb-2 font-medium text-[11px] uppercase tracking-wider">Payload</th>
              <th className="pb-2 font-medium text-[11px] uppercase tracking-wider text-right">Send/Reply P50</th>
              <th className="pb-2 font-medium text-[11px] uppercase tracking-wider text-right">Send/Reply P99</th>
              <th className="pb-2 font-medium text-[11px] uppercase tracking-wider text-right">Pulse P50</th>
              <th className="pb-2 font-medium text-[11px] uppercase tracking-wider text-center">Type</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result, index) => (
              <tr
                key={index}
                className={`border-b border-gray-800/60 hover:bg-gray-800/40 transition-colors ${result.cross_partition ? 'bg-purple-500/5' : ''}`}
              >
                <td className="py-2 font-mono text-teal-400">{formatSize(result.payload_size)}</td>
                <td className="py-2 font-mono text-right text-gray-100">{formatNs(result.msg_send_recv_p50)}</td>
                <td className="py-2 font-mono text-right text-yellow-400">{formatNs(result.msg_send_recv_p99)}</td>
                <td className="py-2 font-mono text-right text-blue-400">{formatNs(result.pulse_p50)}</td>
                <td className="py-2 text-center">
                  {result.cross_partition ? (
                    <span className="pill border-purple-500/30 bg-purple-500/10 text-purple-400 text-[11px]">
                      Cross-Partition
                    </span>
                  ) : (
                    <span className="pill border-gray-700 bg-gray-800/60 text-gray-400 text-[11px]">Normal</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Summary */}
      <div className="mt-4 pt-3 border-t border-gray-800">
        <h4 className="font-semibold text-xs text-gray-400 mb-2 uppercase tracking-wider">Summary</h4>
        <div className="grid grid-cols-2 gap-2">
          <div className="stat-tile">
            <div className="stat-label">Min Latency (0 B)</div>
            <div className="stat-value text-gray-100">{formatNs(minLatency)}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-label">Pulse Overhead</div>
            <div className="stat-value text-blue-400">{formatNs(results[0]?.pulse_p50 || 0)}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
