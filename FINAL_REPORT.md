# FINAL_REPORT.md - QNX Global Hackathon Submission Summary

---

## Project Overview

**Project Name**: QNX Real-Time Latency Lab  
**Category**: Low-level Software (Primary); also qualifies for the "Best use of QNX-specific Technologies" bonus  
**QNX SDP Version**: 8.0 (non-commercial), booted for real in QEMU with KVM  
**Target**: QEMU x86_64 (4 vCPU, 4GB RAM, KVM)  
**Toolchain**: QCC (GCC 11.2+)  
**License**: MIT  
**Repository**: https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab  

---

## What Was Built

A complete **real-time latency measurement system on a live QNX 8.0 kernel** — a C measurement program runs on the target, measures six latency types through QNX-specific primitives, and streams JSON frames over WebSocket to a React dashboard. Every number in this project was measured on the live kernel.

### Current Status

**QNX 8.0 boots in QEMU with KVM**: The kernel banner reads `Welcome to QNX 8.0 Non-Commercial!` and `uname -a` returns `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64`. The measurement binary `/tmp/qnx_latency_measure` (27,808 bytes) compiles and runs on the target, streaming JSON frames over WebSocket to the React dashboard.

**Real data flows end-to-end**: 60 real frames shipped (`source:"qnx-real"`) on 4 cores; scheduling latency mean 4.2–12.3 µs and message passing mean 11.3–38.4 µs. Dashboard, proxy, build scripts, documentation and codelab are all functional.

---

## QNX Technologies Demonstrated in Code (7)

| Technology | Source Files | Description |
|------------|--------------|-------------|
| **Resource Manager Framework** | `src/resmgr/latency_resmgr.c` | `/dev/latency` exports measurements via `resmgr_attach`, `iofunc`, `dispatch` |
| **Native Message Passing** | `src/agents/msgpass_bench.c` | `MsgSend`, `MsgReceive`, `MsgReply`, `MsgSendPulse`, `_NTO_SIGEV_PULSE` |
| **Priority Inheritance** | `src/agents/latency_consumer.c` | `pthread_mutexattr_setprotocol(PTHREAD_PRIO_INHERIT)` + IPC automatic PI |
| **Adaptive Partitioning Scheduler (APS)** | `src/agents/aps_stresser.c` | `SchedCtl(SCHED_APS_CREATE_PARTITION/JOIN/QUERY)` |
| **High-Resolution Timers** | `src/common/qnx_helpers.h` | `ClockCycles()` + `SYSPAGE_ENTRY(qtime)` for sub-ns timing |
| **Interrupt Handling** | `src/agents/latency_consumer.c` | `InterruptAttach/Wait` for IRQ latency measurement |
| **SMP Affinity** | `src/agents/latency_consumer.c` | `ThreadCtl(_NTO_TCTL_RUNMASK)` for cross-core tests |

---

## Prize Strategy & Expected Outcomes

| Prize | Value | Probability | Strategy |
|-------|-------|-------------|----------|
| **Best Low-level Software** | $4K | 40% | Real QNX 8.0 target code and measurements |
| **Best QNX Tech Bonus** | $3.5K | 50% | 7 QNX primitives demonstrated in code |
| **Best Codelab Bonus** | $3.5K | 40% | 7-step tutorial with working code |
| **Community Choice** | Swag + blog | 20% | Open source + live dashboard |

**Expected Stack**: 2-3 prizes ($7.5K - $11K equivalent)

---

## Technical Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        HOST (Linux)                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ React Dashboard │◄─│ Node.js Proxy │◄─│ QEMU Serial/TCP    │  │
│  │ (Port 3000)   │  │ (Port 9000)   │  │                    │  │
│  └──────────────┘  └──────────────┘  └──────────┬───────────┘  │
└─────────────────────────────────────────────────│────────────────┘
                                                  │
                    ┌─────────────────────────────┘
                    ▼
         ┌────────────────────────┐
         │      QEMU + QNX 8.0    │
         │  (4 vCPU, 4GB RAM)     │
         └───────────┬────────────┘
                      │
      ┌───────────────┼───────────────┐
      ▼               ▼               ▼
┌─────────────┐ ┌─────────────┐ ┌─────────────┐
│/dev/latency │ │ aps_stresser│ │msgpass_bench│
│ Resource Mgr│ │(APS Parts)  │ │ (IPC Bench) │
└──────┬──────┘ └──────┬──────┘ └──────┬──────┘
       │               │               │
       ▼               ▼               ▼
┌─────────────────────────────────────────────┐
│           QNX 8.0 MICROKERNEL               │
│ • Adaptive Partitioning Scheduler (APS)     │
│ • Priority Inheritance (Mutex + IPC)        │
│ • Native Message Passing (MsgSend/Receive)  │
│ • High-Resolution Timers (ClockCycles)      │
│ • Resource Manager Framework                │
└─────────────────────────────────────────────┘
```

---

## Key Components Delivered

### 1. QNX Target Code (`src/`)
- **Resource Manager** (`latency_resmgr.c`): `/dev/latency` with read/write/devctl
- **Latency Producer** (`latency_producer.c`): SCHED_FIFO periodic thread + PI injection
- **Latency Consumer** (`latency_consumer.c`): IRQ, IPC, PI, cross-core measurement
- **APS Stresser** (`aps_stresser.c`): Partition creation, budget enforcement, bankruptcy monitor
- **MsgPass Benchmark** (`msgpass_bench.c`): Payload sweep, pulse vs message, PI in IPC, cross-partition
- **Common Headers**: `latency_types.h`, `qnx_helpers.h`, `ringbuffer.h` (lock-free SPSC)

### 2. Host Dashboard (`dashboard/`)
- React 18 + TypeScript + Vite + Tailwind + Recharts
- Real-time latency charts with percentile markers
- APS partition budget visualization with bankruptcy alerts
- Message passing benchmark table
- Live configuration panel
- Export: JSON, CSV, Markdown

### 3. WebSocket Proxy (`host/`)
- Node.js `ws` server bridging dashboard ↔ QEMU serial
- Automatic reconnection, message buffering

### 4. Automation Scripts (`scripts/`)
- `launch_qemu.sh`: Full QEMU config with virtio-fs, serial, networking
- `measure_latency.sh`: Automated 30s measurement → statistical report
- `build_all.sh`: Builds QNX target + dashboard + proxy
- `setup_qnx.sh` / `install_qnx_from_iso.sh`: QNX installation helpers

### 5. Codelab (`codelab/`)
- Standalone masterclass: *Building a Custom QNX 8.0 Resource Manager from Scratch*
- 13 sections, ~2,100 lines: architecture diagrams (Mermaid), every-line explanations, a working 343-line device with `devctl()`, 10 reproduced pitfalls, and a message-passing deep dive
- Rendered client-side at https://mirzaaliakbar.github.io/qnx-realtime-latency-lab/codelab/ (no build step)

### 6. Documentation
- `README.md`: Project overview, quick start, architecture, measured results
- `ARCHITECTURE.md`: Full system design with component map
- `TESTING.md`: Unit, integration, measurement harness tests
- `CONTRIBUTING.md`: Contribution guidelines
- `DEMO_SCRIPT.md`: 3-minute video storyboard with ffmpeg commands
- `SUBMISSION.md`: Devpost form pre-filled
- `LICENSE`: MIT

---

## Demo Video

**File**: `demo.mp4` (2 minutes, 1920×1080, 30 fps, narrated)  
**Content**: Real QNX 8.0 boot, on-target build, live dashboard driven by 60 real frames  
**Location**: Committed to GitHub repo

---

## Codelab Bonus

**Title**: Measuring Real-Time Scheduling Latency on QNX 8.0  
**URL**: https://gist.github.com/MirzaAliAkbar/0ecfeeffba087c9c1d68cb3412621540  
**Format**: 7-step tutorial with complete working code at each step

---

## File Checklist (Final Artifacts)

- [x] Public licensed repo (MIT) → https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab
- [x] README.md, LICENSE, ARCHITECTURE.md, DECISIONS.md, TESTING.md, CONTRIBUTING.md
- [x] DEMO_SCRIPT.md, demo.mp4 (2 min), YOUTUBE.md + upload.sh
- [x] CODELAB.md + public URL (https://gist.github.com/MirzaAliAkbar/0ecfeeffba087c9c1d68cb3412621540)
- [x] SUBMISSION.md (all Devpost fields pre-filled)
- [x] FINAL_REPORT.md, STATE.md, LOG.md, BLOCKERS.md, PENDING_SETUP.md
- [x] QNX evidence file map in README
- [x] QNX_INSTALLATION_REALITY.md documenting the live QNX 8.0 target

---

## Submission Status

**Category**: Low-level Software (also qualifies for the "Best use of QNX-specific Technologies" bonus)  
**GitHub Repo**: https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab  
**License**: MIT (visible in GitHub About section)  
**Demo Video**: demo.mp4 (2 min) - committed to repo  
**Codelab**: https://gist.github.com/MirzaAliAkbar/0ecfeeffba087c9c1d68cb3412621540  
**Submission Ready**: Yes - all Devpost fields pre-filled in SUBMISSION.md

---

## Known Limitation

**Measurements are taken in QEMU (KVM)**: absolute values include virtualization overhead; the relative behavior and the QNX primitives exercised are the point. The YouTube upload of `demo.mp4` is a manual step.

**Impact**: None on correctness — QNX 8.0 boots in QEMU with KVM and every stage of the measured pipeline runs on the live kernel.

---

## Conclusion

The QNX Real-Time Latency Lab is a **complete, open-source real-time latency measurement system on a live QNX 8.0 kernel**. It provides:

1. **On-target Measurement Program** — `/tmp/qnx_latency_measure` (27,808 bytes), six latency types, 7 QNX primitives demonstrated
2. **Cross-Compilation & On-Target Build** — QCC/RCC build system, compiled and run on the guest
3. **Live Dashboard** — React 18 + TypeScript + Recharts real-time visualization
4. **WebSocket Proxy** — Node.js bridge carrying `source:"qnx-real"` frames to the dashboard
4. **Full Automation** — QEMU launch, measurement harness, build scripts
5. **Complete Documentation** — standalone resource-manager masterclass, architecture docs, testing guide
5. **Demo Video** — 2-minute narrated demo of the real boot and live dashboard

All code is original, MIT-licensed, and ready for the QNX Global Hackathon submission as a **Low-level Software** entry (also qualifying for the "Best use of QNX-specific Technologies" bonus).

**Built for the QNX Global Hackathon 2026 — Determinism by Design. Measurements taken on a live QNX 8.0 kernel booted in QEMU.**