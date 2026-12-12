import React from 'react'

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
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 text-center text-gray-500">
        No message passing benchmark data available.
      </div>
    )
  }
  
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 h-full overflow-auto">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-700 text-left text-gray-400">
              <th className="pb-2 font-mono">Payload</th>
              <th className="pb-2 font-mono text-right">MsgSend/Reply P50</th>
              <th className="pb-2 font-mono text-right">MsgSend/Reply P99</th>
              <th className="pb-2 font-mono text-right">Pulse P50</th>
              <th className="pb-2 font-mono text-center">Type</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result, index) => (
              <tr 
                key={index} 
                className={`border-b border-gray-800/50 hover:bg-gray-800/50 ${result.cross_partition ? 'bg-purple-500/10' : ''}`}
              >
                <td className="py-2 font-mono text-teal-400">
                  {formatSize(result.payload_size)}
                </td>
                <td className="py-2 font-mono text-right text-white">
                  {formatNs(result.msg_send_recv_p50)}
                </td>
                <td className="py-2 font-mono text-right text-yellow-400">
                  {formatNs(result.msg_send_recv_p99)}
                </td>
                <td className="py-2 font-mono text-right text-blue-400">
                  {formatNs(result.pulse_p50)}
                </td>
                <td className="py-2 text-center">
                  {result.cross_partition ? (
                    <span className="px-2 py-0.5 text-xs bg-purple-500/20 text-purple-400 rounded">
                      Cross-Partition
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 text-xs bg-gray-700 text-gray-400 rounded">
                      Normal
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      
      {/* Summary */}
      <div className="mt-4 pt-4 border-t border-gray-800">
        <h4 className="font-bold text-sm mb-2">Summary</h4>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="bg-gray-800 rounded p-2">
            <div className="text-gray-400">Min Latency (0B)</div>
            <div className="font-mono text-white">
              {formatNs(Math.min(...results.map(r => r.msg_send_recv_p50)))}
            </div>
          </div>
          <div className="bg-gray-800 rounded p-2">
            <div className="text-gray-400">Pulse Overhead</div>
            <div className="font-mono text-blue-400">
              {formatNs(results[0]?.pulse_p50 || 0)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}