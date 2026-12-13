// Capture genuinely FRESH measurement frames from the live QNX proxy.
//
// The proxy rebroadcasts the last received frame every 100ms, so a naive
// capture grabs the same measurement ~7-15 times in a row. This script
// DEDUPES: it only stores a frame when the measured values actually change,
// so every stored frame is a distinct round emitted by the guest program.
import WebSocket from 'ws'
import { writeFileSync, mkdirSync } from 'node:fs'

const OUT = '/home/ali/qnx-hackathon/demo-video/data/real_frames.json'
const NEED = 72
const frames = []
let lastKey = ''

function key(m) {
  const l = m.latency
  return [l.scheduling.mean_ns, l.interrupt.mean_ns, l.message_passing.mean_ns,
          l.priority_inheritance.mean_ns, l.cross_core.mean_ns, l.aps_switch.mean_ns,
          m.msgpass.results[0].msg_send_recv_p50].join('|')
}

const ws = new WebSocket('ws://127.0.0.1:9000')
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'config' || !m.latency) return
  const k = key(m)
  if (k === lastKey) return            // skip rebroadcast duplicates
  lastKey = k
  frames.push({
    t: frames.length,
    cpu_count: m.cpu_count,
    cycles_per_sec: m.cycles_per_sec,
    latency: m.latency,
    aps: m.aps,
    msgpass: m.msgpass,
  })
  process.stdout.write(`\rfresh frame ${frames.length}/${NEED}  sched=${m.latency.scheduling.mean_ns}ns msgp=${m.latency.message_passing.mean_ns}ns`)
  if (frames.length >= NEED) {
    mkdirSync('/home/ali/qnx-hackathon/demo-video/data', { recursive: true })
    writeFileSync(OUT, JSON.stringify({ source: 'qnx-real', captured: new Date().toISOString(), frames }, null, 0))
    const uniq = new Set(frames.map(f => f.latency.scheduling.mean_ns)).size
    console.log(`\nwrote ${frames.length} DISTINCT real frames -> ${OUT}`)
    console.log(`distinct scheduling means: ${uniq}/${frames.length}`)
    ws.close()
    process.exit(0)
  }
})
ws.on('error', (e) => { console.error('ws error', e.message); process.exit(1) })
setTimeout(() => { console.error(`\ntimeout after ${frames.length} frames`); process.exit(frames.length >= 40 ? 0 : 1) }, 300000)
