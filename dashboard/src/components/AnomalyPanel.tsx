import { useMemo } from 'react'
import {
  diagnose,
  formatNs,
  formatPct,
  ANOMALY_SIGMA,
  BASELINE_WINDOW,
  LEVEL_SMOOTH,
  type MetricDiagnosis,
  type Severity,
} from '../lib/diagnostics'

interface AnomalyPanelProps {
  /** Rolling `mean_ns` series per latency metric, oldest → newest. */
  history: Record<string, number[]>
  labels: Record<string, string>
}

/** Colour treatment per verdict, kept in one place so all rows agree. */
const SEVERITY_STYLE: Record<Severity, { chip: string; text: string; bar: string; dot: string }> = {
  anomaly: {
    chip: 'border-red-500/50 bg-red-500/10 text-red-300',
    text: 'text-red-400',
    bar: 'bg-red-500',
    dot: 'bg-red-500',
  },
  watch: {
    chip: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-300',
    text: 'text-yellow-400',
    bar: 'bg-yellow-500',
    dot: 'bg-yellow-500',
  },
  ok: {
    chip: 'border-green-500/40 bg-green-500/10 text-green-300',
    text: 'text-green-400',
    bar: 'bg-teal-500',
    dot: 'bg-green-500',
  },
}

function HealthRing({ health, severity }: { health: number; severity: Severity }) {
  const style = SEVERITY_STYLE[severity]
  return (
    <div className="flex items-center gap-fluid">
      <div className="relative shrink-0" style={{ width: 46, height: 46 }}>
        <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
          <circle cx="18" cy="18" r="15.5" fill="none" stroke="#1f2937" strokeWidth="4" />
          <circle
            cx="18"
            cy="18"
            r="15.5"
            fill="none"
            className={style.text}
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${(health / 100) * 97.4} 97.4`}
          />
        </svg>
        <span
          className="absolute inset-0 flex items-center justify-center font-bold text-gray-100"
          style={{ fontSize: 'clamp(11px, 0.6vw + 8px, 14px)' }}
        >
          {health}
        </span>
      </div>
      <div className="min-w-0">
        <div className="stat-label">Telemetry health</div>
        <div
          className={`font-semibold ${style.text}`}
          style={{ fontSize: 'clamp(11px, 0.55vw + 9px, 13px)' }}
        >
          {severity === 'anomaly' ? 'Anomaly detected' : severity === 'watch' ? 'Drift watch' : 'All metrics nominal'}
        </div>
      </div>
    </div>
  )
}

function MetricRow({ m }: { m: MetricDiagnosis }) {
  const style = SEVERITY_STYLE[m.severity]
  // Bar length is the deviation in sigmas, capped at the threshold so the row
  // does not imply more precision than the statistic has.
  const width = Math.min(100, (Math.abs(m.deviation) / ANOMALY_SIGMA) * 100)

  return (
    <div className="flex items-center gap-fluid" title={m.message}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
      <span
        className="text-gray-400 truncate flex-1 min-w-0"
        style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)' }}
      >
        {m.label}
      </span>
      <div className="h-1 rounded-full bg-gray-800 overflow-hidden shrink-0" style={{ width: 42 }}>
        <div className={`h-full ${style.bar}`} style={{ width: `${width}%` }} />
      </div>
      <span
        className={`font-mono tabular-nums text-right shrink-0 ${m.severity === 'ok' ? 'text-gray-500' : style.text}`}
        style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)', width: 46 }}
      >
        {m.deviation >= 0 ? '+' : '−'}{Math.abs(m.deviation).toFixed(1)}σ
      </span>
      <span
        className="font-mono tabular-nums text-right text-gray-500 shrink-0 hidden sm:block"
        style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)', width: 54 }}
      >
        {formatNs(m.level)}
      </span>
    </div>
  )
}

/**
 * AI Telemetry Diagnostics.
 *
 * Runs the robust baseline detector over the same rolling series the charts
 * are drawn from, so every badge on this panel is a statement about the frames
 * currently on screen — nothing is simulated or pre-computed.
 */
export function AnomalyPanel({ history, labels }: AnomalyPanelProps) {
  const report = useMemo(
    () =>
      diagnose(
        Object.entries(history).map(([key, series]) => ({
          key,
          label: labels[key] ?? key,
          series,
        }))
      ),
    [history, labels]
  )

  const style = SEVERITY_STYLE[report.severity]
  const headline = report.headline
  const worst = [...report.metrics].sort(
    (a, b) => Math.abs(b.deviation) - Math.abs(a.deviation)
  )

  return (
    <div className="card p-fluid-sm">
      <div className="flex items-center justify-between gap-fluid mb-fluid">
        <div className="flex items-center gap-2 min-w-0">
          <span className="icon-badge bg-teal-500/15 text-teal-400">🧠</span>
          <div className="min-w-0">
            <div
              className="font-semibold text-gray-100 leading-tight truncate"
              style={{ fontSize: 'clamp(11px, 0.55vw + 9px, 14px)' }}
            >
              AI Telemetry Diagnostics
            </div>
            <div
              className="text-gray-500 truncate"
              style={{ fontSize: 'clamp(8px, 0.4vw + 7px, 10px)' }}
            >
              Median/MAD baseline · {BASELINE_WINDOW}-round window · {ANOMALY_SIGMA}σ flag
            </div>
          </div>
        </div>
        <span className={`pill shrink-0 ${style.chip}`}>
          {report.severity === 'anomaly' ? '⚠ ANOMALY' : report.severity === 'watch' ? '◐ WATCH' : '✓ NOMINAL'}
        </span>
      </div>

      <div className="flex items-center justify-between gap-fluid mb-fluid">
        <HealthRing health={report.health} severity={report.severity} />
        <div className="text-right min-w-0">
          <div className="stat-label">Flagged</div>
          <div
            className={`font-mono font-semibold ${report.anomalies.length ? 'text-red-400' : 'text-gray-300'}`}
            style={{ fontSize: 'clamp(12px, 0.7vw + 9px, 16px)' }}
          >
            {report.anomalies.length}/{report.metrics.length}
          </div>
        </div>
      </div>

      {/* Verdict banner: the actual finding, or the healthy state. */}
      {!report.calibrated ? (
        <div
          className="rounded-lg border border-gray-800 bg-gray-800/40 px-2 py-1.5 text-gray-400 mb-fluid"
          style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)' }}
        >
          Learning baseline from live frames — verdicts start after{' '}
          {BASELINE_WINDOW + LEVEL_SMOOTH} rounds.
        </div>
      ) : headline ? (
        <div
          className={`rounded-lg border px-2 py-1.5 mb-fluid ${SEVERITY_STYLE[headline.severity].chip}`}
          style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)' }}
        >
          <span className="font-semibold">
            {headline.severity === 'anomaly' ? '⚠ Anomaly: ' : '◐ Watch: '}
          </span>
          {headline.label} drifted {formatPct(headline.driftPct)} to {formatNs(headline.level)}{' '}
          <span className="opacity-70">
            (baseline {formatNs(headline.baseline)}, {Math.abs(headline.deviation).toFixed(1)}σ)
          </span>
        </div>
      ) : (
        <div
          className="rounded-lg border border-green-500/30 bg-green-500/5 px-2 py-1.5 text-green-300 mb-fluid"
          style={{ fontSize: 'clamp(9px, 0.45vw + 7.5px, 11px)' }}
        >
          ✓ No metric is more than {ANOMALY_SIGMA}σ from its rolling baseline. Distribution
          matches the {BASELINE_WINDOW}-round reference.
        </div>
      )}

      <div className="space-y-fluid">
        {worst.map(m => (
          <MetricRow key={m.key} m={m} />
        ))}
      </div>
    </div>
  )
}
