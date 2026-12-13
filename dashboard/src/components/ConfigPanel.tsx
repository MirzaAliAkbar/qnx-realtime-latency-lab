import { useState } from 'react'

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

function NumberField({ label, value, onChange, min, max }: {
  label: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
}) {
  return (
    <div>
      <label className="block text-[11px] uppercase tracking-wider text-gray-500 mb-1">{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value))}
        className="w-full bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-100 text-sm font-mono focus:border-teal-500 transition-colors"
      />
    </div>
  )
}

export function ConfigPanel({ config, onUpdate, selectedTypes, onTypesChange }: ConfigPanelProps) {
  const [open, setOpen] = useState(false)
  const handleConfigChange = (key: string, value: any) => {
    onUpdate({ [key]: value })
  }

  const toggleType = (key: string, checked: boolean) => {
    onTypesChange(checked ? [...selectedTypes, key] : selectedTypes.filter(t => t !== key))
  }

  return (
    <div className="card p-4">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between text-left"
      >
        <span className="font-semibold text-sm text-gray-100 flex items-center gap-2">
          <span className="icon-badge bg-blue-500/15 text-blue-400">⚙️</span>
          Configuration
        </span>
        <span className="flex items-center gap-2 text-[11px] text-gray-500">
          <span className="pill border-teal-500/30 bg-teal-500/10 text-teal-400">
            {selectedTypes.length}/6 active
          </span>
          <span className={`transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
        </span>
      </button>

      {open && (
        <div className="mt-4 space-y-4">
          {/* Measurement Types */}
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-gray-500 mb-2">Active Measurements</label>
            <div className="grid grid-cols-2 gap-2">
              {LATENCY_TYPES.map(({ key, label }) => {
                const on = selectedTypes.includes(key)
                return (
                  <label
                    key={key}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                      on
                        ? 'border-teal-500/50 bg-teal-500/10 text-teal-300'
                        : 'border-gray-800 text-gray-400 hover:border-gray-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => toggleType(key, e.target.checked)}
                      className="w-3.5 h-3.5 accent-teal-500"
                    />
                    <span className="font-mono">{label}</span>
                  </label>
                )
              })}
            </div>
          </div>

          {/* Scheduling Config */}
          <div className="p-3 bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 className="font-semibold text-xs text-teal-400 mb-3 uppercase tracking-wider">Scheduling</h4>
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="Priority" min={1} max={63}
                value={config?.config?.sched_priority || 63}
                onChange={(v) => handleConfigChange('sched_priority', v)} />
              <NumberField label="Period (μs)" min={100} max={100000}
                value={(config?.config?.sched_period_ns || 1000000) / 1000}
                onChange={(v) => handleConfigChange('sched_period_ns', v * 1000)} />
              <NumberField label="CPU Affinity" min={-1}
                max={config?.cpu_count - 1 || 3}
                value={config?.config?.sched_cpu ?? -1}
                onChange={(v) => handleConfigChange('sched_cpu', v)} />
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-gray-500 mb-1">Policy</label>
                <select
                  value={config?.config?.sched_policy === 2 ? 'RR' : 'FIFO'}
                  onChange={(e) => handleConfigChange('sched_policy', e.target.value === 'FIFO' ? 1 : 2)}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-100 text-sm font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="FIFO">SCHED_FIFO</option>
                  <option value="RR">SCHED_RR</option>
                </select>
              </div>
            </div>
          </div>

          {/* Message Passing Config */}
          <div className="p-3 bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 className="font-semibold text-xs text-blue-400 mb-3 uppercase tracking-wider">Message Passing</h4>
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="Server Priority" min={1} max={63}
                value={config?.config?.msgpass_server_prio || 10}
                onChange={(v) => handleConfigChange('msgpass_server_prio', v)} />
              <NumberField label="Client Priority" min={1} max={63}
                value={config?.config?.msgpass_client_prio || 63}
                onChange={(v) => handleConfigChange('msgpass_client_prio', v)} />
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-gray-500 mb-1">Test Pulses</label>
                <select
                  value={config?.config?.msgpass_use_pulses ? '1' : '0'}
                  onChange={(e) => handleConfigChange('msgpass_use_pulses', parseInt(e.target.value))}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-100 text-sm font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="1">Yes</option>
                  <option value="0">No</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-gray-500 mb-1">Cross Partition</label>
                <select
                  value={config?.config?.msgpass_cross_partition ? '1' : '0'}
                  onChange={(e) => handleConfigChange('msgpass_cross_partition', parseInt(e.target.value))}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-100 text-sm font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="1">Yes</option>
                  <option value="0">No</option>
                </select>
              </div>
            </div>
          </div>

          {/* APS Config */}
          <div className="p-3 bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 className="font-semibold text-xs text-purple-400 mb-3 uppercase tracking-wider">Adaptive Partitioning</h4>
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="Critical Budget %" min={1} max={99}
                value={config?.config?.aps_budget_critical || 70}
                onChange={(v) => handleConfigChange('aps_budget_critical', v)} />
              <NumberField label="Best-Effort Budget %" min={1} max={99}
                value={config?.config?.aps_budget_besteffort || 30}
                onChange={(v) => handleConfigChange('aps_budget_besteffort', v)} />
            </div>
          </div>

          {/* Quick Actions */}
          <div className="flex gap-2">
            <button
              onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_RESET_STATS' })}
              className="flex-1 px-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs font-mono text-gray-200 hover:bg-gray-700 transition-colors"
            >
              Reset Stats
            </button>
            <button
              onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_INJECT_PI' })}
              className="flex-1 px-4 py-2 bg-orange-600/20 border border-orange-500/50 rounded-lg text-xs font-mono text-orange-400 hover:bg-orange-600/30 transition-colors"
            >
              Inject PI
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
