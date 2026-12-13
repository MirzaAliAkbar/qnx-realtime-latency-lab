import WebSocket from 'ws'
for (const url of ['ws://localhost:9000', 'ws://127.0.0.1:9000', 'ws://[::1]:9000']) {
  await new Promise((resolve) => {
    const ws = new WebSocket(url)
    let n = 0, dataFrames = 0
    const done = (msg) => { console.log(url, '->', msg, `(frames=${n}, data=${dataFrames})`); try{ws.close()}catch{}; resolve() }
    ws.on('open', () => console.log(url, 'OPEN'))
    ws.on('message', (d) => { n++; const m = JSON.parse(d.toString()); if (m.latency) dataFrames++ })
    ws.on('error', (e) => done('ERROR ' + e.message))
    setTimeout(() => done('TIMEOUT'), 4000)
  })
}
process.exit(0)
