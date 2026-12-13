import WebSocket from 'ws'

const ws = new WebSocket('ws://127.0.0.1:9000')
const frames = []
const t0 = Date.now()

ws.on('message', (data) => {
  const m = JSON.parse(data.toString())
  if (m.type === 'config') {
    console.log(`config: source=${m.source} simulated=${m.simulated}`)
    return
  }
  frames.push(m)
  if (frames.length <= 4 || frames.length === 12) {
    const l = m.latency
    console.log(
      `frame ${frames.length}: simulated=${m.simulated} src=${m.source} cpu=${m.cpu_count} cps=${m.cycles_per_sec} | ` +
      `sched=${l.scheduling.mean_ns}ns int=${l.interrupt.mean_ns}ns msgp=${l.message_passing.mean_ns}ns pi=${l.priority_inheritance.mean_ns}ns xcore=${l.cross_core.mean_ns}ns aps=${l.aps_switch.mean_ns}ns`
    )
  }
  if (frames.length >= 12) {
    const sched = frames.map(f => f.latency.scheduling.mean_ns)
    const unique = new Set(sched).size
    const anySim = frames.some(f => f.simulated !== false)
    console.log(`\nreceived ${frames.length} frames in ${Date.now() - t0}ms`)
    console.log(`scheduling mean values seen: ${sched.join(', ')}`)
    console.log(`distinct values = ${unique} (must be >1 to prove live data)`)
    console.log(`any frame marked simulated? ${anySim}  (must be false)`)
    console.log(anySim === false && unique > 1 ? 'RESULT: PASS - live non-simulated data' : 'RESULT: FAIL')
    ws.close()
    process.exit(0)
  }
})

ws.on('error', (e) => { console.error('ws error:', e.message); process.exit(1) })
setTimeout(() => { console.error('timeout waiting for frames'); process.exit(1) }, 15000)
