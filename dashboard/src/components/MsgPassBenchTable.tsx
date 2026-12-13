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
      <div className="card p-fluid text-center text-gray-500" style={{fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)'}}>
        No message passing benchmark data available.
      </div>
    )
  }

  const minLatency = Math.min(...results.map(r => r.msg_send_recv_p50))

  return (
    <div className="card p-fluid h-full overflow-auto">
      <div className="overflow-x-auto">
        <table className="w-full" style={{fontSize: 'clamp(10px, 0.6vw + 9px, 12px)'}}>
          <thead>
            <tr className="text-left text-gray-500 border-b border-gray-800">
              <th className="pb-fluid font-medium uppercase tracking-wider" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Payload</th>
              <th className="pb-fluid font-medium uppercase tracking-wider text-right" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Send/Reply P50</th>
              <th className="pb-fluid font-medium uppercase tracking-wider text-right" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Send/Reply P99</th>
              <th className="pb-fluid font-medium uppercase tracking-wider text-right" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Pulse P50</th>
              <th className="pb-fluid font-medium uppercase tracking-wider text-center" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Type</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result, index) => (
              <tr
                key={index}
                className={`border-b border-gray-800/60 hover:bg-gray-800/40 transition-colors ${result.cross_partition ? 'bg-purple-500/5' : ''}`}
              >
                <td className="py-fluid font-mono text-teal-400">{formatSize(result.payload_size)}</td>
                <td className="py-fluid font-mono text-right text-gray-100">{formatNs(result.msg_send_recv_p50)}</td>
                <td className="py-fluid font-mono text-right text-yellow-400">{formatNs(result.msg_send_recv_p99)}</td>
                <td className="py-fluid font-mono text-right text-blue-400">{formatNs(result.pulse_p50)}</td>
                <td className="py-fluid text-center">
                  {result.cross_partition ? (
                    <span className="pill border-purple-500/30 bg-purple-500/10 text-purple-400" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>
                      Cross-Partition
                    </span>
                  ) : (
                    <span className="pill border-gray-700 bg-gray-800/60 text-gray-400" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>Normal</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Summary */}
      <div className="mt-fluid pt-fluid border-t border-gray-800">
        <h4 style={{fontSize: 'clamp(10px, 0.5vw + 9px, 12px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 'clamp(6px, 0.5vw + 4px, 10px)'}}>Summary</h4>
        <div className="grid grid-cols-2 gap-fluid">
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
