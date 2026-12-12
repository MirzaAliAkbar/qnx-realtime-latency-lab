import React from 'react'

interface ConfigPanelProps {
  config: any
  onUpdate: (config: any) => void
  selectedTypes: string[]
  onTypesChange: (types: string[]) => void
}

const LATENCY_TYPES = [
  { key: 'scheduling', label: 'Scheduling Latency' },
  { key: 'interrupt', label: 'Interrupt Latency' },
  { key: 'message_passing', label: 'Message Passing' },
  { key: 'priority_inheritance', label: 'Priority Inheritance' },
  { key: 'cross_core', label: 'Cross-Core Migration' },
  { key: 'aps_switch', label: 'APS Partition Switch' },
]

export function ConfigPanel({ config, onUpdate, selectedTypes, onTypesChange }: ConfigPanelProps) {
  const handleConfigChange = (key: string, value: any) => {
    onUpdate({ [key]: value })
  }
  
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
      <h3 className="font-bold text-lg mb-4 flex items-center gap-2">
        <span className="w-8 h-8 bg-blue-500/20 rounded flex items-center justify-center">⚙️</span>
        Configuration
      </h3>
      
      {/* Measurement Types */}
      <div className="mb-6">
        <label className="block text-sm text-gray-400 mb-2">Active Measurements</label>
        <div className="grid grid-cols-2 gap-2">
          {LATENCY_TYPES.map(({ key, label }) => (
            <label 
              key={key} 
              className={`flex items-center gap-2 px-3 py-2 rounded border transition-colors ${
                selectedTypes.includes(key)
                  ? 'border-teal-500 bg-teal-500/10 text-teal-400'
                  : 'border-gray-700 text-gray-400 hover:border-gray-600'
              }`}
            >
              <input
                type="checkbox"
                checked={selectedTypes.includes(key)}
                onChange={(e) => {
                  if (e.target.checked) {
                    onTypesChange([...selectedTypes, key])
                  } else {
                    onTypesChange(selectedTypes.filter(t => t !== key))
                  }
                }}
                className="w-4 h-4 text-teal-500 border-gray-600 rounded focus:ring-teal-500"
              />
              <span className="text-sm font-mono">{label}</span>
            </label>
          ))}
        </div>
      </div>
      
      {/* Scheduling Config */}
      <div className="mb-6 p-4 bg-gray-800 rounded-lg">
        <h4 className="font-bold text-teal-400 mb-3">Scheduling Latency</h4>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">Priority</label>
            <input
              type="number"
              min="1"
              max="63"
              value={config?.config?.sched_priority || 63}
              onChange={(e) => handleConfigChange('sched_priority', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Period (μs)</label>
            <input
              type="number"
              min="100"
              max="100000"
              value={(config?.config?.sched_period_ns || 1000000) / 1000}
              onChange={(e) => handleConfigChange('sched_period_ns', parseInt(e.target.value) * 1000)}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">CPU Affinity</label>
            <input
              type="number"
              min="-1"
              max={config?.cpu_count - 1 || 3}
              value={config?.config?.sched_cpu || -1}
              onChange={(e) => handleConfigChange('sched_cpu', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Policy</label>
            <select
              value={config?.config?.sched_policy === 1 ? 'FIFO' : 'RR'}
              onChange={(e) => handleConfigChange('sched_policy', e.target.value === 'FIFO' ? 1 : 2)}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            >
              <option value="1">SCHED_FIFO</option>
              <option value="2">SCHED_RR</option>
            </select>
          </div>
        </div>
      </div>
      
      {/* Message Passing Config */}
      <div className="mb-6 p-4 bg-gray-800 rounded-lg">
        <h4 className="font-bold text-blue-400 mb-3">Message Passing</h4>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">Server Priority</label>
            <input
              type="number"
              min="1"
              max="63"
              value={config?.config?.msgpass_server_prio || 10}
              onChange={(e) => handleConfigChange('msgpass_server_prio', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Client Priority</label>
            <input
              type="number"
              min="1"
              max="63"
              value={config?.config?.msgpass_client_prio || 63}
              onChange={(e) => handleConfigChange('msgpass_client_prio', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Test Pulses</label>
            <select
              value={config?.config?.msgpass_use_pulses ? '1' : '0'}
              onChange={(e) => handleConfigChange('msgpass_use_pulses', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            >
              <option value="1">Yes</option>
              <option value="0">No</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Cross Partition</label>
            <select
              value={config?.config?.msgpass_cross_partition ? '1' : '0'}
              onChange={(e) => handleConfigChange('msgpass_cross_partition', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            >
              <option value="1">Yes</option>
              <option value="0">No</option>
            </select>
          </div>
        </div>
      </div>
      
      {/* APS Config */}
      <div className="mb-6 p-4 bg-gray-800 rounded-lg">
        <h4 className="font-bold text-purple-400 mb-3">Adaptive Partitioning</h4>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">Critical Budget %</label>
            <input
              type="number"
              min="1"
              max="99"
              value={config?.config?.aps_budget_critical || 70}
              onChange={(e) => handleConfigChange('aps_budget_critical', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Best-Effort Budget %</label>
            <input
              type="number"
              min="1"
              max="99"
              value={config?.config?.aps_budget_besteffort || 30}
              onChange={(e) => handleConfigChange('aps_budget_besteffort', parseInt(e.target.value))}
              className="w-full bg-gray-900 border border-gray-700 rounded px-2 py-1 text-white text-sm font-mono focus:border-teal-500"
            />
          </div>
        </div>
      </div>
      
      {/* Quick Actions */}
      <div className="flex gap-2">
        <button
          onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_RESET_STATS' })}
          className="flex-1 px-4 py-2 bg-gray-800 border border-gray-700 rounded text-sm font-mono hover:bg-gray-700 transition-colors"
        >
          Reset Stats
        </button>
        <button
          onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_INJECT_PI' })}
          className="flex-1 px-4 py-2 bg-orange-600/20 border border-orange-500 rounded text-sm font-mono text-orange-400 hover:bg-orange-600/30 transition-colors"
        >
          Inject PI
        </button>
      </div>
    </div>
  )
}