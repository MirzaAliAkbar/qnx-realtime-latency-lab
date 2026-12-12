#!/usr/bin/env node
/*
 * ws_proxy.js - WebSocket Proxy for QNX Latency Lab
 * 
 * Bridges WebSocket connections from the dashboard to the QNX target
 * via QEMU serial/TCP connection. Reads /dev/latency via devctl or cat.
 * 
 * Usage: node ws_proxy.js [--port 9000] [--target-host localhost] [--target-port 1234]
 */

import { WebSocketServer, WebSocket } from 'ws'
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

let qemuProcess: any = null
let qemuBuffer = ''

function connectToQEMU(): Promise<any> {
  return new Promise((resolve, reject) => {
    console.log(`Connecting to QEMU at ${TARGET_HOST}:${TARGET_PORT}...`)
    
    // Use netcat/telnet to connect to QEMU serial port
    // This assumes QEMU is started with: -serial telnet:localhost:1234,server,nowait
    const nc = spawn('nc', [TARGET_HOST, TARGET_PORT.toString()], {
      stdio: ['pipe', 'pipe', 'pipe']
    })
    
    nc.stdout.on('data', (data: Buffer) => {
      qemuBuffer += data.toString()
      processQEMUOutput()
    })
    
    nc.stderr.on('data', (data: Buffer) => {
      console.error(`QEMU stderr: ${data}`)
    })
    
    nc.on('close', (code: number) => {
      console.log(`QEMU connection closed (code: ${code})`)
      qemuProcess = null
      // Attempt reconnection
      setTimeout(() => connectToQEMU(), 5000)
    })
    
    nc.on('error', (err: Error) => {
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

function sendToQEMU(command: string) {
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
// Statistics Cache
// ========================================================================

let cachedStats: any = null
let lastPoll = 0

async function pollLatencyDevice() {
  if (!qemuProcess) return
  
  try {
    // Send command to read /dev/latency
    // Using devctl via a small C program or shell
    sendToQEMU(`cat ${DEVICE_PATH}`)
    
    // In a real implementation, we'd parse the JSON response
    // For now, simulate with a request-response pattern
    // The actual implementation would use a more robust protocol
  } catch (e) {
    console.error('Poll error:', e)
  }
}

// ========================================================================
// WebSocket Server
// ========================================================================

const wss = new WebSocketServer({ port: WS_PORT })

wss.on('listening', () => {
  console.log(`WebSocket server listening on port ${WS_PORT}`)
})

wss.on('connection', (ws: WebSocket, req) => {
  console.log(`Client connected: ${req.socket.remoteAddress}`)
  
  // Send initial config
  ws.send(JSON.stringify({
    type: 'config',
    version: '1.0',
    device: DEVICE_PATH,
  }))
  
  ws.on('message', (data: Buffer) => {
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

function handleClientMessage(ws: WebSocket, message: any) {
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
// Periodic Stats Broadcast
// ========================================================================

function broadcastStats() {
  // In a real implementation, this would send the actual parsed stats
  // For now, we'll send a mock structure to verify the pipeline works
  const mockStats = {
    version: '1.0',
    timestamp_ns: BigInt(Date.now() * 1_000_000),
    elapsed_ns: BigInt(Date.now() * 1_000_000),
    measurement_active: true,
    cycles_per_sec: 2400000000n,
    cpu_count: 4,
    latency: {
      scheduling: {
        count: 10000,
        min_ns: 1200n,
        max_ns: 8700n,
        mean_ns: 2300.5,
        stddev_ns: 450.2,
        p50_ns: 2100n,
        p90_ns: 3200n,
        p99_ns: 4100n,
        p999_ns: 6800n,
        p9999_ns: 8700n,
      },
      interrupt: {
        count: 5000,
        min_ns: 800n,
        max_ns: 3400n,
        mean_ns: 1200.3,
        stddev_ns: 200.1,
        p50_ns: 1100n,
        p90_ns: 1500n,
        p99_ns: 2100n,
        p999_ns: 3000n,
        p9999_ns: 3400n,
      },
      message_passing: {
        count: 8000,
        min_ns: 600n,
        max_ns: 2200n,
        mean_ns: 850.7,
        stddev_ns: 150.3,
        p50_ns: 800n,
        p90_ns: 1100n,
        p99_ns: 1400n,
        p999_ns: 1900n,
        p9999_ns: 2200n,
      },
      priority_inheritance: {
        count: 100,
        min_ns: 5000n,
        max_ns: 25000n,
        mean_ns: 8500.0,
        stddev_ns: 3000.0,
        p50_ns: 7800n,
        p90_ns: 12000n,
        p99_ns: 18000n,
        p999_ns: 23000n,
        p9999_ns: 25000n,
      },
      cross_core: {
        count: 2000,
        min_ns: 1500n,
        max_ns: 5500n,
        mean_ns: 2800.4,
        stddev_ns: 600.2,
        p50_ns: 2600n,
        p90_ns: 3800n,
        p99_ns: 4500n,
        p999_ns: 5200n,
        p9999_ns: 5500n,
      },
      aps_switch: {
        count: 500,
        min_ns: 300n,
        max_ns: 1200n,
        mean_ns: 550.0,
        stddev_ns: 100.0,
        p50_ns: 500n,
        p90_ns: 700n,
        p99_ns: 900n,
        p999_ns: 1100n,
        p9999_ns: 1200n,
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
        { payload_size: 0, msg_send_recv_p50: 650n, msg_send_recv_p99: 890n, pulse_p50: 420n, cross_partition: false },
        { payload_size: 64, msg_send_recv_p50: 680n, msg_send_recv_p99: 920n, pulse_p50: 430n, cross_partition: false },
        { payload_size: 1024, msg_send_recv_p50: 780n, msg_send_recv_p99: 1100n, pulse_p50: 450n, cross_partition: false },
        { payload_size: 4096, msg_send_recv_p50: 950n, msg_send_recv_p99: 1400n, pulse_p50: 480n, cross_partition: false },
        { payload_size: 65536, msg_send_recv_p50: 2100n, msg_send_recv_p99: 3500n, pulse_p50: 520n, cross_partition: false },
      ],
    },
  }
  
  const message = JSON.stringify(mockStats)
  
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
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
    process.exit(1)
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