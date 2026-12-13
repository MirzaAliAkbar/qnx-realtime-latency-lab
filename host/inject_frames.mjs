// Replace the embedded <script id="realdata"> JSON with fresh frames.
import { readFileSync, writeFileSync } from 'node:fs'

const HTML = '/home/ali/qnx-hackathon/demo-video/index.html'
const DATA = '/home/ali/qnx-hackathon/demo-video/data/real_frames.json'

const html = readFileSync(HTML, 'utf8')
const data = JSON.parse(readFileSync(DATA, 'utf8'))
// strip whitespace to keep the file compact
const json = JSON.stringify(data)

const open = '<script id="realdata" type="application/json">'
const start = html.indexOf(open)
if (start < 0) throw new Error('realdata open tag not found')
const end = html.indexOf('</script>', start)
if (end < 0) throw new Error('realdata close tag not found')

const out = html.slice(0, start + open.length) + json + html.slice(end)
writeFileSync(HTML, out)

const u = new Set(data.frames.map(f => f.latency.scheduling.mean_ns)).size
console.log('frames embedded:', data.frames.length, 'distinct sched means:', u)
console.log('file bytes:', out.length)
