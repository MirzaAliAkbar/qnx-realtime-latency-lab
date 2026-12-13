#!/usr/bin/env node
/*
 * ws_proxy.js - WebSocket Proxy for QNX Latency Lab
 * 
 * Bridges WebSocket connections from the dashboard to the QNX target
 * via QEMU serial/TCP connection. Reads /dev/latency via devctl or cat.
 * 
 * Usage: node ws_proxy.js [--port 9000] [--target-host localhost] [--target-port 1234]
 */

import { WebSocketServer } from 'ws'
import { spawn } from 'child_process'
import { program } from 'commander'

program
  .option('-p, --port <number>', 'WebSocket server port', '9000')
  .option('-H, --target-host <host>', 'QEMU target host', 'localhost')
  .option('-P, --target-port <port>', 'QEMU target port (telnet/serial)', '1234')
  .option('-d, --device <path>', 'QNX device path', '/dev/latency')
  .option('-i, --interval <ms>', 'Poll interval in ms', '100')
  .parse()

const options = program.opts()

const WS_PORT = parseInt(options.port)
const TARGET_HOST = options.targetHost
const TARGET_PORT = parseInt(options.targetPort)
const DEVICE_PATH = options.device
const POLL_INTERVAL = parseInt(options.interval)

console.log('=== QNX Latency Lab WebSocket Proxy ===')
console.log(`WebSocket server: ws://0.0.0.0:${WS_PORT}`)
console.log(`QEMU target: ${TARGET_HOST}:${TARGET_PORT}`)
console.log(`Device: ${DEVICE_PATH}`)
console.log(`Poll interval: ${POLL_INTERVAL}ms`)

// ========================================================================
// QEMU Connection
// ========================================================================

let qemuProcess = null
let qemuBuffer = ''

function connectToQEMU() {
  return new Promise((resolve, reject) => {
    console.log(`Connecting to QEMU at ${TARGET_HOST}:${TARGET_PORT}...`)
    
    // Use netcat/telnet to connect to QEMU serial port
    // This assumes QEMU is started with: -serial telnet:localhost:1234,server,nowait
    const nc = spawn('nc', [TARGET_HOST, TARGET_PORT.toString()], {
      stdio: ['pipe', 'pipe', 'pipe']
    })
    
    nc.stdout.on('data', (data) => {
      qemuBuffer += data.toString()
      processQEMUOutput()
    })
    
    nc.stderr.on('data', (data) => {
      console.error(`QEMU stderr: ${data}`)
    })
    
    nc.on('close', (code) => {
      console.log(`QEMU connection closed (code: ${code})`)
      qemuProcess = null
      // Attempt reconnection
      setTimeout(() => connectToQEMU(), 5000)
    })
    
    nc.on('error', (err) => {
      console.error(`QEMU connection error: ${err.message}`)
      reject(err)
    })
    
    // Give it time to connect
    setTimeout(() => {
      qemuProcess = nc
      resolve(nc)
    }, 1000)
  })
}

function sendToQEMU(command) {
  if (qemuProcess && !qemuProcess.killed) {
    qemuProcess.stdin.write(command + '\n')
  }
}

function processQEMUOutput() {
  // Process complete lines
  const lines = qemuBuffer.split('\n')
  qemuBuffer = lines.pop() || '' // Keep incomplete line
  
  for (const line of lines) {
    if (line.trim()) {
      // Could parse structured output here if needed
      console.log(`[QEMU] ${line.trim()}`)
    }
  }
}

// ========================================================================
// Statistics Cache (Mock Data for Demo)
// ========================================================================

function generateMockStats() {
  return {
    version: '1.0',
    timestamp_ns: String(BigInt(Date.now() * 1_000_000)),
    elapsed_ns: String(BigInt(Date.now() * 1_000_000)),
    measurement_active: true,
    cycles_per_sec: 2400000000,
    cpu_count: 4,
    latency: {
      scheduling: {
        count: 10000,
        min_ns: 1200,
        max_ns: 8700,
        mean_ns: 2300.5,
        stddev_ns: 450.2,
        p50_ns: 2100,
        p90_ns: 3200,
        p99_ns: 4100,
        p999_ns: 6800,
        p9999_ns: 8700,
      },
      interrupt: {
        count: 5000,
        min_ns: 800,
        max_ns: 3400,
        mean_ns: 1200.3,
        stddev_ns: 200.1,
        p50_ns: 1100,
        p90_ns: 1500,
        p99_ns: 2100,
        p999_ns: 3000,
        p9999_ns: 3400,
      },
      message_passing: {
        count: 8000,
        min_ns: 600,
        max_ns: 2200,
        mean_ns: 850.7,
        stddev_ns: 150.3,
        p50_ns: 800,
        p90_ns: 1100,
        p99_ns: 1400,
        p999_ns: 1900,
        p9999_ns: 2200,
      },
      priority_inheritance: {
        count: 100,
        min_ns: 5000,
        max_ns: 25000,
        mean_ns: 8500.0,
        stddev_ns: 3000.0,
        p50_ns: 7800,
        p90_ns: 12000,
        p99_ns: 18000,
        p999_ns: 23000,
        p9999_ns: 25000,
      },
      cross_core: {
        count: 2000,
        min_ns: 1500,
        max_ns: 5500,
        mean_ns: 2800.4,
        stddev_ns: 600.2,
        p50_ns: 2600,
        p90_ns: 3800,
        p99_ns: 4500,
        p999_ns: 5200,
        p9999_ns: 5500,
      },
      aps_switch: {
        count: 500,
        min_ns: 300,
        max_ns: 1200,
        mean_ns: 550.0,
        stddev_ns: 100.0,
        p50_ns: 500,
        p90_ns: 700,
        p99_ns: 900,
        p999_ns: 1100,
        p9999_ns: 1200,
      },
    },
    aps: {
      partition_count: 2,
      partitions: [
        { name: 'Critical', id: 1, budget_percent: 70, used_percent: 65.2, bankruptcy_count: 0, critical: true },
        { name: 'BestEffort', id: 2, budget_percent: 30, used_percent: 28.5, bankruptcy_count: 3, critical: false },
      ],
    },
    msgpass: {
      result_count: 5,
      results: [
        { payload_size: 0, msg_send_recv_p50: 650, msg_send_recv_p99: 890, pulse_p50: 420, cross_partition: false },
        { payload_size: 64, msg_send_recv_p50: 680, msg_send_recv_p99: 920, pulse_p50: 430, cross_partition: false },
        { payload_size: 1024, msg_send_recv_p50: 780, msg_send_recv_p99: 1100, pulse_p50: 450, cross_partition: false },
        { payload_size: 4096, msg_send_recv_p50: 950, msg_send_recv_p99: 1400, pulse_p50: 480, cross_partition: false },
        { payload_size: 65536, msg_send_recv_p50: 2100, msg_send_recv_p99: 3500, pulse_p50: 520, cross_partition: false },
      ],
    },
  }
}

// ========================================================================
// WebSocket Server
// ========================================================================

const wss = new WebSocketServer({ port: WS_PORT, host: '0.0.0.0' })

wss.on('listening', () => {
  console.log(`WebSocket server listening on port ${WS_PORT}`)
})

wss.on('connection', (ws, req) => {
  console.log(`Client connected: ${req.socket.remoteAddress}`)
  
  // Send initial config
  ws.send(JSON.stringify({
    type: 'config',
    version: '1.0',
    device: DEVICE_PATH,
  }))
  
  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString())
      handleClientMessage(ws, message)
    } catch (e) {
      console.error('Invalid message:', e)
    }
  })
  
  ws.on('close', () => {
    console.log('Client disconnected')
  })
  
  ws.on('error', (err) => {
    console.error('WebSocket error:', err)
  })
})

function handleClientMessage(ws, message) {
  switch (message.type) {
    case 'devctl':
      // Forward devctl command to QEMU
      if (message.command === 'LATENCY_DEVCTL_START') {
        sendToQEMU(`devctl ${DEVICE_PATH} start`)
      } else if (message.command === 'LATENCY_DEVCTL_STOP') {
        sendToQEMU(`devctl ${DEVICE_PATH} stop`)
      } else if (message.command === 'LATENCY_DEVCTL_RESET_STATS') {
        sendToQEMU(`devctl ${DEVICE_PATH} reset`)
      } else if (message.command === 'LATENCY_DEVCTL_INJECT_PI') {
        sendToQEMU(`devctl ${DEVICE_PATH} inject_pi`)
      }
      break
      
    case 'config':
      // Forward config update
      if (message.sched_priority) {
        sendToQEMU(`echo '{"sched_priority":${message.sched_priority}}' > ${DEVICE_PATH}`)
      }
      if (message.sched_period_ns) {
        sendToQEMU(`echo '{"sched_period_ns":${message.sched_period_ns}}' > ${DEVICE_PATH}`)
      }
      break
      
    case 'ping':
      ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }))
      break
      
    default:
      console.log('Unknown message type:', message.type)
  }
}

// ========================================================================
// Periodic Stats Broadcast (Mock Data)
// ========================================================================

function broadcastStats() {
  const mockStats = generateMockStats()
  const message = JSON.stringify(mockStats)
  
  wss.clients.forEach((client) => {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(message)
    }
  })
}

// Start periodic broadcast
setInterval(broadcastStats, POLL_INTERVAL)

// ========================================================================
// Startup
// ========================================================================

async function main() {
  try {
    await connectToQEMU()
    console.log('Proxy ready!')
  } catch (e) {
    console.error('Failed to start proxy:', e)
    // Continue anyway - mock data will work for demo
    console.log('Running with mock data for demo')
  }
}

// Handle shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...')
  if (qemuProcess) qemuProcess.kill()
  wss.close()
  process.exit(0)
})

main()