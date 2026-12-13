// Proves the fixed proxy broadcasts each NEW measurement round exactly once,
// i.e. it never rebroadcasts a stale frame (the bug that made the dashboard
// appear frozen / plateaued).  Collects frames for ~16 s and reports arrival
// cadence + duplicate analysis.
import WebSocket from 'ws'

const ws = new WebSocket('ws://127.0.0.1:9000')
const rows = []          // { t, key, sched, interrupt, msgp }
const t0 = Date.now()

const key = (m) =>
  `${m.timestamp_ns ?? ''}:${m.latency?.scheduling?.mean_ns}:` +
  `${m.latency?.interrupt?.mean_ns}:${m.msgpass?.results?.[0]?.msg_send_recv_p50}`

let configSeen = false
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'config') {
    configSeen = true
    console.log(`config: source=${m.source} simulated=${m.simulated}`)
    return
  }
  rows.push({
    t: Date.now() - t0,
    key: key(m),
    sched: m.latency?.scheduling?.mean_ns,
    interrupt: m.latency?.interrupt?.mean_ns,
    msgp: m.msgpass?.results?.[0]?.msg_send_recv_p50,
    sim: m.simulated,
    src: m.source,
  })
})

function report() {
  console.log(`\nreceived ${rows.length} frames over ${Date.now() - t0}ms`)
  const deltas = rows.slice(1).map((r, i) => r.t - rows[i].t)
  const keys = rows.map((r) => r.key)
  const consecutiveDupes = keys.filter((k, i) => i > 0 && k === keys[i - 1]).length
  const distinct = new Set(keys).size
  const anySim = rows.some((r) => r.sim !== false)
  const srcs = [...new Set(rows.map((r) => r.src))]

  console.log('arrival deltas (ms):', deltas.join(', '))
  console.log(`distinct round keys: ${distinct}/${rows.length}`)
  console.log(`consecutive duplicate frames (rebroadcasts): ${consecutiveDupes}`)
  console.log(`any simulated? ${anySim}   sources: ${srcs.join(',')}`)
  console.log(`sched mean sequence: ${rows.map((r) => r.sched).join(', ')}`)

  const pass =
    rows.length >= 4 &&
    configSeen &&
    consecutiveDupes === 0 &&
    distinct === rows.length &&
    anySim === false &&
    srcs.length === 1 &&
    srcs[0] === 'qnx-real'
  console.log(pass ? '\nRESULT: PASS - every broadcast is a distinct live QNX round' : '\nRESULT: FAIL')
  process.exit(pass ? 0 : 1)
}

setTimeout(report, 16000)
ws.on('error', (e) => { console.error('ws error:', e.message); process.exit(2) })
