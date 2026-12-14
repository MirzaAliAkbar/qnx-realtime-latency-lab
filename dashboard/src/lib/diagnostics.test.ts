/**
 * Regression tests for the AI Telemetry Diagnostics detector.
 *
 * These assert the three properties the demo actually relies on:
 *
 *   1. A steady series is never flagged — no false positives on healthy data.
 *   2. The real Priority Inheritance drift shipped in
 *      `demo-video/data/real_frames.json` is detected, at the round and the
 *      magnitude the dashboard panel shows on screen.
 *   3. A single isolated excursion is downgraded to `watch`, never `anomaly`,
 *      which is what keeps ordinary jitter out of the red badge.
 *
 * The numbers in test 2 are read from the shipped frame file rather than
 * hard-coded, so the assertion stays honest if the dataset is re-measured.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  ANOMALY_SIGMA,
  BASELINE_WINDOW,
  LEVEL_SMOOTH,
  diagnose,
  diagnoseSeries,
} from './diagnostics'

interface Frame {
  latency: Record<string, { mean_ns: number }>
}

const FRAMES_PATH = fileURLToPath(
  new URL('../../../demo-video/data/real_frames.json', import.meta.url)
)

function loadSeries(metric: string): number[] {
  const raw = JSON.parse(readFileSync(FRAMES_PATH, 'utf8')) as
    | { frames: Frame[] }
    | Frame[]
  const frames = Array.isArray(raw) ? raw : raw.frames
  return frames.map(f => f.latency[metric].mean_ns)
}

/** Score the whole series and return one diagnosis per round. */
function scoreAll(series: number[], label = 'Priority Inheritance') {
  return series.map((_, i) =>
    diagnoseSeries('priority_inheritance', label, series.slice(0, i + 1))
  )
}

const PI_SERIES = loadSeries('priority_inheritance')

describe('diagnoseSeries — healthy data', () => {
  it('returns ok for a flat series once the baseline is established', () => {
    const flat = Array.from({ length: 40 }, () => 1_000)

    const diagnosis = diagnoseSeries('scheduling', 'Scheduling', flat)

    expect(diagnosis.ready).toBe(true)
    expect(diagnosis.severity).toBe('ok')
    expect(diagnosis.confirmed).toBe(false)
    expect(diagnosis.deviation).toBe(0)
  })

  it('reports not-ready while the series is still learning its baseline', () => {
    const short = Array.from({ length: BASELINE_WINDOW + LEVEL_SMOOTH - 1 }, () => 1_000)

    const diagnosis = diagnoseSeries('scheduling', 'Scheduling', short)

    expect(diagnosis.ready).toBe(false)
    expect(diagnosis.message).toMatch(/Learning baseline/)
  })
})

describe('diagnoseSeries — the real QNX replay', () => {
  it('detects the Priority Inheritance drift as a confirmed ~4.3σ anomaly at round 38', () => {
    const scored = scoreAll(PI_SERIES)

    const firstAnomaly = scored.findIndex(d => d.severity === 'anomaly')

    expect(firstAnomaly).toBe(38)

    const at38 = scored[38]
    expect(at38.severity).toBe('anomaly')
    expect(at38.confirmed).toBe(true)
    expect(at38.deviation).toBeGreaterThan(ANOMALY_SIGMA)
    // 4.3σ to one decimal, as rendered in the panel.
    expect(at38.deviation.toFixed(1)).toBe('4.3')
    expect(at38.message).toMatch(/Priority Inheritance/)
    expect(at38.message).toMatch(/above baseline/)
  })

  it('holds the anomaly through round 49 and clears it at round 50', () => {
    const scored = scoreAll(PI_SERIES)

    const anomalousRounds = scored
      .map((d, i) => (d.severity === 'anomaly' ? i : -1))
      .filter(i => i >= 0)

    expect(anomalousRounds[0]).toBe(38)
    expect(anomalousRounds[anomalousRounds.length - 1]).toBe(49)
    expect(scored[50].severity).not.toBe('anomaly')
  })
})

describe('diagnoseSeries — isolated excursions', () => {
  it('downgrades a single isolated spike to watch, not anomaly', () => {
    // A jittery but healthy series: the baseline must have a real, non-zero
    // scale, otherwise the flat-baseline branch short-circuits the test.
    const steady = Array.from({ length: 40 }, (_, i) => 1_000 + (i % 2 ? 20 : -20))
    const spiked = [...steady, 5_000]

    const diagnosis = diagnoseSeries('interrupt', 'Interrupt', spiked)

    expect(diagnosis.deviation).toBeGreaterThan(ANOMALY_SIGMA)
    expect(diagnosis.confirmed).toBe(false)
    expect(diagnosis.severity).toBe('watch')
    expect(diagnosis.message).toMatch(/confirming/)
  })
})

describe('diagnose — report assembly', () => {
  it('never wears the anomaly badge for a metric that improved', () => {
    const slow = Array.from({ length: 40 }, (_, i) => 5_000 + (i % 2 ? 40 : -40))
    const fast = Array.from({ length: 5 }, (_, i) => 1_000 + (i % 2 ? 20 : -20))

    const report = diagnose([
      { key: 'interrupt', label: 'Interrupt', series: [...slow, ...fast] },
    ])

    expect(report.anomalies).toHaveLength(0)
    expect(report.headline?.severity ?? 'ok').not.toBe('anomaly')
    expect(report.metrics[0].severity).toBe('ok')
    expect(report.metrics[0].message).toMatch(/better than/)
  })
})
