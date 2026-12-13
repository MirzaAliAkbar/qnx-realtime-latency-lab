// Drive headless Chromium over CDP: load the dashboard, wait for real data,
// then dump the visible text and a screenshot.
import { spawn } from 'node:child_process'
import http from 'node:http'
import WebSocket from 'ws'
import { writeFileSync } from 'node:fs'

const PORT = 9333
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

function getJSON(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      let b = ''
      res.on('data', d => (b += d))
      res.on('end', () => { try { resolve(JSON.parse(b)) } catch (e) { reject(e) } })
    }).on('error', reject)
  })
}

const chrome = spawn('chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${PORT}`,
  '--window-size=1600,1100',
  'about:blank',
], { stdio: 'ignore' })

let ws
try {
  for (let i = 0; i < 40; i++) { await sleep(250); try { await getJSON('/json/version'); break } catch {} }
  const targets = await getJSON('/json/list')
  const page = targets.find(t => t.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false })
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j) })

  let id = 0
  const pending = new Map()
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString())
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  })
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id
    pending.set(mid, resolve)
    ws.send(JSON.stringify({ id: mid, method, params }))
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: 'http://127.0.0.1:3000/' })
  await sleep(9000)  // let the WebSocket deliver many real frames

  const evalText = async (expr) =>
    (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value

  const text = await evalText('document.body.innerText')
  console.log('================ DASHBOARD TEXT ================')
  console.log(text)
  console.log('================================================')

  const shot = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync('/tmp/opencode/dashboard_cdp.png', Buffer.from(shot.result.data, 'base64'))
  console.log('screenshot bytes:', Buffer.from(shot.result.data, 'base64').length)
} finally {
  try { ws?.close() } catch {}
  chrome.kill('SIGKILL')
}
