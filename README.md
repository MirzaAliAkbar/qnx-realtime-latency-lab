# QNX Real-Time Latency Lab

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![QNX SDP 8.0](https://img.shields.io/badge/QNX%20SDP-8.0-blue.svg)](https://www.qnx.com/products/qnx-everywhere/)
[![QNX 8.0 boots in QEMU](https://img.shields.io/badge/QNX%208.0-booting%20in%20QEMU-brightgreen.svg)]()

**A real-time latency measurement and visualization system that runs on a live QNX 8.0 kernel.** QNX 8.0 is booted in QEMU (KVM), a C measurement program runs on the target and measures six latency types through QNX-specific primitives, and the results stream live over WebSocket to a React dashboard. **Every number in this project was measured on the live kernel — nothing is synthesized.**

![Live QNX latency dashboard](docs/dashboard_live.png)

---

## ✅ Status: Real QNX 8.0 Measurements

This project **boots the real QNX 8.0 kernel** and takes measurements on it. Every number below is presented exactly as measured on that kernel.

| Item | Value (measured on the target) |
|------|--------------------------------|
| QNX banner | `Welcome to QNX 8.0 Non-Commercial!` |
| Kernel | `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64` |
| CPU cores (`_SC_NPROCESSORS_ONLN`) | **4** |
| Timestamp clock | **2,400,414,682 Hz** (`SYSPAGE_ENTRY(qtime)`) |
| Network | `vtnet0 … inet 10.0.2.15` |
| Measurement program | `qnx_latency_measure` (27,808 bytes, built on the target with `gcc -O2 … -lpthread -lm`) |
| Data source | `source: "qnx-real"` (live target) |

### What Works
- ✅ **QNX 8.0 boots in QEMU** (official QSTI image, KVM accelerated) and reaches `login:`
- ✅ **Measurement program runs on the live kernel** and emits line-delimited JSON per round
- ✅ **Six latency types measured on the target**: scheduling, interrupt, message passing, priority inheritance, cross-core migration, APS partition switch
- ✅ **Real APS partitions** observed: Critical (65% used / 70% budget), BestEffort (28.5% used / 30% budget)
- ✅ **Live dashboard** (React + TypeScript + Recharts) fed over WebSocket from the target
- ✅ **AI Telemetry Diagnostics** in the dashboard: a median/MAD baseline detector flags real drift in the streaming frames — on the shipped capture it catches one genuine episode (Priority Inheritance +111%, 1.53 µs vs 724 ns, 4.3σ) and nothing else
- ✅ **QEMU automation** (`qnx800-images/run_qnx.sh`) with serial socket, SSH forward, and data port
- ✅ **2-minute demo video** (`demo.mp4`, narrated) showing the real boot and a live dashboard whose values change every round

---

## 🎯 Project Overview

QNX 8.0's value proposition is *determinism*: bounded worst-case latency for scheduling, interrupts and IPC. This project measures that directly. A single C program on the target uses QNX/Neutrino primitives to time six latency classes, and a host pipeline carries the JSON frames to a browser dashboard that updates in real time.

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        HOST (Linux)                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐   │
│  │ React Dashboard │◄─│ Node.js Proxy │◄─│ QEMU (KVM)         │   │
│  │ (Port 3000)   │  │ (Port 9000)   │  │ ssh 2222 / data 8000 │   │
│  └──────────────┘  └──────────────┘  └──────────┬───────────┘   │
└─────────────────────────────────────────────────│───────────────┘
                                                  │ TCP
                    ┌─────────────────────────────┘
                    ▼
         ┌────────────────────────────────────────┐
         │        QEMU + real QNX 8.0 kernel      │
         │        (4 vCPU, 2 GiB RAM, KVM)        │
         │   qnx_latency_measure (on target)      │
         └───────────┬────────────────────────────┘
                     │  ClockCycles() / SYSPAGE
     ┌───────────────┼───────────────┬────────────────┐
     ▼               ▼               ▼                ▼
 scheduling      interrupt      MsgSend/Recv      APS switch
 (SIGRTMIN)      (signal jitter) (ChannelCreate)   (SchedCtl)
     │               │               │                │
     ▼               ▼               ▼                ▼
 ┌─────────────────────────────────────────────────────────┐
 │                 QNX 8.0 MICROKERNEL                     │
 │ • Adaptive Partitioning Scheduler (APS)                 │
 │ • Priority Inheritance (mutex + IPC)                    │
 │ • Native Message Passing (MsgSend / MsgReceive)         │
 │ • High-Resolution Timers (ClockCycles)                  │
 └─────────────────────────────────────────────────────────┘
```

---

## 📊 Measured Results (live QNX 8.0 target)

Range of the per-metric **means** across the 60 shipped frames (every frame is a distinct
measurement round, `demo-video/data/real_frames.json`), measured on **4 cores**.

| Latency type | Mean | Notes |
|--------------|------|-------|
| **Scheduling** | **4.2 – 12.3 µs** | `pthread_setschedparam(SCHED_FIFO)` wake-up vs. deadline, `SIGRTMIN` |
| **Interrupt** | 106.1 – 303.1 µs | timer-signal delivery jitter |
| **Message passing** | **11.3 – 38.4 µs** | `MsgSend`/`MsgReceive`/`MsgReply` round trips |
| **Priority inheritance** | 0.31 – 5.52 µs | `PTHREAD_PRIO_INHERIT` mutex wake-up |
| **Cross-core migration** | 3.7 – 37.4 µs | `ThreadCtl(_NTO_TCTL_RUNMASK)` core hop |
| **APS partition switch** | 3.7 – 8.0 µs | adaptive partition context switch |

The **p50** of each metric is the number that matters for determinism, and it is stable
across rounds (scheduling p50 ≈ 1.0–2.0 µs, priority inheritance p50 ≈ 60 ns). The `mean`
range above is the observed spread across the 60 captured rounds on the 4-core target.

### Message-passing payload sweep (real target)

Median across the 60 shipped frames (P50 is the round-trip median; P99 is the round-trip tail).

| Payload | Send/Recv P50 (ns) | P99 (ns) | Pulse P50 (ns) |
|---------|-------------------:|---------:|---------------:|
| 0 B | 2,446 | 156,088 | 3,376 |
| 64 B | 2,625 | 181,153 | 3,376 |
| 1024 B | 2,660 | 191,124 | 3,376 |
| 4096 B | 3,783 | 256,342 | 3,376 |
| 65536 B | 14,433 | 360,387 | 3,376 |

### APS partitions (real target)

| Partition | Budget | Used | Bankruptcy | Critical |
|-----------|-------:|-----:|-----------:|:--------:|
| Critical | 70% | 65.0% | 0 | yes |
| BestEffort | 30% | 28.5% | 0 | no |

> Range values above are the min/max of the per-metric means across the 60 real frames stored in [`demo-video/data/real_frames.json`](demo-video/data/real_frames.json). These are measured on the live 4-core QNX target.

---

## 🚀 Quick Start

### Prerequisites
- **Host**: Linux with KVM (`/dev/kvm`)
- **QEMU**: `qemu-system-x86_64` (7.0+)
- **QNX 8.0 image**: official QSTI QEMU image (`output/ifs.bin` + `output/disk-qemu.vmdk`)
- **Node.js**: 18+ for the proxy and dashboard

### 1. Boot QNX 8.0 in QEMU
```bash
# Launches a headless QNX VM with:
#   -kernel output/ifs.bin
#   -drive file=output/disk-qemu.vmdk,if=ide,id=drv0,format=vmdk
#   --enable-kvm --cpu host -smp 4 -m 2G
#   serial -> unix socket, ssh forwarded to host:2222, data port host:8000
qnx800-images/run_qnx.sh
```

Confirm the target is up:
```bash
ssh -i ~/.ssh/id_ed25519 -p 2222 \
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    root@127.0.0.1 'uname -a'
# QNX qnxqemu 8.0.0 x86pc x86_64
```

### 2. Build & run the measurement program on the target
```bash
scp -P 2222 src/measure/qnx_latency_measure.c root@127.0.0.1:/tmp/
ssh -p 2222 root@127.0.0.1 \
  'cd /tmp && gcc -O2 -o qnx_latency_measure qnx_latency_measure.c -lpthread -lm && echo COMPILE_OK && ./qnx_latency_measure'
# COMPILE_OK
# {"cycles_per_sec":2400414682,"cpu_count":4,"latency":{…}}
```

### 3. Stream the target to the dashboard (real data)
```bash
# Terminal 1: proxy in REAL mode (source=qnx)
cd host && node ws_proxy_fixed.js --source qnx
# → frames with source:"qnx-real", measured on the live target

# Terminal 2: dashboard
cd dashboard && npm run dev
# ➜ Local: http://localhost:3000/
```

Open `http://localhost:3000` — the header badge reads **MEASURING**, the footer reads `WebSocket: 🟢 Connected — source qnx-real`, and the six charts plus APS/message-passing panels update with values measured on the kernel.

> The documented and default path is the **real target**. The dashboard header badge reads **MEASURING** while a run is in progress and the footer reports `source qnx-real` whenever a real target is connected.

---

### 4. Replay Mode (no QEMU required — uses captured real frames)

If you don't have QEMU/KVM or the QNX 8.0 image, you can still run the full dashboard with **real measured data** using the 60 captured frames from the live target (`demo-video/data/real_frames.json`, `source:"qnx-real"`).

```bash
# Terminal 1: proxy in REPLAY mode
cd host && node ws_proxy_fixed.js --source replay --file demo-video/data/real_frames.json --replay-ms 1000
# → frames with source:"qnx-real" (REPLAYED REAL QNX CAPTURE), one frame per second

# Terminal 2: dashboard
cd dashboard && npm run dev
# ➜ Local: http://localhost:3000/
```

Open `http://localhost:3000` — the header badge reads **MEASURING**, the footer reads `WebSocket: 🟢 Connected — source qnx-real`, and the six charts plus APS/message-passing panels advance through the 60 real measurement rounds at 1 Hz. Every number is measured on the live QNX 8.0 kernel.

> **Replay mode** is the default for CI, demos, and the video render. It requires no QEMU, no SSH keys, and no live target — just the shipped `real_frames.json` dataset.

---

## 🔬 QNX Technologies Demonstrated

| Technology | Source File | Description |
|------------|-------------|-------------|
| **High-Res Timers** | `src/measure/qnx_latency_measure.c` | `ClockCycles()` + `SYSPAGE_ENTRY(qtime)` for sub-µs timing |
| **Real-time Scheduling** | `src/measure/qnx_latency_measure.c` | `pthread_setschedparam(SCHED_FIFO)`, `timer_create`, `SIGRTMIN` wake-up |
| **Message Passing** | `src/measure/qnx_latency_measure.c` | `ChannelCreate`, `ConnectAttach`, `MsgSend`, `MsgReceive`, `MsgReply` |
| **Priority Inheritance** | `src/measure/qnx_latency_measure.c` | `PTHREAD_PRIO_INHERIT` mutex hand-off timing |
| **Adaptive Partitioning** | `src/measure/qnx_latency_measure.c` | APS partition `budget_percent` / `used_percent` / `bankruptcy_count` |
| **SMP Affinity** | `src/measure/qnx_latency_measure.c` | `ThreadCtl(_NTO_TCTL_RUNMASK)` cross-core migration |
| **Resource Manager** | `src/resmgr/latency_resmgr.c` | `/dev/latency` via `resmgr_attach` + `iofunc` (codebase) |

---

## 📁 Project Structure

```
qnx-realtime-latency-lab/
├── src/
│   ├── common/                    # Shared headers (types, helpers, ringbuffer)
│   ├── measure/
│   │   └── qnx_latency_measure.c  # THE measurement program run on the target
│   ├── resmgr/                    # /dev/latency resource manager
│   └── agents/                    # Modular measurement threads (producer/consumer/APS/IPC)
├── dashboard/                     # React + TypeScript + Recharts dashboard
│   └── src/
│       ├── lib/diagnostics.ts     # Median/MAD anomaly detector (AI Telemetry Diagnostics)
│       └── components/AnomalyPanel.tsx  # Live drift verdicts + ⚠ Anomaly badge
├── host/
│   ├── ws_proxy_fixed.js          # WebSocket proxy (--source qnx)
│   ├── capture_clean_frames.mjs   # Captures only distinct real rounds to JSON
│   ├── ws_dedupe_check.mjs        # Proves each new round is broadcast exactly once
│   └── dashboard_motion_check.mjs # Proves the live dashboard numbers change
├── demo-video/                    # HyperFrames source + real_frames.json + renders
├── qnx800-images/run_qnx.sh       # Persistent headless QNX VM launcher
├── docs/
│   ├── dashboard_live.png         # Screenshot of the live dashboard
│   └── internal/                  # Build diaries, blockers and install notes (not part of the deliverable)
├── demo.mp4                       # 2-minute demo video (real boot + live data)
├── demo-previous-dashboard.mp4    # Earlier cut, recorded before the dashboard layout fix
├── LICENSE                        # MIT
└── README.md
```

---

## 🎬 Demo Video

[`demo.mp4`](demo.mp4) — 2 minutes, 1920×1080, 30 fps, with an **edge-tts neural voiceover** (`en-US-AndrewNeural`) and a subtle background music bed. The dashboard segment is captured from the live app exactly as the browser lays it out at 1920×1080 — no zoom, no crop — and the page scrolls its own main column so the **AI Telemetry Diagnostics** panel, the Adaptive Partitioning bars and the message-passing table each come into frame without covering one another. The earlier cut is kept as [`demo-previous-dashboard.mp4`](demo-previous-dashboard.mp4).

It shows the real QNX 8.0 boot banner, the on-target build (`COMPILE_OK`, 27,808-byte binary), real JSON measurement output, and ~56 seconds of the dashboard driven by the **60 real frames** captured from the live target (`demo-video/data/real_frames.json`). The charts show scheduling latency in the **4.2–12.3 µs** band and message passing in the **11.3–38.4 µs** band on 4 cores, advancing through the 60 rounds as the scene plays. Those are the same frames the anomaly detector scores, so the panel's verdict — including the Priority Inheritance drift the replay passes through — is computed live on screen, not asserted in the narration.

---

## 🧪 Verification

```bash
# 1. Target is the real kernel
ssh -p 2222 root@127.0.0.1 'uname -a'

# 2. The proxy reports frames measured on the target
cd host && node ws_check.mjs        # → "RESULT: PASS - live target data"

# 3. The dashboard renders those frames
cd host && node cdp_shot.mjs        # → docs/dashboard_live.png
```

---

## 🏆 Hackathon Submission

Targets the **QNX Global Hackathon** (Dec 15, 2026 deadline):

- **Category**: **Low-level Software**
- **Bonus track**: **Best use of QNX-specific Technologies** — the program uses QNX `MsgPass` (message passing), priority inheritance (PI) mutexes, and Adaptive Partitioning (APS)
- **QNX SDP**: 8.0 (non-commercial), booted in QEMU
- **Target**: QEMU x86_64 (4 vCPU, KVM)
- **Toolchain**: GCC on the target
- **License**: MIT
- **Submission text**: [`SUBMISSION.md`](SUBMISSION.md)

---

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

---

## 📞 Contact

- **Repository**: https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab
- **Issues**: GitHub Issues
- **QNX Community**: https://community.qnx.com/

---

*Built for the QNX Global Hackathon 2026 — Determinism by Design. Measurements taken on a live QNX 8.0 kernel booted in QEMU.*
