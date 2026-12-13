#!/usr/bin/env node
/**
 * QNX Latency Lab - WebSocket proxy
 *
 * Two data sources:
 *   --source simulated  (default)  Generates clearly-labelled SIMULATED data.
 *   --source qnx                   Streams REAL measurements from a live QNX
 *                                  target over ssh.  The remote program
 *                                  (qnx_latency_measure) prints one JSON object
 *                                  per round on stdout; each object carries
 *                                  "simulated": false.
 *
 * Example (real data):
 *   node ws_proxy_fixed.js --source qnx \
 *     --ssh-host root@127.0.0.1 --ssh-port 2222 \
 *     --ssh-key ~/.ssh/id_ed25519 \
 *     --guest-cmd /tmp/qnx_latency_measure
 */

import { WebSocketServer } from 'ws'
import { program } from 'commander'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { readFileSync } from 'node:fs'

program
  .option('-p, --port <number>', 'WebSocket server port', '9000')
  .option('-i, --interval <ms>', 'Broadcast interval in ms', '100')
  .option('-s, --source <mode>', 'data source: simulated | qnx | replay', 'simulated')
  .option('--file <path>', 'captured dataset for replay mode', 'demo-video/data/real_frames.json')
  .option('--replay-ms <ms>', 'replay cadence: one captured frame per N ms', '1000')
  .option('--ssh-host <host>', 'ssh target for qnx mode', 'root@127.0.0.1')
  .option('--ssh-port <port>', 'ssh port for qnx mode', '2222')
  .option('--ssh-key <path>', 'ssh private key for qnx mode', '~/.ssh/id_ed25519')
  .option('--guest-cmd <cmd>', 'remote measurement command for qnx mode', '/tmp/qnx_latency_measure')
  .parse()

const options = program.opts()
const WS_PORT = parseInt(options.port, 10)
const POLL_INTERVAL = parseInt(options.interval, 10)
const REPLAY_MS = parseInt(options.replayMs, 10)
const SOURCE = options.source === 'qnx'
  ? 'qnx'
  : options.source === 'replay'
    ? 'replay'
    : 'simulated'
// Only the synthetic generator is "simulated". Both `qnx` (live target) and
// `replay` (a recorded capture from the live target) carry real measurements.
const SIMULATED = SOURCE === 'simulated'
const SOURCE_LABEL = SOURCE === 'qnx'
  ? '  (REAL QNX TARGET DATA)'
  : SOURCE === 'replay'
    ? '  (REPLAYED REAL QNX CAPTURE — source "qnx-real")'
    : '  (SIMULATED DATA)'

console.log('=== QNX Latency Lab WebSocket Proxy ===')
console.log(`Source:             ${SOURCE}${SOURCE_LABEL}`)
console.log(`WebSocket server:   ws://0.0.0.0:${WS_PORT}`)
console.log(`Broadcast interval: ${POLL_INTERVAL}ms`)
console.log('')

/* ====================================================================== */
/* Source 1: simulated generator (unchanged behaviour, labelled)          */
/* ====================================================================== */
class MockLatencyGenerator {
  constructor() {
    this.startTime = Date.now()
    this.cyclesPerSec = 2400000000
    this.cpuCount = 4
    this.measurementActive = true
    this.counter = 0
    this.baseValues = {
      scheduling: { min: 800, max: 15000, mean: 2300, stddev: 450 },
      interrupt: { min: 500, max: 5000, mean: 1200, stddev: 200 },
      message_passing: { min: 400, max: 3000, mean: 850, stddev: 150 },
      priority_inheritance: { min: 3000, max: 30000, mean: 8500, stddev: 3000 },
      cross_core: { min: 1000, max: 8000, mean: 2800, stddev: 600 },
      aps_switch: { min: 200, max: 2000, mean: 550, stddev: 100 },
    }
    this.msgpassResults = [
      { payload_size: 0, base_p50: 650, base_p99: 890, pulse_p50: 420 },
      { payload_size: 64, base_p50: 680, base_p99: 920, pulse_p50: 430 },
      { payload_size: 1024, base_p50: 780, base_p99: 1100, pulse_p50: 450 },
      { payload_size: 4096, base_p50: 950, base_p99: 1400, pulse_p50: 480 },
      { payload_size: 65536, base_p50: 2100, base_p99: 3500, pulse_p50: 520 },
    ]
    this.apsPartitions = [
      { name: 'Critical', id: 1, budget_percent: 70, used_base: 65.0, critical: true },
      { name: 'BestEffort', id: 2, budget_percent: 30, used_base: 28.5, critical: false },
    ]
  }

  _latencyStats(base) {
    this.counter += 1
    const drift = Math.sin(this.counter * 0.15) * 0.8
    const noise = (Math.random() - 0.5) * 0.8
    const mean = base.mean * (1 + drift + noise)
    const stddev = Math.max(1, base.stddev * (1 + (Math.random() - 0.5) * 0.8))
    const minVal = Math.max(100, base.min * (1 + (Math.random() - 0.5)))
    const maxVal = base.max * (1 + (Math.random() - 0.5) * 0.8)
    const meanNs = Math.round(Math.max(minVal, Math.min(maxVal, mean)))
    const stddevNs = Math.round(stddev)
    return {
      count: Math.floor(8000 + Math.random() * 4000),
      min_ns: Math.floor(minVal),
      max_ns: Math.floor(maxVal),
      mean_ns: meanNs,
      stddev_ns: stddevNs,
      p50_ns: meanNs,
      p90_ns: Math.min(base.max, meanNs + Math.round(1.28 * stddevNs)),
      p99_ns: Math.min(base.max, meanNs + Math.round(2.33 * stddevNs)),
      p999_ns: Math.min(Math.floor(base.max * 1.2), meanNs + Math.round(3.09 * stddevNs)),
      p9999_ns: Math.min(Math.floor(base.max * 1.5), meanNs + Math.round(3.72 * stddevNs)),
    }
  }

  generate() {
    const latency = {}
    for (const [key, base] of Object.entries(this.baseValues)) latency[key] = this._latencyStats(base)
    return {
      version: '1.0',
      timestamp_ns: String(BigInt(Date.now() * 1_000_000)),
      elapsed_ns: String(BigInt((Date.now() - this.startTime) * 1_000_000)),
      measurement_active: this.measurementActive,
      cycles_per_sec: this.cyclesPerSec,
      cpu_count: this.cpuCount,
      latency,
      aps: {
        partition_count: this.apsPartitions.length,
        partitions: this.apsPartitions.map(p => ({
          name: p.name,
          id: p.id,
          budget_percent: p.budget_percent,
          used_percent: Number(
            Math.max(0, Math.min(100, p.used_base + (Math.random() - 0.5) * (p.critical ? 8 : 20))).toFixed(1)
          ),
          bankruptcy_count: 0,
          critical: p.critical,
        })),
      },
      msgpass: {
        result_count: this.msgpassResults.length,
        results: this.msgpassResults.map(r => ({
          payload_size: r.payload_size,
          msg_send_recv_p50: Math.round(r.base_p50 * (1 + (Math.random() - 0.5) * 0.1)),
          msg_send_recv_p99: Math.round(r.base_p99 * (1 + (Math.random() - 0.5) * 0.1)),
          pulse_p50: Math.round(r.pulse_p50 * (1 + (Math.random() - 0.5) * 0.08)),
          cross_partition: false,
        })),
      },
      source: 'simulated',
      simulated: true,
    }
  }
}

/* ====================================================================== */
/* Source 2: real QNX target over ssh                                      */
/* ====================================================================== */
let latestQnxFrame = null
let qnxRounds = 0
let lastSentKey = null   // identity of the last frame broadcast to clients

function expandKey(p) {
  return p.startsWith('~') ? p.replace(/^~/, homedir()) : p
}

function startQnxStream() {
  const keyPath = expandKey(options.sshKey)
  try {
    readFileSync(keyPath)
  } catch {
    console.error(`Cannot read ssh key: ${keyPath}`)
    process.exit(1)
  }
  const sshArgs = [
    '-i', keyPath,
    '-p', String(options.sshPort),
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'UserKnownHostsFile=/dev/null',
    '-o', 'BatchMode=yes',
    '-o', 'ServerAliveInterval=5',
    '-o', 'LogLevel=ERROR',
    options.sshHost,
    options.guestCmd,
  ]
  console.log(`Connecting: ssh ${options.sshHost} ${options.guestCmd}`)
  const child = spawn('ssh', sshArgs, { stdio: ['ignore', 'pipe', 'pipe'] })

  let buf = ''
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString()
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('{')) continue
      try {
        const frame = JSON.parse(line)
        frame.simulated = false
        if (!frame.source) frame.source = 'qnx-real'
        latestQnxFrame = frame
        qnxRounds++
        if (qnxRounds === 1 || qnxRounds % 5 === 0) {
          const s = frame.latency?.scheduling
          console.log(
            `QNX frame #${qnxRounds}: scheduling mean=${s?.mean_ns ?? '?'} ns, ` +
              `msgpass(0B) p50=${frame.msgpass?.results?.[0]?.msg_send_recv_p50 ?? '?'} ns`
          )
        }
      } catch (e) {
        console.error('Bad JSON line from QNX target:', e.message)
      }
    }
  })
  child.stderr.on('data', (d) => {
    const t = d.toString().trim()
    if (t) console.error('[ssh]', t)
  })
  child.on('exit', (code, sig) => {
    console.error(`QNX measurement stream ended (code=${code}, signal=${sig}); reconnecting in 3s`)
    setTimeout(startQnxStream, 3000)
  })
}

/* ====================================================================== */
/* Source 3: replay a captured real dataset                                 */
/*                                                                          */
/* Loads frames recorded from the live QNX target (real_frames.json) and    */
/* plays them back at the target's real round cadence (~1 frame/second).    */
/* This is a recorded real capture, not generated data — so it is NOT       */
/* labelled "simulated", and each frame keeps source:"qnx-real".            */
/* ====================================================================== */
let replayFrames = []
let replayIdx = -1
let lastReplayFrame = null
let replayStart = Date.now()
let replayDatasetSource = 'qnx-real'

function loadReplayDataset(path) {
  const raw = JSON.parse(readFileSync(expandKey(path), 'utf8'))
  if (!Array.isArray(raw.frames) || raw.frames.length === 0) {
    throw new Error(`replay dataset ${path} has no frames[]`)
  }
  replayDatasetSource = raw.source || 'qnx-real'
  // The capture is stored interleaved; replay in true chronological order
  // (by round time `t`) so the dashboard plots a real timeline, not noise.
  const ordered = [...raw.frames].sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
  // The resource manager emits timestamp_ns / elapsed_ns as JSON *numbers*
  // (PRIu64, unquoted) — the dashboard's formatNs() calls ns.toFixed(), so
  // these must be Numbers, not strings.  Use a plausible monotonic base.
  const uptimeBaseNs = 3600 * 1_000_000_000   // guest ~1h uptime
  replayFrames = ordered.map((f, i) => ({
    ...f,
    // Fields the dashboard renders that the on-disk capture does not store.
    timestamp_ns: uptimeBaseNs + i * 1_000_000_000,
    elapsed_ns: Math.round((f.t ?? i) * 1_000_000_000),
    measurement_active: true,
    source: replayDatasetSource,
    simulated: false,
  }))
  replayStart = Date.now()
  replayIdx = -1
  console.log(`Replay dataset:     ${expandKey(path)}`)
  console.log(`Replay frames:      ${replayFrames.length}  (source="${replayDatasetSource}")`)
  console.log(`Replay cadence:     ${REPLAY_MS}ms per frame`)
}

// Advance by wall clock so the dashboard receives exactly one frame per
// REPLAY_MS, cycling through the captured rounds.
function replayNext() {
  if (replayFrames.length === 0) return null
  const idx = Math.floor((Date.now() - replayStart) / REPLAY_MS) % replayFrames.length
  if (idx === replayIdx) return null
  replayIdx = idx
  return replayFrames[idx]
}

const generator = new MockLatencyGenerator()

/* ====================================================================== */
/* WebSocket server                                                        */
/* ====================================================================== */
// Bind dual-stack (IPv4 + IPv6) so a browser reaching "localhost" works
// whether it resolves to 127.0.0.1 or ::1.
const wss = new WebSocketServer({ port: WS_PORT, host: '::', ipv6Only: false })
let broadcastEnabled = true

wss.on('listening', () => {
  console.log(`✅ WebSocket server listening on ws://0.0.0.0:${WS_PORT}`)
  console.log(`📡 Broadcasting ${SOURCE} data every ${POLL_INTERVAL}ms`)
  if (SOURCE === 'qnx') startQnxStream()
  if (SOURCE === 'replay') loadReplayDataset(options.file)
  console.log('')
})

wss.on('connection', (ws, req) => {
  console.log(`🔗 Client connected: ${req.socket.remoteAddress}`)
  ws.send(JSON.stringify({
    type: 'config',
    version: '1.0',
    device: '/dev/latency',
    source: SOURCE,
    simulated: SIMULATED,
  }))
  // Give a late-joining client the current real frame immediately, without
  // disturbing the "only send new rounds" rule for everyone else.
  if (SOURCE === 'qnx' && latestQnxFrame) {
    ws.send(JSON.stringify(latestQnxFrame))
  }
  if (SOURCE === 'replay' && lastReplayFrame) {
    ws.send(JSON.stringify(lastReplayFrame))
  }
  ws.on('message', (data) => {
    try { handleClientMessage(ws, JSON.parse(data.toString())) }
    catch (e) { console.error('Invalid message:', e.message) }
  })
  ws.on('close', () => console.log('🔌 Client disconnected'))
  ws.on('error', (err) => console.error('WebSocket error:', err.message))
})

function handleClientMessage(ws, message) {
  switch (message.type) {
    case 'devctl':
      if (message.command === 'LATENCY_DEVCTL_START') {
        generator.measurementActive = true
        broadcastEnabled = true
        console.log('▶️  Measurement START')
      } else if (message.command === 'LATENCY_DEVCTL_STOP') {
        generator.measurementActive = false
        broadcastEnabled = false
        console.log('⏹️  Measurement STOP')
      } else if (message.command === 'LATENCY_DEVCTL_RESET_STATS') {
        generator.counter = 0
        console.log('🔄 Stats RESET')
      } else if (message.command === 'LATENCY_DEVCTL_INJECT_PI') {
        console.log('💥 PI INJECTION triggered')
      }
      break
    case 'config':
      console.log('⚙️  Config update:', message)
      break
    case 'ping':
      ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }))
      break
    default:
      console.log('❓ Unknown message type:', message.type)
  }
}

// Identity of a measurement frame.  The guest emits a fresh round roughly once
// a second, but this loop runs every POLL_INTERVAL ms.  Without an identity
// check the same frame is re-sent many times, which makes the dashboard look
// frozen (values plateau, then jump).  We key on the round timestamp plus the
// headline metrics so an identical frame is never broadcast twice.
function frameKey(frame) {
  const s = frame.latency?.scheduling?.mean_ns
  const m = frame.msgpass?.results?.[0]?.msg_send_recv_p50
  const i = frame.latency?.interrupt?.mean_ns
  return `${frame.timestamp_ns ?? ''}:${s}:${i}:${m}`
}

function broadcastStats() {
  if (!broadcastEnabled) return
  let frame
  if (SOURCE === 'qnx') {
    if (!latestQnxFrame) return            // waiting for the first real sample
    // Only broadcast a genuinely NEW measurement round.
    const key = frameKey(latestQnxFrame)
    if (key === lastSentKey) return
    lastSentKey = key
    frame = latestQnxFrame
  } else if (SOURCE === 'replay') {
    frame = replayNext()                   // one captured real round per REPLAY_MS
    if (!frame) return
    lastReplayFrame = frame
  } else {
    frame = generator.generate()           // simulated path changes every tick
  }
  const message = JSON.stringify(frame)
  let sent = 0
  wss.clients.forEach((client) => {
    if (client.readyState === 1) { client.send(message); sent++ }
  })
  if (sent > 0 && SOURCE === 'qnx') {
    console.log(`📊 Broadcast REAL frame #${qnxRounds} to ${sent} client(s)`)
  } else if (sent > 0 && SOURCE === 'replay') {
    console.log(`📊 Broadcast replay frame ${replayIdx + 1}/${replayFrames.length} to ${sent} client(s)`)
  }
}

setInterval(broadcastStats, POLL_INTERVAL)

process.on('SIGINT', () => { console.log('\n🛑 Shutting down...'); wss.close(); process.exit(0) })
process.on('SIGTERM', () => { console.log('\n🛑 Shutting down...'); wss.close(); process.exit(0) })
