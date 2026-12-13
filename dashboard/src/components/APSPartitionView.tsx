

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

export function APSPartitionView({ partitions }: APSPartitionViewProps) {
  if (!partitions || partitions.length === 0) {
    return (
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 text-center text-gray-500">
        No APS partition data available. Enable APS in QNX procnto.
      </div>
    )
  }
  
  const totalBudget = partitions.reduce((sum, p) => sum + p.budget_percent, 0)
  const totalUsed = partitions.reduce((sum, p) => sum + p.used_percent, 0)
  
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 h-full">
      {/* Summary */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="bg-gray-800 rounded-lg p-3 text-center">
          <div className="text-xs text-gray-400">Partitions</div>
          <div className="text-2xl font-bold text-white">{partitions.length}</div>
        </div>
        <div className="bg-gray-800 rounded-lg p-3 text-center">
          <div className="text-xs text-gray-400">Total Budget</div>
          <div className="text-2xl font-bold text-teal-400">{totalBudget}%</div>
        </div>
        <div className="bg-gray-800 rounded-lg p-3 text-center">
          <div className="text-xs text-gray-400">Total Used</div>
          <div className="text-2xl font-bold text-yellow-400">{totalUsed.toFixed(1)}%</div>
        </div>
      </div>
      
      {/* Partition List */}
      <div className="space-y-3">
        {partitions.map((partition) => (
          <div 
            key={partition.id} 
            className={`bg-gray-800 rounded-lg p-4 ${partition.critical ? 'border-l-4 border-teal-500' : 'border-l-4 border-gray-700'}`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <span className={`font-bold ${partition.critical ? 'text-teal-400' : 'text-white'}`}>
                  {partition.name}
                </span>
                {partition.critical && (
                  <span className="px-2 py-0.5 text-xs bg-teal-500/20 text-teal-400 rounded">
                    CRITICAL
                  </span>
                )}
                <span className="text-xs text-gray-500">ID: {partition.id}</span>
              </div>
              <div className="text-right">
                <div className="text-xs text-gray-400">Bankruptcies</div>
                <div className={`font-mono ${partition.bankruptcy_count > 0 ? 'text-red-400' : 'text-green-400'}`}>
                  {partition.bankruptcy_count}
                </div>
              </div>
            </div>
            
            {/* Budget Bar */}
            <div className="mb-2">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-gray-400">Budget: {partition.budget_percent}%</span>
                <span className={partition.used_percent > partition.budget_percent ? 'text-red-400 font-bold' : 'text-white'}>
                  Used: {partition.used_percent.toFixed(1)}%
                </span>
              </div>
              <div className="h-3 bg-gray-900 rounded-full overflow-hidden relative">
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
                {/* Budget limit marker */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white/70"
                  style={{ left: `${Math.min(partition.budget_percent, 100)}%` }}
                  title={`Budget limit ${partition.budget_percent}%`}
                />
              </div>
            </div>
            
            {/* Over-budget warning */}
            {partition.used_percent > partition.budget_percent && (
              <div className="text-xs text-red-400 font-bold">
                ⚠ Over budget by {(partition.used_percent - partition.budget_percent).toFixed(1)}%
              </div>
            )}
          </div>
        ))}
      </div>
      
      {/* Legend */}
      <div className="mt-4 pt-4 border-t border-gray-800 flex flex-wrap gap-4 text-xs text-gray-500">
        <span className="flex items-center gap-1">
          <span className="w-3 h-3 bg-teal-500 rounded" /> Critical Partition
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-3 bg-purple-500 rounded" /> Best-Effort Partition
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-3 bg-red-500 rounded" /> Bankruptcy Event
        </span>
      </div>
    </div>
  )
}