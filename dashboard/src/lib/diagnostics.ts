/**
 * AI Telemetry Diagnostics — robust statistical anomaly detection.
 *
 * This module is pure and dependency-free so the exact same code path runs on
 * live QNX target frames and on replayed frames. It never invents values:
 * every flag it emits is derived from the measured `mean_ns` series that the
 * dashboard already receives over the WebSocket.
 *
 * Two properties make the verdict trustworthy on real, noisy latency data:
 *
 *  1. Median + MAD, not mean + stddev. A single large excursion inflates the
 *     mean and the standard deviation of the very window meant to judge it, so
 *     a classic z-score quietly hides spikes. Median and median-absolute-
 *     deviation have a 50% breakdown point, so the baseline survives outliers.
 *
 *  2. No overlap between the judged points and the baseline window. The level
 *     under test is the mean of the last LEVEL_SMOOTH rounds; the baseline is
 *     the window that ends LEVEL_SMOOTH rounds before the current one. No
 *     sample can contribute to both sides of the comparison, which would
 *     otherwise make a sustained shift erase its own evidence.
 *
 * On top of that, a verdict must hold for CONFIRM_ROUNDS consecutive rounds.
 * Real latency series oscillate several sigma round to round; requiring
 * persistence separates a genuine regression from ordinary jitter.
 *
 * Confirmation is evaluated from the series alone rather than from a counter
 * kept across renders. `evaluateAt` re-scores an earlier index against its own
 * non-overlapping baseline, so an anomaly is only reported when the same test
 * independently agrees on the previous rounds too. That keeps the detector a
 * pure function of the data — no hidden state to drift out of sync with the
 * frames on screen.
 */

/** Rounds of history used for the baseline median/MAD. */
export const BASELINE_WINDOW = 20

/** Rounds averaged to form the level currently under test. */
export const LEVEL_SMOOTH = 5

/** Robust sigma threshold for an anomaly verdict. */
export const ANOMALY_SIGMA = 4

/** Robust sigma threshold for a "watch" verdict. */
export const WATCH_SIGMA = 2.5

/** Consecutive breaching rounds before an anomaly is reported. */
export const CONFIRM_ROUNDS = 2

/** MAD → sigma consistency constant for normally distributed data. */
export const MAD_SCALE = 1.4826

export type Severity = 'ok' | 'watch' | 'anomaly'

export interface MetricDiagnosis {
  key: string
  label: string
  /** Current smoothed level under test (ns). */
  level: number
  /** Robust baseline median of the comparison window (ns). */
  baseline: number
  /** Robust sigma of the comparison window (ns). */
  sigma: number
  /** Signed distance of `level` from `baseline`, in robust sigmas. */
  deviation: number
  /** Percent change of `level` vs `baseline`. */
  driftPct: number
  severity: Severity
  /** Human-readable, data-derived explanation. */
  message: string
  samples: number
  /** False while the series is still too short to judge. */
  ready: boolean
  /** True when the breach has held for CONFIRM_ROUNDS rounds. */
  confirmed: boolean
}

export interface DiagnosticReport {
  metrics: MetricDiagnosis[]
  anomalies: MetricDiagnosis[]
  watches: MetricDiagnosis[]
  /** 0–100 health score, computed from live verdicts only. */
  health: number
  severity: Severity
  /** False until every metric has a full baseline window. */
  calibrated: boolean
  /** The most significant verdict, or null when everything is in band. */
  headline: MetricDiagnosis | null
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0
  let sum = 0
  for (const x of xs) sum += x
  return sum / xs.length
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Median absolute deviation from the median (unnormalised). */
export function mad(xs: number[]): number {
  if (xs.length === 0) return 0
  const m = median(xs)
  return median(xs.map(x => Math.abs(x - m)))
}

export function formatNs(ns: number): string {
  if (ns < 1000) return `${ns.toFixed(0)} ns`
  if (ns < 1_000_000) return `${(ns / 1000).toFixed(2)} μs`
  return `${(ns / 1_000_000).toFixed(2)} ms`
}

export function formatPct(p: number): string {
  const sign = p >= 0 ? '+' : '−'
  return `${sign}${Math.abs(p).toFixed(1)}%`
}

function capitalise(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s
}

/**
 * Score one index of a series against its own non-overlapping baseline.
 *
 * `index` is the last round judged. The level is the mean of the
 * LEVEL_SMOOTH rounds ending at `index`; the baseline is the
 * BASELINE_WINDOW rounds immediately before that block. Returns null when
 * there is not yet enough history to score this index.
 */
function evaluateAt(
  series: number[],
  index: number
): { level: number; base: number; sigma: number; deviation: number } | null {
  const levelEnd = index + 1
  const levelStart = levelEnd - LEVEL_SMOOTH
  const baseEnd = levelStart
  const baseStart = baseEnd - BASELINE_WINDOW
  if (baseStart < 0) return null

  const level = mean(series.slice(levelStart, levelEnd))
  const window = series.slice(baseStart, baseEnd)
  const base = median(window)
  const sigma = mad(window) * MAD_SCALE
  if (sigma <= 0) return { level, base, sigma: 0, deviation: 0 }
  return { level, base, sigma, deviation: (level - base) / sigma }
}

/** True when the given index breaches the anomaly threshold. */
function breaches(series: number[], index: number): boolean {
  const s = evaluateAt(series, index)
  return !!s && s.sigma > 0 && Math.abs(s.deviation) >= ANOMALY_SIGMA
}

/**
 * One round of detection over a full metric history.
 *
 * `series` is ordered oldest → newest and ends with the current round, so the
 * caller only has to append the newest measured mean and re-run this.
 *
 * A breach is only promoted to `anomaly` when the preceding rounds breach by
 * the same test, which is what keeps ordinary round-to-round jitter out of the
 * anomaly list.
 */
export function diagnoseSeries(
  key: string,
  label: string,
  series: number[]
): MetricDiagnosis {
  const last = series.length - 1
  const level = mean(series.slice(-LEVEL_SMOOTH))
  const base: MetricDiagnosis = {
    key,
    label,
    level,
    baseline: level,
    sigma: 0,
    deviation: 0,
    driftPct: 0,
    severity: 'ok',
    message: '',
    samples: series.length,
    ready: false,
    confirmed: false,
  }

  const scored = last >= LEVEL_SMOOTH ? evaluateAt(series, last) : null
  if (!scored) {
    const need = Math.max(0, BASELINE_WINDOW + LEVEL_SMOOTH - series.length)
    return {
      ...base,
      message: `Learning baseline — ${need} more round${need === 1 ? '' : 's'}`,
    }
  }

  const { base: med, sigma, deviation } = scored
  const driftPct = med > 0 ? ((level - med) / med) * 100 : 0
  const direction = level >= med ? 'above' : 'below'

  if (sigma <= 0) {
    // A perfectly flat baseline has no scale; only report a hard change.
    const moved = Math.abs(level - med)
    const flat = moved <= Math.max(med * 0.02, 1)
    return {
      ...base,
      baseline: med,
      ready: true,
      severity: flat ? 'ok' : 'watch',
      message: flat
        ? `Holding at ${formatNs(level)}`
        : `Level moved to ${formatNs(level)} from a flat ${formatNs(med)} baseline`,
    }
  }

  // Confirmation: the previous CONFIRM_ROUNDS - 1 rounds must also breach, so
  // a single odd round can never be reported as an anomaly.
  let streak = 1
  for (let back = 1; back < CONFIRM_ROUNDS; back++) {
    if (breaches(series, last - back)) streak++
    else break
  }
  const confirmed = streak >= CONFIRM_ROUNDS
  const raising = deviation > 0

  let severity: Severity = 'ok'
  let message = `Holding ${Math.abs(deviation).toFixed(1)}σ ${direction} baseline`

  if (Math.abs(deviation) >= ANOMALY_SIGMA) {
    if (!raising) {
      // Latency well below its own baseline is an improvement, not a fault.
      // It is worth surfacing, but it must never wear the red anomaly badge.
      severity = 'ok'
      message = `${capitalise(label)} ${formatPct(driftPct)} ${direction} baseline — better than the ${BASELINE_WINDOW}-round reference`
    } else if (confirmed) {
      severity = 'anomaly'
      message = `${capitalise(label)} ${formatPct(driftPct)} ${direction} baseline — ${formatNs(level)} vs ${formatNs(med)}, ${Math.abs(deviation).toFixed(1)}σ held for ${streak} rounds`
    } else {
      severity = 'watch'
      message = `${capitalise(label)} ${formatPct(driftPct)} ${direction} baseline — ${Math.abs(deviation).toFixed(1)}σ, confirming`
    }
  } else if (Math.abs(deviation) >= WATCH_SIGMA) {
    severity = 'watch'
    message = `${capitalise(label)} trending ${raising ? 'above' : 'below'} baseline — ${Math.abs(deviation).toFixed(1)}σ`
  }

  return {
    ...base,
    baseline: med,
    sigma,
    deviation,
    driftPct,
    severity,
    message,
    ready: true,
    confirmed,
  }
}

/**
 * Run detection over every metric series.
 *
 * The detector is a pure function of the frame history, so every render
 * recomputes the same verdicts from the same numbers. Nothing is carried
 * across frames, so the panel can never show a conclusion the data on screen
 * does not support.
 */
export function diagnose(
  entries: Array<{ key: string; label: string; series: number[] }>
): DiagnosticReport {
  const metrics = entries.map(e => diagnoseSeries(e.key, e.label, e.series))


  const anomalies = metrics.filter(m => m.severity === 'anomaly')
  const watches = metrics.filter(m => m.severity === 'watch')

  const health = Math.max(
    0,
    Math.min(100, 100 - anomalies.length * 20 - watches.length * 6)
  )

  const severity: Severity =
    anomalies.length > 0 ? 'anomaly' : watches.length > 0 ? 'watch' : 'ok'

  // Rank rising drift ahead of falling drift: a regression is the finding a
  // reviewer needs first, and a faster metric should never headline over a
  // slower one.
  const headline =
    [...anomalies, ...watches].sort((a, b) => {
      const aUp = a.deviation > 0 ? 1 : 0
      const bUp = b.deviation > 0 ? 1 : 0
      return bUp - aUp || Math.abs(b.deviation) - Math.abs(a.deviation)
    })[0] ?? null

  return {
    metrics,
    anomalies,
    watches,
    health,
    severity,
    calibrated: metrics.every(m => m.ready),
    headline,
  }
}
