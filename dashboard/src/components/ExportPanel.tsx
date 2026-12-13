import { useState } from 'react'

interface ExportPanelProps {
  data: any
}

function formatNs(ns: number): string {
  if (ns < 1000) return `${ns.toFixed(1)} ns`
  if (ns < 1000000) return `${(ns / 1000).toFixed(2)} μs`
  return `${(ns / 1000000).toFixed(2)} ms`
}

export function ExportPanel({ data }: ExportPanelProps) {
  const [exportFormat, setExportFormat] = useState<'json' | 'csv' | 'markdown'>('json')
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)

  const generateJSON = () => JSON.stringify(data, null, 2)

  const generateCSV = () => {
    const rows = [
      ['Metric', 'Count', 'Min (ns)', 'Max (ns)', 'Mean (ns)', 'StdDev (ns)', 'P50 (ns)', 'P99 (ns)', 'P999 (ns)'],
    ]
    if (data.latency) {
      Object.entries(data.latency).forEach(([key, stats]: [string, any]) => {
        if (stats.count > 0) {
          rows.push([
            key,
            stats.count.toString(),
            stats.min_ns.toString(),
            stats.max_ns.toString(),
            stats.mean_ns.toFixed(3),
            stats.stddev_ns.toFixed(3),
            stats.p50_ns.toString(),
            stats.p99_ns.toString(),
            stats.p999_ns.toString(),
          ])
        }
      })
    }
    return rows.map(r => r.join(',')).join('\n')
  }

  const generateMarkdown = () => {
    let md = `# QNX Latency Lab - Measurement Report\n\n`
    md += `**Generated**: ${new Date().toISOString()}\n`
    md += `**Elapsed**: ${formatNs(data.elapsed_ns || 0)}\n`
    md += `**CPU Cores**: ${data.cpu_count || 0}\n`
    md += `**Clock Frequency**: ${data.cycles_per_sec?.toLocaleString() || 0} Hz\n\n`
    md += `## Latency Measurements\n\n`
    md += `| Metric | Count | Min | Max | Mean | StdDev | P50 | P99 | P999 |\n`
    md += `|--------|-------|-----|-----|------|--------|-----|-----|------|\n`
    if (data.latency) {
      Object.entries(data.latency).forEach(([key, stats]: [string, any]) => {
        if (stats.count > 0) {
          md += `| ${key} | ${stats.count} | ${formatNs(stats.min_ns)} | ${formatNs(stats.max_ns)} | ${formatNs(stats.mean_ns)} | ${formatNs(stats.stddev_ns)} | ${formatNs(stats.p50_ns)} | ${formatNs(stats.p99_ns)} | ${formatNs(stats.p999_ns)} |\n`
        }
      })
    }
    md += `\n## APS Partitions\n\n`
    md += `| Partition | Budget % | Used % | Bankruptcies | Critical |\n`
    md += `|-----------|----------|--------|--------------|----------|\n`
    if (data.aps?.partitions) {
      data.aps.partitions.forEach((p: any) => {
        md += `| ${p.name} | ${p.budget_percent} | ${p.used_percent.toFixed(1)} | ${p.bankruptcy_count} | ${p.critical ? 'Yes' : 'No'} |\n`
      })
    }
    md += `\n## Message Passing Benchmark\n\n`
    md += `| Payload | MsgSend/Reply P50 | MsgSend/Reply P99 | Pulse P50 | Cross-Partition |\n`
    md += `|---------|-------------------|-------------------|-----------|-----------------|\n`
    if (data.msgpass?.results) {
      data.msgpass.results.forEach((r: any) => {
        md += `| ${r.payload_size}B | ${formatNs(r.msg_send_recv_p50)} | ${formatNs(r.msg_send_recv_p99)} | ${formatNs(r.pulse_p50)} | ${r.cross_partition ? 'Yes' : 'No'} |\n`
      })
    }
    return md
  }

  const getExportData = () => {
    switch (exportFormat) {
      case 'json': return generateJSON()
      case 'csv': return generateCSV()
      case 'markdown': return generateMarkdown()
    }
  }

  const getMimeType = () => {
    switch (exportFormat) {
      case 'json': return 'application/json'
      case 'csv': return 'text/csv'
      case 'markdown': return 'text/markdown'
    }
  }

  const getExtension = () => {
    switch (exportFormat) {
      case 'json': return 'json'
      case 'csv': return 'csv'
      case 'markdown': return 'md'
    }
  }

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(getExportData() ?? '')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (e) {
      console.error('Failed to copy:', e)
    }
  }

  const downloadFile = () => {
    const exportData = getExportData()
    if (!exportData) return
    const blob = new Blob([exportData], { type: getMimeType() })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `qnx-latency-report-${Date.now()}.${getExtension()}`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="card p-fluid">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between text-left"
      >
        <span style={{fontSize: 'clamp(12px, 0.7vw + 10px, 15px)', fontWeight: '600', color: '#f3f4f6'}} className="flex items-center gap-2">
          <span className="icon-badge bg-green-500/15 text-green-400">📤</span>
          Export Results
        </span>
        <span className="flex items-center gap-fluid" style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af'}}>
          <span className="pill border-gray-700 bg-gray-800/60 text-gray-400">{exportFormat.toUpperCase()}</span>
          <span className={`transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
        </span>
      </button>

      {open && (
        <div className="mt-fluid space-y-fluid">
          <div>
            <label style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 'clamp(6px, 0.5vw + 4px, 10px)'}}>Format</label>
            <div className="flex flex-wrap gap-fluid">
              {(['json', 'csv', 'markdown'] as const).map(fmt => (
                <button
                  key={fmt}
                  onClick={() => setExportFormat(fmt)}
                  style={{fontSize: 'clamp(10px, 0.5vw + 9px, 12px)', fontFamily: 'monospace', padding: 'clamp(8px, 0.5vw + 6px, 12px) clamp(12px, 0.8vw + 10px, 16px)'}}
                  className={`rounded-lg font-mono transition-colors ${
                    exportFormat === fmt
                      ? 'bg-teal-500 text-gray-950 font-semibold'
                      : 'bg-gray-800/60 border border-gray-700 text-gray-400 hover:bg-gray-700'
                  }`}
                >
                  {fmt.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-fluid">
            <button
              onClick={copyToClipboard}
              style={{
                fontSize: 'clamp(10px, 0.5vw + 9px, 12px)',
                fontFamily: 'monospace',
                padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(16px, 1vw + 14px, 24px)',
              }}
              className="flex-1 bg-teal-600 hover:bg-teal-700 rounded-lg text-white transition-colors font-mono"
            >
              {copied ? '✓ Copied!' : 'Copy to Clipboard'}
            </button>
            <button
              onClick={downloadFile}
              style={{
                fontSize: 'clamp(10px, 0.5vw + 9px, 12px)',
                fontFamily: 'monospace',
                padding: 'clamp(10px, 0.6vw + 8px, 14px) clamp(16px, 1vw + 14px, 24px)',
              }}
              className="flex-1 bg-gray-800 border border-gray-700 rounded-lg text-gray-200 hover:bg-gray-700 transition-colors font-mono"
            >
              Download File
            </button>
          </div>

          {/* Preview */}
          <div className="p-fluid-sm bg-gray-950 border border-gray-800 rounded-lg max-h-40 overflow-auto">
            <pre style={{fontSize: 'clamp(9px, 0.5vw + 8px, 11px)', color: '#9ca3af', fontFamily: 'monospace', whiteSpace: 'pre-wrap'}}>
              {getExportData()?.slice(0, 2000)}{(getExportData()?.length ?? 0) > 2000 ? '…' : ''}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}
