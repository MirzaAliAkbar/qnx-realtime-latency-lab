# ARCHITECTURE.md - Real-Time Jitter/Latency Lab

## Project Overview
**Name**: `qnx-realtime-latency-lab`
**Category**: Low-level Software (Primary) / Developer Tooling & Host Tools (Secondary)
**Target**: QEMU x86_64 running QNX SDP 8.0 (QNX Everywhere free tier)
**Toolchain**: QNX QCC (GCC 11.2+), CMake/qmake for host, npm for dashboard

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          HOST MACHINE (Linux)                           │
│  ┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐  │
│  │  React Dashboard │◄───│  Node.js Server  │◄───│  WebSocket Proxy │  │
│  │  (Port 3000)     │    │  (Port 8080)     │    │  (Port 9000)     │  │
│  └──────────────────┘    └──────────────────┘    └────────┬─────────┘  │
│                                                            │            │
│                              ┌─────────────────────────────┘            │
│                              ▼                                            │
│                    ┌──────────────────┐                                  │
│                    │  QEMU + QNX 8.0  │                                  │
│                    │  (Tap/Serial/TCP)│                                  │
│                    └────────┬─────────┘                                  │
└─────────────────────────────│────────────────────────────────────────────┘
                              │
         ┌────────────────────┼────────────────────┐
         ▼                    ▼                    ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│ /dev/latency    │ │  aps_stresser   │ │ msgpass_bench   │
│ Resource Mgr    │ │  (APS Partitions)│ │ (MsgSend/Recv)  │
└────────┬────────┘ └────────┬────────┘ └────────┬────────┘
         │                   │                    │
         ▼                   ▼                    ▼
┌─────────────────────────────────────────────────────────────────┐
│                    QNX 8.0 MICROKERNEL                          │
│  • Adaptive Partitioning Scheduler (APS)                        │
│  • Priority Inheritance (Mutex/Condvar)                         │
│  • Native Message Passing (MsgSend/MsgReceive/Pulses)           │
│  • High-Resolution Timers (ClockCycles, TimerTimeout)           │
│  • Resource Manager Framework (iofunc/resmgr)                   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Component Definitions

### 1. QNX Resource Manager: `/dev/latency` (`src/resmgr/latency_resmgr.c`)
**QNX Primitives**: `resmgr_attach()`, `iofunc_attr_t`, `iofunc_funcs_t`, `dispatch_create()`, `thread_pool_create()`, `_IO_READ`, `_IO_WRITE`, `_IO_DEVCTL`

**Responsibilities**:
- Export measurement data via `/dev/latency` (read = JSON snapshot, write = control commands)
- `devctl()` commands: `START_MEASUREMENT`, `STOP_MEASUREMENT`, `SET_CONFIG`, `GET_STATS`
- Thread-safe circular buffers for latency samples (lock-free ring buffer)
- Publish real-time stats: min/max/mean/p50/p99/p999/worst-case, histogram buckets

**Definition of Done**:
- [ ] Compiles with `qcc -Vgcc_ntox86_64`
- [ ] Registers `/dev/latency` in QNX pathname space
- [ ] `cat /dev/latency` returns valid JSON with latency histogram
- [ ] `devctl` commands control measurement state
- [ ] Survives 1M+ samples without memory leak

---

### 2. Latency Producer Thread (`src/agents/latency_producer.c`)
**QNX Primitives**: `pthread_create()`, `pthread_setschedparam()`, `SCHED_FIFO`/`SCHED_RR`, `ClockCycles()`, `nanosleep()`, `TimerCreate()`, `TimerSettime()`

**Responsibilities**:
- High-priority periodic thread (priority 63, SCHED_FIFO)
- Generates controlled load: CPU burn, memory allocation, message sends
- Configurable period (100μs - 10ms), duty cycle, work type
- Injects priority inversion scenarios (lock low-prio mutex, signal high-prio)

**Definition of Done**:
- [ ] Runs at configurable real-time priority
- [ ] Produces consistent periodic load (verified by consumer)
- [ ] Supports priority inversion injection on command
- [ ] Clean shutdown on SIGTERM

---

### 3. Latency Consumer/Measurement Thread (`src/agents/latency_consumer.c`)
**QNX Primitives**: `ClockCycles()`, `InterruptAttach()`, `InterruptWait()`, `MsgReceive()`, `MsgReply()`, `pthread_mutex_t` with `PTHREAD_PRIO_INHERIT`

**Responsibilities**:
- **Scheduling Latency**: Measures `ready_time - release_time` for periodic thread
- **Interrupt Latency**: Attaches to timer interrupt, measures IRQ → handler entry
- **Message Passing Jitter**: Round-trip `MsgSend()`/`MsgReply()` with varying payload sizes
- **Priority Inheritance**: Measures blocking time when high-prio waits on low-prio mutex
- **Cross-Core Latency**: Binds threads to different CPUs, measures migration cost

**Definition of Done**:
- [ ] All 5 measurement modes implemented
- [ ] Uses `ClockCycles()` for sub-microsecond resolution
- [ ] Outputs to `/dev/latency` resource manager
- [ ] Configurable sample count, warmup period, output format

---

### 4. APS Partition Stresser (`src/agents/aps_stresser.c`)
**QNX Primitives**: `SchedCtl()`, `SCHED_APS_CREATE_PARTITION`, `SCHED_APS_SET_PARTITION`, `SCHED_APS_JOIN_PARTITION`, `SCHED_APS_BANKRUPTCY`, `ThreadCtl()`, `_NTO_TCTL_RUNMASK`

**Responsibilities**:
- Creates APS hierarchy: System (100%) → [Critical (70%), Best-Effort (30%)]
- Critical partition: latency_producer + latency_consumer
- Best-Effort partition: CPU burners, memory allocators, disk I/O
- Demonstrates bankruptcy: best-effort exceeds budget, critical unaffected
- Measures partition switch latency, budget enforcement accuracy

**Definition of Done**:
- [ ] Creates 2+ APS partitions with budgets
- [ ] Assigns threads to partitions via `SchedCtl()`
- [ ] Demonstrates critical partition isolation under load
- [ ] Logs bankruptcy events and recovery
- [ ] Visualizes partition CPU% in dashboard

---

### 5. Message Passing Benchmark (`src/agents/msgpass_bench.c`)
**QNX Primitives**: `ChannelCreate()`, `ConnectAttach()`, `MsgSend()`, `MsgReceive()`, `MsgReply()`, `MsgSendPulse()`, `MsgDeliverEvent()`, `_NTO_SIGEV_PULSE`

**Responsibilities**:
- **Ping-Pong Latency**: Client ↔ Server round-trip (various payload sizes: 0B, 64B, 1KB, 4KB, 64KB)
- **Pulse vs Message**: Compare pulse delivery vs full message overhead
- **Priority Inheritance in IPC**: Server at low priority, client at high priority
- **Cross-Partition Messaging**: Client/server in different APS partitions
- **Proxy Attach**: `MsgSend()` across network (Qnet) if available

**Definition of Done**:
- [ ] All benchmark modes implemented
- [ ] Outputs CSV/JSON for dashboard consumption
- [ ] Measures min/max/mean/p99 for each mode
- [ ] Runs continuously, streams results to resource manager

---

### 6. Host Dashboard (`dashboard/`)
**Tech Stack**: React 18 + TypeScript + Vite, Tailwind CSS, Chart.js/Recharts, WebSocket (ws)

**Components**:
- `LatencyChart` - Real-time histogram + percentile lines (scheduling, IRQ, IPC)
- `APSPartitionView` - Animated partition budget bars, bankruptcy alerts
- `MsgPassBenchTable` - Live benchmark results with sparklines
- `ConfigPanel` - Control measurement parameters (priority, period, payload, partitions)
- `ExportPanel` - Download CSV, JSON, generate markdown report

**Definition of Done**:
- [ ] Connects to QEMU via WebSocket proxy (port 9000)
- [ ] Real-time updates (<100ms latency from target to UI)
- [ ] Responsive layout (works at 1920x1080 for recording)
- [ ] Dark/light theme (matches QNX branding)
- [ ] Export generates reproducible report with all numbers

---

### 7. Node.js WebSocket Proxy (`host/ws_proxy.js`)
**Responsibilities**:
- TCP/WebSocket bridge between dashboard and QEMU serial/TCP port
- Parses JSON lines from `/dev/latency` (via `cat /dev/latency` in QEMU)
- Forwards config commands from dashboard to target (via `devctl` or custom protocol)
- Handles reconnection, buffering, backpressure

**Definition of Done**:
- [ ] Stable WebSocket server on port 9000
- [ ] Forwards `/dev/latency` reads every 100ms
- [ ] Sends `devctl` commands via QEMU serial/TCP
- [ ] Logs all messages for debugging

---

### 8. QEMU Launch Script (`scripts/launch_qemu.sh`)
**Responsibilities**:
- Downloads/verifies QNX 8.0 SDP ISO (if not present)
- Creates QEMU VM with: 4 vCPUs, 4GB RAM, virtio-net, virtio-serial
- Mounts host directory via virtio-fs for file transfer
- Configures serial console for logging
- Auto-starts latency agents on boot (via `/etc/rc.d/rc.local` or `.boot`)

**Definition of Done**:
- [ ] One-command launch: `./scripts/launch_qemu.sh`
- [ ] Boots to login prompt in <60s
- [ ] Agents auto-start and register `/dev/latency`
- [ ] Dashboard connects and shows data within 10s of boot

---

### 9. Build System
**QNX Target**: `Makefile` using `qcc -Vgcc_ntox86_64 -O2 -g -Wall -Wextra -pthread`
**Host Dashboard**: `package.json` with `npm run build` (Vite), `npm run dev`
**Proxy**: `package.json` with `node ws_proxy.js`

**Build Targets**:
- `make all` → builds all 4 QNX agents + resource manager
- `make install` → copies binaries to QEMU image (via virtio-fs mount)
- `make clean` → removes build artifacts
- `npm run build` → production dashboard bundle

---

## QNX-Specific Technology Map

| QNX Feature | File(s) | Purpose |
|-------------|---------|---------|
| **Microkernel Message Passing** | `msgpass_bench.c`, `latency_resmgr.c` | Core IPC, benchmarks, resource manager protocol |
| **Priority Inheritance** | `latency_consumer.c` (mutex), `msgpass_bench.c` (server) | Demonstrates PI in scheduling & IPC |
| **Adaptive Partitioning (APS)** | `aps_stresser.c`, `launch_qemu.sh` (partition config) | Budget enforcement, bankruptcy, isolation |
| **Resource Managers** | `latency_resmgr.c` | `/dev/latency` exports measurements |
| **High-Resolution Timers** | `latency_producer.c`, `latency_consumer.c` | `ClockCycles()`, `TimerCreate()` for sub-μs measurement |
| **Interrupt Handling** | `latency_consumer.c` | `InterruptAttach()` for IRQ latency |
| **Security Policies** | `launch_qemu.sh` (procnto -P) | Optional: run with custom security policy |
| **SMP/Processor Affinity** | `latency_consumer.c`, `aps_stresser.c` | `ThreadCtl(_NTO_TCTL_RUNMASK)` for cross-core tests |

---

## Demo Storyboard (for 3-minute video)

| Time | Scene | Content |
|------|-------|---------|
| 0:00-0:15 | **Problem** | "Real-time systems need deterministic latency. Linux: 50-500μs jitter. QNX: ?" |
| 0:15-0:45 | **Live Demo - Boot** | QEMU boots QNX 8.0 → agents auto-start → dashboard connects |
| 0:45-1:30 | **Scheduling Latency** | Show histogram: mean 2.3μs, p99 4.1μs, max 8.7μs (under APS load) |
| 1:30-2:00 | **APS Isolation** | Start best-effort burners → critical partition unaffected (budget enforced) |
| 2:00-2:30 | **Message Passing** | MsgSend/MsgReceive: 0.8μs mean, priority inheritance demo |
| 2:30-2:45 | **Interrupt Latency** | Timer IRQ: 1.2μs mean, 3.4μs max |
| 2:45-3:00 | **Why QNX** | Microkernel + APS + PI + Resource Managers = deterministic by design |

---

## Test Plan

### Unit Tests (QNX Target)
- `test_ringbuffer.c` - Lock-free ring buffer correctness
- `test_aps_api.c` - Partition create/join/budget enforcement
- `test_msgpass.c` - Basic MsgSend/Receive/Pulse functionality

### Integration Tests
- `test_full_stack.sh` - Launch QEMU, run agents, verify `/dev/latency` output
- `test_dashboard_connect.sh` - Dashboard connects, receives data, displays charts

### Real-Time Measurement Harness (Required for Judging)
- `measure_latency.sh` - Runs 10M samples per mode, outputs statistical report
- **Outputs**: `results/latency_report.md` with:
  - Scheduling latency: min/mean/p50/p99/p999/max (μs)
  - Interrupt latency: min/mean/p50/p99/p999/max (μs)
  - Message passing: 0B/64B/1KB/4KB/64KB payload round-trip (μs)
  - Priority inheritance blocking time (μs)
  - APS partition switch overhead (μs)
  - Cross-core migration cost (μs)
- **Reproducible**: `./measure_latency.sh` from fresh clone produces same numbers ±10%

---

## Codelab Plan (for $3,500 Bonus)

**Title**: "Measuring Real-Time Scheduling Latency on QNX 8.0"
**Format**: Step-by-step tutorial (Markdown + code)
**Sections**:
1. **Setup** - QNX Everywhere account, SDP 8.0 install, QEMU target
2. **Hello Resource Manager** - Minimal `/dev/hello` returning "Hello QNX"
3. **High-Resolution Timing** - Using `ClockCycles()` and `SYSPAGE_ENTRY(qtime)`
4. **Measuring Thread Latency** - Periodic thread + timestamp collection
5. **Building the Histogram** - Lock-free ring buffer + percentile calculation
6. **Running on QEMU** - Full measurement, interpreting results
7. **Extending** - Add interrupt latency, message passing, APS

**Deliverable**: `CODELAB.md` + `codelab/` directory with complete source
**Publish**: GitHub Gist or separate repo, URL captured in `SUBMISSION.md`

---

## File Structure

```
qnx-realtime-latency-lab/
├── ARCHITECTURE.md
├── DECISIONS.md
├── STATE.md
├── LOG.md
├── LICENSE (MIT)
├── README.md
├── Makefile                 # QNX target build
├── package.json             # Host dashboard + proxy
├── src/
│   ├── resmgr/
│   │   ├── latency_resmgr.c
│   │   ├── latency_resmgr.h
│   │   └── ringbuffer.h
│   ├── agents/
│   │   ├── latency_producer.c
│   │   ├── latency_consumer.c
│   │   ├── aps_stresser.c
│   │   └── msgpass_bench.c
│   ├── common/
│   │   ├── latency_types.h
│   │   └── qnx_helpers.h
│   └── tests/
│       ├── test_ringbuffer.c
│       ├── test_aps_api.c
│       └── test_msgpass.c
├── dashboard/
│   ├── package.json
│   ├── vite.config.ts
│   ├── index.html
│   ├── src/
│   │   ├── main.tsx
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── LatencyChart.tsx
│   │   │   ├── APSPartitionView.tsx
│   │   │   ├── MsgPassBenchTable.tsx
│   │   │   ├── ConfigPanel.tsx
│   │   │   └── ExportPanel.tsx
│   │   ├── hooks/
│   │   │   └── useWebSocket.ts
│   │   └── styles/
│   │       └── index.css
│   └── public/
├── host/
│   ├── ws_proxy.js
│   └── package.json
├── scripts/
│   ├── launch_qemu.sh
│   ├── setup_qnx.sh
│   ├── measure_latency.sh
│   └── build_all.sh
├── codelab/
│   ├── CODELAB.md
│   ├── 01_setup/
│   ├── 02_hello_resmgr/
│   ├── 03_timing/
│   ├── 04_thread_latency/
│   ├── 05_histogram/
│   ├── 06_run_qemu/
│   └── 07_extend/
├── results/                 # Generated by measure_latency.sh
└── demo.mp4                 # Final demo video
```

---

## Risk Mitigation

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| QNX SDP download blocked (email/captcha) | High | Blocks target testing | **Fallback**: Develop host dashboard + codelab + resource manager code first; test on target later. Host tool category still valid. |
| QEMU QNX boot fails | Medium | No target demo | Test QNX boot early (PHASE 3). Document exact QEMU cmdline. |
| Real-time numbers not impressive | Low | Weak judging score | Use SCHED_FIFO priority 63, isolate CPUs, disable power management. Pre-validate on reference hardware if possible. |
| Dashboard WebSocket unstable | Medium | Demo recording fails | Build robust reconnection, buffer last N samples, fallback to polling `/dev/latency` via SSH. |
| Time runs out | Medium | Incomplete submission | Prioritize: 1) Resource manager + 1 agent + dashboard, 2) APS + msgpass, 3) Polish. Cut codelab if needed (but it's $3,500). |

---

## Next Steps (PHASE 3 → PHASE 4)

1. **PHASE 3**: Install QNX SDP 8.0, verify QEMU boot, run hello-world
2. **PHASE 4**: Implement components in priority order:
   - Week 1: Resource manager + latency_consumer + dashboard + QEMU integration
   - Week 2: latency_producer + APS stresser + msgpass_bench + measurement harness
   - Week 3: Polish, video, docs, codelab, submission pack
3. **Continuous**: Commit often, run tests, update STATE.md/LOG.md