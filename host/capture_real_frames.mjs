// Capture a real series of measurement frames from the live qnx proxy and
// store them so the demo video can play back genuine recorded data.
import WebSocket from 'ws'
import { writeFileSync, mkdirSync } from 'node:fs'

const OUT = '/home/ali/qnx-hackathon/demo-video/data/real_frames.json'
const NEED = 60
const frames = []

const ws = new WebSocket('ws://127.0.0.1:9000')
ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'config' || !m.latency) return
  frames.push({
    t: frames.length,
    cpu_count: m.cpu_count,
    cycles_per_sec: m.cycles_per_sec,
    latency: m.latency,
    aps: m.aps,
    msgpass: m.msgpass,
  })
  process.stdout.write(`\rframe ${frames.length}/${NEED}  sched=${m.latency.scheduling.mean_ns}ns msgp=${m.latency.message_passing.mean_ns}ns`)
  if (frames.length >= NEED) {
    mkdirSync('/home/ali/qnx-hackathon/demo-video/data', { recursive: true })
    writeFileSync(OUT, JSON.stringify({ source: 'qnx-real', captured: new Date().toISOString(), frames }, null, 0))
    console.log(`\nwrote ${frames.length} real frames -> ${OUT}`)
    ws.close()
    process.exit(0)
  }
})
ws.on('error', (e) => { console.error('ws error', e.message); process.exit(1) })
setTimeout(() => { console.error('\ntimeout'); process.exit(1) }, 180000)
