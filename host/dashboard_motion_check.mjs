// Load the live dashboard and sample the rendered metric values twice, several
// seconds apart, to prove the on-screen numbers change (i.e. it is not frozen
// on rebroadcast frames).
import { spawn } from 'node:child_process'
import http from 'node:http'
import WebSocket from 'ws'

const PORT = 9334
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
function getJSON(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let b = ''; res.on('data', d => (b += d))
      res.on('end', () => { try { resolve(JSON.parse(b)) } catch (e) { reject(e) } })
    }).on('error', reject)
  })
}
const chrome = spawn('chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${PORT}`, '--window-size=1600,1100', 'about:blank',
], { stdio: 'ignore' })

// Pull the numbers the dashboard renders for the six latency types.
const PROBE = `(() => {
  const out = {};
  document.querySelectorAll('.metric-card, .chart-card, [class*=card]').forEach(el => {
    const t = el.innerText || '';
    const m = t.match(/([0-9][0-9,.]*)\\s*(ns|µs|ms)/);
    const name = (el.querySelector('h2,h3,h4,[class*=title]')||{}).innerText || '';
    if (name && m) out[name.trim().split('\\n')[0]] = m[0];
  });
  return { text: document.body.innerText.slice(0, 4000), map: out };
})()`

let ws
try {
  for (let i = 0; i < 40; i++) { await sleep(250); try { await getJSON('/json/version'); break } catch {} }
  const page = (await getJSON('/json/list')).find(t => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false })
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j) })
  let id = 0; const pending = new Map()
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
  const send = (method, params = {}) => new Promise((resolve) => { const mid = ++id; pending.set(mid, resolve); ws.send(JSON.stringify({ id: mid, method, params })) })

  await send('Page.enable'); await send('Runtime.enable')
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' })
  await sleep(7000)
  const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value

  const a = await ev(`JSON.stringify(${PROBE})`)
  await sleep(7000)
  const b = await ev(`JSON.stringify(${PROBE})`)

  const A = JSON.parse(a), B = JSON.parse(b)
  const aNums = (A.text.match(/[0-9][0-9,]{2,}/g) || []).slice(0, 40)
  const bNums = (B.text.match(/[0-9][0-9,]{2,}/g) || []).slice(0, 40)
  const changed = aNums.filter((v, i) => v !== bNums[i]).length
  console.log('sample A numbers:', aNums.join(' '))
  console.log('sample B numbers:', bNums.join(' '))
  console.log(`positions that changed: ${changed}/${Math.min(aNums.length, bNums.length)}`)
  console.log(`card map changed: ${JSON.stringify(A.map) !== JSON.stringify(B.map)}`)
  console.log(changed > 0 || JSON.stringify(A.map) !== JSON.stringify(B.map)
    ? 'RESULT: PASS - live dashboard numbers change between samples'
    : 'RESULT: FAIL - dashboard appears frozen')
  process.exit(0)
} finally { try { ws?.close() } catch {} ; chrome.kill('SIGKILL') }
