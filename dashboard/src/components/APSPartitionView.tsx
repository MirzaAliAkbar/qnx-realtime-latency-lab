interface APSPartition {
  name: string
  id: number
  budget_percent: number
  used_percent: number
  bankruptcy_count: number
  critical: boolean
}

interface APSPartitionViewProps {
  partitions: APSPartition[]
}

function partitionAccent(p: APSPartition): string {
  if (p.used_percent > p.budget_percent) return 'border-l-red-500'
  if (p.critical) return 'border-l-teal-500'
  return 'border-l-purple-500'
}

export function APSPartitionView({ partitions }: APSPartitionViewProps) {
  if (!partitions || partitions.length === 0) {
    return (
      <div className="card p-fluid text-center text-gray-500" style={{fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)'}}>
        No APS partition data available. Enable APS in QNX procnto.
      </div>
    )
  }

  const totalBudget = partitions.reduce((sum, p) => sum + p.budget_percent, 0)
  const totalUsed = partitions.reduce((sum, p) => sum + p.used_percent, 0)

  return (
    <div className="card p-fluid h-full">
      {/* Summary */}
      <div className="grid grid-cols-3 gap-fluid mb-fluid">
        <div className="stat-tile text-center">
          <div className="stat-label">Partitions</div>
          <div style={{fontSize: 'clamp(20px, 1.5vw + 15px, 28px)', fontWeight: '700', color: '#f3f4f6'}}>{partitions.length}</div>
        </div>
        <div className="stat-tile text-center">
          <div className="stat-label">Total Budget</div>
          <div style={{fontSize: 'clamp(20px, 1.5vw + 15px, 28px)', fontWeight: '700', color: '#00D4AA'}}>{totalBudget}%</div>
        </div>
        <div className="stat-tile text-center">
          <div className="stat-label">Total Used</div>
          <div style={{fontSize: 'clamp(20px, 1.5vw + 15px, 28px)', fontWeight: '700', color: '#facc15'}}>{totalUsed.toFixed(1)}%</div>
        </div>
      </div>

      {/* Partition List */}
      <div className="space-y-fluid">
        {partitions.map((partition) => (
          <div
            key={partition.id}
            className={`bg-gray-800/40 border border-gray-800 border-l-4 rounded-lg p-fluid-sm ${partitionAccent(partition)}`}
          >
            <div className="flex items-center justify-between mb-fluid">
              <div className="flex flex-wrap items-center gap-fluid">
                <span style={{fontSize: 'clamp(12px, 0.7vw + 10px, 15px)', fontWeight: '600', color: partition.critical ? '#00D4AA' : '#f3f4f6'}}>
                  {partition.name}
                </span>
                {partition.critical && (
                  <span className="pill border-teal-500/30 bg-teal-500/10 text-teal-400">CRITICAL</span>
                )}
                <span style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af' }}>ID {partition.id}</span>
              </div>
              <div className="text-right">
                <div className="stat-label">Bankruptcies</div>
                <div style={{fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)', fontFamily: 'monospace', color: partition.bankruptcy_count > 0 ? '#ef4444' : '#22c55e'}}>
                  {partition.bankruptcy_count}
                </div>
              </div>
            </div>

            {/* Budget Bar */}
            <div>
              <div className="flex justify-between mb-1" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)'}}>
                <span className="text-gray-500">Budget: {partition.budget_percent}%</span>
                <span style={{color: partition.used_percent > partition.budget_percent ? '#ef4444' : '#d1d5db', fontWeight: partition.used_percent > partition.budget_percent ? '700' : '400'}}>
                  Used: {partition.used_percent.toFixed(1)}%
                </span>
              </div>
              <div className="h-2.5 bg-gray-950 rounded-full overflow-hidden relative">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(partition.used_percent, 100)}%`,
                    background: partition.used_percent > partition.budget_percent
                      ? 'linear-gradient(90deg, #ef4444, #f87171)'
                      : partition.critical
                        ? 'linear-gradient(90deg, #00D4AA, #00F5C8)'
                        : 'linear-gradient(90deg, #6C5CE7, #A29BFE)'
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white/60"
                  style={{ left: `${Math.min(partition.budget_percent, 100)}%` }}
                  title={`Budget limit ${partition.budget_percent}%`}
                />
              </div>
            </div>

            {/* Over-budget warning */}
            {partition.used_percent > partition.budget_percent && (
              <div style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#ef4444', fontWeight: '700', marginTop: 'clamp(6px, 0.5vw + 4px, 10px)'}}>
                ⚠ Over budget by {(partition.used_percent - partition.budget_percent).toFixed(1)}%
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="mt-fluid pt-fluid border-t border-gray-800 flex flex-wrap gap-fluid" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af'}}>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 bg-teal-500 rounded-sm" /> Critical Partition
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 bg-purple-500 rounded-sm" /> Best-Effort Partition
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 bg-red-500 rounded-sm" /> Over Budget
        </span>
      </div>
    </div>
  )
}
