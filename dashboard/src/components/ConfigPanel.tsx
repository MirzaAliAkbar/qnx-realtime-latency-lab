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
      <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(4px, 0.3vw + 3px, 6px)'}}>{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value))}
        style={{
          width: '100%',
          fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)',
          fontFamily: 'monospace',
          padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(12px, 0.8vw + 10px, 16px)',
        }}
        className="w-full bg-gray-950 border border-gray-700 rounded-lg text-gray-100 font-mono focus:border-teal-500 transition-colors"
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

  const sectionStyle = {
    fontSize: 'clamp(10px, 0.5vw + 9px, 12px)',
    fontWeight: '600',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    marginBottom: 'clamp(8px, 0.6vw + 6px, 12px)',
  }

  return (
    <div className="card p-fluid">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between text-left"
      >
        <span style={{fontSize: 'clamp(12px, 0.7vw + 10px, 15px)', fontWeight: '600', color: '#f3f4f6'}} className="flex items-center gap-2">
          <span className="icon-badge bg-blue-500/15 text-blue-400">⚙️</span>
          Configuration
        </span>
        <span className="flex items-center gap-fluid" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af'}}>
          <span className="pill border-teal-500/30 bg-teal-500/10 text-teal-400">
            {selectedTypes.length}/6 active
          </span>
          <span className={`transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
        </span>
      </button>

      {open && (
        <div className="mt-fluid space-y-fluid">
          {/* Measurement Types */}
          <div>
            <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(6px, 0.5vw + 4px, 10px)'}}>Active Measurements</label>
            <div className="grid grid-cols-2 gap-fluid">
              {LATENCY_TYPES.map(({ key, label }) => {
                const on = selectedTypes.includes(key)
                return (
                  <label
                    key={key}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                      on
                        ? 'border-teal-500/50 bg-teal-500/10 text-teal-300'
                        : 'border-gray-800 text-gray-400 hover:border-gray-700'
                    }`}
                    style={{fontSize: 'clamp(10px, 0.5vw + 9px, 12px)'}
                  }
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
          <div className="p-fluid-sm bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 style={sectionStyle} className="text-teal-400">Scheduling</h4>
            <div className="grid grid-cols-2 gap-fluid">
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
                <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(4px, 0.3vw + 3px, 6px)'}}>Policy</label>
                <select
                  value={config?.config?.sched_policy === 2 ? 'RR' : 'FIFO'}
                  onChange={(e) => handleConfigChange('sched_policy', e.target.value === 'FIFO' ? 1 : 2)}
                  style={{
                    width: '100%',
                    fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)',
                    fontFamily: 'monospace',
                    padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(12px, 0.8vw + 10px, 16px)',
                  }}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg text-gray-100 font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="FIFO">SCHED_FIFO</option>
                  <option value="RR">SCHED_RR</option>
                </select>
              </div>
            </div>
          </div>

          {/* Message Passing Config */}
          <div className="p-fluid-sm bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 style={sectionStyle} className="text-blue-400">Message Passing</h4>
            <div className="grid grid-cols-2 gap-fluid">
              <NumberField label="Server Priority" min={1} max={63}
                value={config?.config?.msgpass_server_prio || 10}
                onChange={(v) => handleConfigChange('msgpass_server_prio', v)} />
              <NumberField label="Client Priority" min={1} max={63}
                value={config?.config?.msgpass_client_prio || 63}
                onChange={(v) => handleConfigChange('msgpass_client_prio', v)} />
              <div>
                <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(4px, 0.3vw + 3px, 6px)'}}>Test Pulses</label>
                <select
                  value={config?.config?.msgpass_use_pulses ? '1' : '0'}
                  onChange={(e) => handleConfigChange('msgpass_use_pulses', parseInt(e.target.value))}
                  style={{
                    width: '100%',
                    fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)',
                    fontFamily: 'monospace',
                    padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(12px, 0.8vw + 10px, 16px)',
                  }}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg text-gray-100 font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="1">Yes</option>
                  <option value="0">No</option>
                </select>
              </div>
              <div>
                <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(4px, 0.3vw + 3px, 6px)'}}>Cross Partition</label>
                <select
                  value={config?.config?.msgpass_cross_partition ? '1' : '0'}
                  onChange={(e) => handleConfigChange('msgpass_cross_partition', parseInt(e.target.value))}
                  style={{
                    width: '100%',
                    fontSize: 'clamp(11px, 0.5vw + 9.5px, 13px)',
                    fontFamily: 'monospace',
                    padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(12px, 0.8vw + 10px, 16px)',
                  }}
                  className="w-full bg-gray-950 border border-gray-700 rounded-lg text-gray-100 font-mono focus:border-teal-500 transition-colors"
                >
                  <option value="1">Yes</option>
                  <option value="0">No</option>
                </select>
              </div>
            </div>
          </div>

          {/* APS Config */}
          <div className="p-fluid-sm bg-gray-800/40 border border-gray-800 rounded-xl">
            <h4 style={sectionStyle} className="text-purple-400">Adaptive Partitioning</h4>
            <div className="grid grid-cols-2 gap-fluid">
              <NumberField label="Critical Budget %" min={1} max={99}
                value={config?.config?.aps_budget_critical || 70}
                onChange={(v) => handleConfigChange('aps_budget_critical', v)} />
              <NumberField label="Best-Effort Budget %" min={1} max={99}
                value={config?.config?.aps_budget_besteffort || 30}
                onChange={(v) => handleConfigChange('aps_budget_besteffort', v)} />
            </div>
          </div>

          {/* Quick Actions */}
          <div className="flex gap-fluid">
            <button
              onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_RESET_STATS' })}
              style={{
                fontSize: 'clamp(10px, 0.5vw + 9px, 12px)',
                fontFamily: 'monospace',
                padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(16px, 1vw + 14px, 24px)',
              }}
              className="flex-1 bg-gray-800 border border-gray-700 rounded-lg text-gray-200 hover:bg-gray-700 transition-colors font-mono"
            >
              Reset Stats
            </button>
            <button
              onClick={() => onUpdate({ type: 'devctl', command: 'LATENCY_DEVCTL_INJECT_PI' })}
              style={{
                fontSize: 'clamp(10px, 0.5vw + 9px, 12px)',
                fontFamily: 'monospace',
                padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(16px, 1vw + 14px, 24px)',
              }}
              className="flex-1 bg-orange-600/20 border border-orange-500/50 rounded-lg text-orange-400 hover:bg-orange-600/30 transition-colors font-mono"
            >
              Inject PI
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
