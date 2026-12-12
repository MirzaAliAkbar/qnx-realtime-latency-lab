# Measuring Real-Time Scheduling Latency on QNX 8.0

**A complete tutorial for building a real-time latency measurement system on QNX SDP 8.0**

---

## Table of Contents

1. [Prerequisites & Setup](01_setup/README.md)
2. [Hello Resource Manager](02_hello_resmgr/README.md)
3. [High-Resolution Timing with ClockCycles()](03_timing/README.md)
4. [Measuring Thread Scheduling Latency](04_thread_latency/README.md)
5. [Building a Lock-Free Histogram](05_histogram/README.md)
6. [Running on QEMU](06_run_qemu/README.md)
7. [Extending: Interrupt Latency, IPC, APS](07_extend/README.md)

---

## Overview

This codelab teaches you how to measure **real-time scheduling latency** on QNX 8.0 — the time between when a thread becomes ready to run and when it actually starts executing. This is the fundamental metric that separates real-time OSes from general-purpose OSes.

### What You'll Build

By the end of this codelab, you'll have:

1. A **QNX Resource Manager** (`/dev/latency`) that exports latency measurements
2. A **high-priority periodic thread** that measures its own scheduling latency
3. A **lock-free ring buffer** for passing samples between threads
4. A **histogram** with percentile computation (P50, P99, P99.9, etc.)
5. A **complete measurement harness** that runs on QEMU

### Why QNX?

QNX's microkernel architecture provides deterministic scheduling because:

- **Microkernel**: Scheduler is tiny and non-preemptible
- **Priority Inheritance**: Built into mutexes, prevents priority inversion
- **Adaptive Partitioning (APS)**: Guarantees CPU budgets for critical workloads
- **Native Message Passing**: `MsgSend/MsgReceive` with priority inheritance
- **High-Resolution Timers**: `ClockCycles()` with sub-nanosecond resolution

---

## Prerequisites

- **Host**: Linux (tested on Ubuntu 22.04+, Arch, Fedora)
- **QNX SDP 8.0**: Free tier from [qnx.com/everywhere](https://www.qnx.com/products/qnx-everywhere/)
- **QEMU**: 7.0+ with x86_64 support
- **Build Tools**: `make`, `gcc` (host), `qcc` (QNX target)

---

## Quick Start (TL;DR)

```bash
# 1. Install QNX SDP 8.0 and source environment
source /opt/qnx/8.0/qnxsdp-env.sh

# 2. Clone this repository
git clone https://github.com/yourusername/qnx-realtime-latency-lab
cd qnx-realtime-latency-lab

# 3. Build for QNX target
make CONFIG=release

# 4. Launch QEMU with QNX 8.0
./scripts/launch_qemu.sh

# 5. In QEMU, run the resource manager
# (auto-starts on boot via /etc/rc.d/rc.local)

# 6. On host, start dashboard
cd dashboard && npm install && npm run dev

# 7. Open http://localhost:3000 to see real-time latency charts!
```

---

## Learning Objectives

After completing this codelab, you will be able to:

- [ ] Write a QNX Resource Manager using `resmgr_attach()` and `iofunc` layer
- [ ] Use `ClockCycles()` and `SYSPAGE_ENTRY(qtime)` for nanosecond timing
- [ ] Create real-time threads with `pthread_create()` + `SCHED_FIFO`
- [ ] Implement lock-free data structures with C11 atomics
- [ ] Measure scheduling latency, interrupt latency, and IPC latency
- [ ] Configure Adaptive Partitioning Scheduler (APS) for workload isolation
- [ ] Build a complete measurement-to-dashboard pipeline

---

## Project Structure

```
qnx-realtime-latency-lab/
├── src/
│   ├── common/           # Shared headers (latency_types.h, qnx_helpers.h, ringbuffer.h)
│   ├── resmgr/           # /dev/latency resource manager
│   └── agents/           # Measurement threads (producer, consumer, APS, IPC)
├── dashboard/            # React + TypeScript real-time dashboard
├── host/                 # WebSocket proxy (Node.js)
├── scripts/              # QEMU launch, measurement harness
├── codelab/              # This tutorial (7 steps)
└── Makefile              # QNX target build system
```

---

## Key QNX Concepts Covered

| Concept | QNX API | Step |
|---------|---------|------|
| Resource Manager | `resmgr_attach`, `iofunc_attr_t`, `dispatch_create` | 2, 5 |
| High-Res Timing | `ClockCycles`, `SYSPAGE_ENTRY(qtime)` | 3 |
| Real-Time Scheduling | `pthread_setschedparam`, `SCHED_FIFO` | 4 |
| Priority Inheritance | `pthread_mutexattr_setprotocol(PTHREAD_PRIO_INHERIT)` | 4, 7 |
| Message Passing | `ChannelCreate`, `MsgSend`, `MsgReceive`, `MsgReply` | 7 |
| Adaptive Partitioning | `SchedCtl(SCHED_APS_*)` | 7 |
| Interrupt Handling | `InterruptAttach`, `InterruptWait` | 7 |

---

## License

This codelab is released under the MIT License. See [LICENSE](../LICENSE) for details.

---

## Next Step

→ [Step 1: Prerequisites & Setup](01_setup/README.md)