// Capture N distinct live rounds to a temp file and print the real range.
import WebSocket from 'ws'
import { writeFileSync } from 'node:fs'

const OUT = process.env.OUT || '/tmp/opencode/fresh_probe.json'
const NEED = parseInt(process.env.NEED || '60', 10)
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
  if (k === lastKey) return
  lastKey = k
  frames.push({ t: frames.length, cpu_count: m.cpu_count, cycles_per_sec: m.cycles_per_sec,
                latency: m.latency, aps: m.aps, msgpass: m.msgpass })
  process.stdout.write(`\rfresh ${frames.length}/${NEED} sched=${m.latency.scheduling.mean_ns} msgp=${m.latency.message_passing.mean_ns}   `)
  if (frames.length >= NEED) {
    writeFileSync(OUT, JSON.stringify({ source: 'qnx-real', captured: new Date().toISOString(), frames }))
    const ks = ['scheduling','interrupt','message_passing','priority_inheritance','cross_core','aps_switch']
    console.log('\n=== range over ' + frames.length + ' distinct rounds ===')
    for (const k of ks) { const a = frames.map(f => f.latency[k].mean_ns)
      console.log(k.padEnd(20), Math.min(...a), '-', Math.max(...a), `(${(Math.min(...a)/1e3).toFixed(1)}-${(Math.max(...a)/1e3).toFixed(1)} us)`) }
    console.log('unique rounds:', new Set(frames.map(f=>f.latency.scheduling.mean_ns)).size)
    console.log('wrote', OUT)
    ws.close(); process.exit(0)
  }
})
ws.on('error', (e) => { console.error('ws error', e.message); process.exit(1) })
setTimeout(() => { console.error(`\ntimeout ${frames.length}`); process.exit(1) }, 200000)
