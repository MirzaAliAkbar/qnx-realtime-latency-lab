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
      <div className="card p-6 text-center text-gray-500 text-sm">
        No APS partition data available. Enable APS in QNX procnto.
      </div>
    )
  }

  const totalBudget = partitions.reduce((sum, p) => sum + p.budget_percent, 0)
  const totalUsed = partitions.reduce((sum, p) => sum + p.used_percent, 0)

  return (
    <div className="card p-4 h-full">
      {/* Summary */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="stat-tile text-center">
          <div className="stat-label">Partitions</div>
          <div className="text-2xl font-bold text-gray-100">{partitions.length}</div>
        </div>
        <div className="stat-tile text-center">
          <div className="stat-label">Total Budget</div>
          <div className="text-2xl font-bold text-teal-400">{totalBudget}%</div>
        </div>
        <div className="stat-tile text-center">
          <div className="stat-label">Total Used</div>
          <div className="text-2xl font-bold text-yellow-400">{totalUsed.toFixed(1)}%</div>
        </div>
      </div>

      {/* Partition List */}
      <div className="space-y-3">
        {partitions.map((partition) => (
          <div
            key={partition.id}
            className={`bg-gray-800/40 border border-gray-800 border-l-4 rounded-lg p-3 ${partitionAccent(partition)}`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <span className={`font-semibold ${partition.critical ? 'text-teal-400' : 'text-gray-100'}`}>
                  {partition.name}
                </span>
                {partition.critical && (
                  <span className="pill border-teal-500/30 bg-teal-500/10 text-teal-400">CRITICAL</span>
                )}
                <span className="text-[11px] text-gray-500">ID {partition.id}</span>
              </div>
              <div className="text-right">
                <div className="stat-label">Bankruptcies</div>
                <div className={`font-mono text-sm ${partition.bankruptcy_count > 0 ? 'text-red-400' : 'text-green-400'}`}>
                  {partition.bankruptcy_count}
                </div>
              </div>
            </div>

            {/* Budget Bar */}
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-gray-500">Budget: {partition.budget_percent}%</span>
                <span className={partition.used_percent > partition.budget_percent ? 'text-red-400 font-bold' : 'text-gray-300'}>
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
              <div className="text-[11px] text-red-400 font-bold mt-1.5">
                ⚠ Over budget by {(partition.used_percent - partition.budget_percent).toFixed(1)}%
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="mt-4 pt-3 border-t border-gray-800 flex flex-wrap gap-4 text-[11px] text-gray-500">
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
