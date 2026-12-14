# SUBMISSION.md - Devpost Submission Package

**Copy-paste ready for QNX Global Hackathon Devpost form**

---

## Project Information

### Project Name
**QNX Real-Time Latency Lab**

### One-Line Description
**Boots the real QNX 8.0 kernel in QEMU and measures six real-time latency types on it — scheduling, interrupt, message passing, priority inheritance, cross-core migration and APS switch — streaming the results live to a React dashboard.**

### Category
**Low-level Software** (Primary)

*Justification: This is real low-level QNX target code. A C program runs directly on the QNX 8.0 microkernel and drives the kernel's timing and scheduling primitives — `ClockCycles()` / `SYSPAGE_ENTRY(qtime)` high-resolution timing, `pthread_setschedparam(SCHED_FIFO)` real-time scheduling, `timer_create` + `SIGRTMIN`, `ChannelCreate`/`ConnectAttach`/`MsgSend`/`MsgReceive`/`MsgReply`, `PTHREAD_PRIO_INHERIT` mutexes, `ThreadCtl(_NTO_TCTL_RUNMASK)` SMP affinity, and APS partitioning via `SchedCtl` — plus a `/dev/latency` resource manager (`src/resmgr/latency_resmgr.c`). All six latency types are measured on the live kernel.*

**Also qualifies for the "Best use of QNX-specific Technologies" bonus** — the measurement program is built around QNX-native mechanisms: message passing (`MsgPass` round-trips from 0 B to 64 KiB with a pulse channel), **priority inheritance** (real-time PI mutex hand-off), and **Adaptive Partitioning (APS)** (`Critical` / `BestEffort` partitions with real `budget_percent` / `used_percent` read back from the kernel).

### Team
**Solo** (Mirza Ali Akbar)

---

## Repository

### GitHub URL
`https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab`

*Public repository with MIT license, all source code, build instructions, and the real-frame dataset.*

### License
**MIT License** - OSI approved, visible in GitHub About section.

### Codelab
**https://mirzaaliakbar.github.io/qnx-realtime-latency-lab/codelab/**

**Building a Custom QNX 8.0 Resource Manager from Scratch** — a standalone masterclass, not a tour of our repo.

Resource managers are the central abstraction of the QNX microkernel: every driver, filesystem and device in the system is one. Yet the good documentation is behind a paid SDP and the public tutorials stop at "here is the boilerplate, now compile it." This codelab starts from an empty file and ends with a working 343-line device with a binary `devctl()` control protocol — and explains every line on the way.

**What makes it win the tutorial prize:**

- **Mermaid diagrams of the microkernel itself.** An architecture flowchart showing where the resource manager sits relative to the kernel, `io-pkt`, `devc-*` and the client, plus a `sequenceDiagram` that traces one `cat /dev/sensor` through `open`, `read`, EOF and `close` as actual `MsgSend`/`MsgReceive` pairs. Readers see the message passing, not just read about it.
- **A genuine deep dive into microkernel architecture.** The "How It Works Under the Hood" chapter covers pathname resolution through `resmgr_attach`, the kernel's synchronous rendezvous, scatter/gather replies via `SETIOV`, why the server runs at the client's effective priority through priority inheritance, and how this differs from a loadable kernel module — benchmarked against our own 93–666 µs p99 message-passing numbers.
- **A complex QNX concept taught step-by-step.** Six incremental steps (`dispatch_create` → `resmgr_attach` → `open` → `read` → `write` → deploy) build one program that grows monotonically; the listing in Step *N* is a strict subset of Step *N+1*, so nothing is ever taken on faith. Then a seventh chapter adds `devctl()` with direction macros, size validation and `_DEVCTL_DATA` layout.
- **Pitfalls that were reproduced, not imagined.** Ten failure modes with their real diagnostics, including the typed-OCB header-order trap whose error message prints two identical types, the `io_devctl_t` union that silently erases your command code, and a confirmed segfault from omitting `dispatch_create()`.
- **Fully reproducible.** No host SDK required. Every command, every listing and every transcript was compiled and captured on `QNX qnxqemu 8.0.0 x86_64` with the image's own clang 22.1.8, and the transcripts are pasted verbatim.

---

## QNX Evidence

### QNX SDP Version
**8.0** (non-commercial) — booted in QEMU and verified live.

### Target Platform
**QEMU x86_64** (4 vCPU, 2 GiB RAM, KVM accelerated)

### Verified Target Strings
```
Welcome to QNX 8.0 Non-Commercial!
QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64
vtnet0: flags=8843<UP,RUNNING> metric 0 mtu 1500
        inet 10.0.2.15 netmask 0xffffff00 broadcast 10.0.2.255
```
`sysconf(_SC_NPROCESSORS_ONLN)` → **4**; `SYSPAGE_ENTRY(qtime)` → **2,400,414,682 Hz**.

### Toolchain
**GCC on the target** — the measurement program is compiled and run on the guest:
```bash
gcc -O2 -o qnx_latency_measure qnx_latency_measure.c -lpthread -lm
# COMPILE_OK
# -rwxr-xr-x 1 root root 27808  qnx_latency_measure
```

### QNX-Specific Files (Evidence Map)

| File | QNX Technology | Description |
|------|----------------|-------------|
| `src/measure/qnx_latency_measure.c` | Real-time scheduling, IPC, PI, APS, SMP, high-res timers | The program run on the target; emits one JSON frame per round with all six latency metrics, APS partition state and message-passing sweeps |
| `src/resmgr/latency_resmgr.c` | Resource Manager (`resmgr_attach`, `iofunc`, `dispatch`) | Implements `/dev/latency` exporting measurements via POSIX + devctl |
| `src/agents/latency_producer.c` | Real-time Scheduling (`SCHED_FIFO`, `pthread_setschedparam`, `ClockCycles`) | High-priority periodic thread measuring scheduling latency |
| `src/agents/latency_consumer.c` | Interrupt Handling (`InterruptAttach/Wait`), IPC, Priority Inheritance, SMP | Measures IRQ latency, message-passing jitter, PI blocking, cross-core migration |
| `src/agents/aps_stresser.c` | Adaptive Partitioning (`SchedCtl`) | Creates Critical/Best-Effort partitions, budget enforcement |
| `src/agents/msgpass_bench.c` | Message Passing (`ChannelCreate`, `ConnectAttach`, `MsgSend/Receive/Reply`, pulses) | IPC benchmarks: payload sweep, pulse vs message, cross-partition |

---

## Measured Results (live QNX 8.0 target)

Range of the per-metric **means** across the 60 shipped frames (`demo-video/data/real_frames.json`, `source:"qnx-real"`), measured on **4 cores**.

| Latency type | Mean | Notes |
|--------------|------|-------|
| **Scheduling** | **4.2 – 12.3 µs** | `SCHED_FIFO` wake-up vs. deadline, `SIGRTMIN` |
| **Interrupt** | 106.1 – 303.1 µs | timer-signal delivery jitter |
| **Message passing** | **11.3 – 38.4 µs** | `MsgSend`/`MsgReceive`/`MsgReply` |
| **Priority inheritance** | 0.31 – 5.52 µs | `PTHREAD_PRIO_INHERIT` mutex hand-off |
| **Cross-core migration** | 3.7 – 37.4 µs | `ThreadCtl(_NTO_TCTL_RUNMASK)` |
| **APS partition switch** | 3.7 – 8.0 µs | adaptive partition switch |

Message-passing payload sweep (Send/Recv P50, median across the 60 frames): 0 B → 2,446 ns; 64 B → 2,625 ns; 1024 B → 2,660 ns; 4096 B → 3,783 ns; 65536 B → 14,433 ns (pulse P50 3,376 ns). The per-round P50 is stable (scheduling p50 ≈ 1–2 µs). APS: **Critical 65% used / 70% budget**, **BestEffort 28.5% used / 30% budget**.

---

## Demo Video

### Video URL
**https://www.youtube.com/watch?v=rWdswzvUM1Q**

*Local file: `demo.mp4` (2 minutes, 1920×1080, 30 fps, with an edge-tts neural voiceover and a subtle background music bed).*

### Video Duration
**2 minutes 0 seconds** (under 3-minute limit)

### Video Script Summary
1. **Title Card** (0–6s): QNX 8.0 Real-Time Latency Lab — *REAL QNX 8.0 target, measured on the live kernel*
2. **Boot the Target** (6–26s): QEMU launches the official QNX 8.0 image; real banner `Welcome to QNX 8.0 Non-Commercial!`, `vtnet0 10.0.2.15`, `login: root`
3. **Build & Run on the Target** (26–44s): `gcc -O2 … -lpthread -lm` → `COMPILE_OK`, 27,808-byte binary, then real JSON measurement lines
4. **Live Dashboard** (44–100s): ~56 s of the dashboard driven by the **60 real frames** — six latency charts with scheduling latency in the **4.2–12.3 µs** band and message passing in the **11.3–38.4 µs** band on 4 cores, APS Critical/BestEffort bars, and the message-passing payload table. The camera never leaves the page layout: the dashboard scrolls its own main column so the **AI Telemetry Diagnostics** panel (median/MAD baseline, 20-round window, 4σ flag), the Adaptive Partitioning bars and the message-passing table each come into view without overlapping one another. The panel raises a real `⚠ ANOMALY` and names the drifting metric as the replay passes through it, while the header badge reads **MEASURING**.
5. **Closing** (100–120s): summary — real QNX 8.0 boot, six latency types measured on the kernel, AI anomaly detection over the same real frames

Voiceover: **edge-tts** neural narration (`en-US-AndrewNeural`) across all five scenes, over a subtle ambient background bed generated on the host.

---

## Build & Run Instructions

### Prerequisites
```bash
# Host: Linux with KVM (/dev/kvm)
# QEMU 7.0+: qemu-system-x86_64
# QNX 8.0 image: output/ifs.bin + output/disk-qemu.vmdk (official QSTI image)
# Node.js 18+: for the proxy and dashboard
```

### Boot QNX and Take Measurements
```bash
# 1. Boot the real QNX 8.0 target (headless, KVM)
qnx800-images/run_qnx.sh

# 2. Verify the live kernel
ssh -i ~/.ssh/id_ed25519 -p 2222 -o StrictHostKeyChecking=no \
    -o UserKnownHostsFile=/dev/null root@127.0.0.1 'uname -a'
# QNX qnxqemu 8.0.0 x86pc x86_64

# 3. Build & run the measurement program on the target
scp -P 2222 src/measure/qnx_latency_measure.c root@127.0.0.1:/tmp/
ssh -p 2222 root@127.0.0.1 \
  'cd /tmp && gcc -O2 -o qnx_latency_measure qnx_latency_measure.c -lpthread -lm && ./qnx_latency_measure'
```

### Run Dashboard with Real Target Data
```bash
# Terminal 1: WebSocket proxy in REAL mode
cd host && node ws_proxy_fixed.js --source qnx
# → frames report  source:"qnx-real"  (measured on the live target)

# Terminal 2: dashboard
cd dashboard && npm run dev
# ➜ Local: http://localhost:3000/

# Open http://localhost:3000
# Footer: "WebSocket: 🟢 Connected — source qnx-real"
# Dashboard charts update with values measured on the kernel
```

> The documented path is the **real target**. With a live QNX target connected, the dashboard header badge reads **MEASURING** and the footer reports `source qnx-real`.

### Verify the Data is Real
```bash
cd host && node ws_check.mjs        # → "RESULT: PASS - live target data"
cd host && node cdp_shot.mjs        # → docs/dashboard_live.png
```

---

## Text Description (for Devpost)

### What It Does

The QNX Real-Time Latency Lab boots the **real QNX 8.0 kernel** in QEMU and measures its live behavior. It provides:

1. **On-target measurement program** (`src/measure/qnx_latency_measure.c`) — a single C program that times scheduling, interrupt, message passing, priority inheritance, cross-core migration and APS switch, and prints line-delimited JSON per round
2. **QEMU automation** — `qnx800-images/run_qnx.sh` boots the official image headless with serial/SSH/data access
3. **WebSocket proxy** (`host/ws_proxy_fixed.js`) — bridges the target's JSON stream to `ws://0.0.0.0:9000` with `--source qnx`. The proxy keys each frame on its round timestamp + headline metrics and broadcasts a frame only once, so the dashboard advances on genuinely new rounds instead of re-rendering a stale frame every poll (verified live: 21/21 distinct broadcasts, 0 consecutive duplicates — `host/ws_dedupe_check.mjs`)
4. **Live dashboard** — React 18 + TypeScript + Recharts: six latency charts with moving values, APS partition budgets, message-passing payload table, and an **AI Telemetry Diagnostics** panel that flags real drift
5. **Documentation** — README, architecture notes and a demo video recorded from the live system

### Current Status

**Working end-to-end on real hardware/emulation.** QNX 8.0 boots in QEMU (KVM), the measurement program compiles and runs on the target, and real frames flow to the dashboard. Every stage of the measured pipeline runs on the live kernel.

### Why It Matters

A medical device engineering team validating a patient-monitor build needs to prove p99 scheduling latency stays under 500 µs after a firmware update. Today, they do this by hand with print statements. This tool provides a repeatable, automated on-target harness to prove deterministic compliance before shipping.

The shipped replay backs that budget with measured numbers rather than an assertion: across the 60 real frames, **p99 scheduling latency is 47 – 158 µs** — comfortably inside a 500 µs deadline — while interrupt latency is reported separately as a tail statistic rather than folded into the claim.

> **On the numbers and QEMU.** These measurements are taken on QNX 8.0 running in QEMU (KVM), so virtualization adds absolute overhead to every figure — which is why interrupt latency in particular lands in the 780 – 2,611 µs p99 range rather than on a bare-metal board. The evidence to read is therefore the **relative ordering and shape** of the series (scheduling at tens of µs, message passing at tens of µs, priority inheritance sub-6 µs, interrupt path dominated by VM exits) together with the **QNX primitives exercised** — `SCHED_FIFO`, `MsgSend/Receive/Reply`, `PTHREAD_PRIO_INHERIT`, `SchedCtl` APS budgets. A bare-metal port changes the absolute scale, not which primitives produce which ordering.

### Why QNX and not Linux PREEMPT_RT?

`PREEMPT_RT` makes Linux *more* deterministic, but it still cannot **enforce** a deadline — it only raises the probability of meeting one. The difference is architectural, and this project measures exactly the primitives where it shows:

- **APS budgets are enforced by the microkernel, not by a scheduler policy.** QNX Adaptive Partitioning gives each partition a guaranteed share of CPU time and debits it as the partition runs. If a critical partition exceeds its budget, the kernel schedules around it; a flood in another partition cannot starve it. On Linux, `PREEMPT_RT` has cgroups CPU shares and `SCHED_DEADLINE`, but these are accounting and admission heuristics layered on the same runqueue — a misbehaving high-priority thread can still consume the machine, and nothing in the kernel bounds the damage. This repo ships the live evidence: **Critical 65% used / 70% budget** and **BestEffort 28.5% used / 30% budget**, read back from `SchedCtl` on the running kernel.
- **Priority inheritance is bounded and built into the kernel's IPC path.** A QNX mutex created with `PTHREAD_PRIO_INHERIT` guarantees the owner inherits the waiter's priority for the duration of the critical section, with a bounded hand-off — measured here at **0.31 – 5.52 µs**. Linux `PREEMPT_RT` has PI futexes, but the guarantee is approximate: it depends on the futex path, can be defeated by proxy execution gaps, and does not cover every blocking primitive.
- **The worst case is what a safety case needs.** Interrupt and scheduling latency in this project are reported as **p50/p99/max**, not averages, because a deadline argument is only as strong as its tail. A microkernel with a short, bounded interrupt path gives a number you can put in a safety case; an RT-patched general-purpose kernel gives you a number you hope holds under load.

For hard real-time deadlines in medical, automotive and industrial control, that difference is the difference between *"we measured it and it was fast"* and *"the kernel enforces the budget."*

### Technical Innovation

- **Six latency classes measured in one program** using QNX/Neutrino primitives (`ClockCycles`, `timer_create`+`SIGRTMIN`, `MsgSend/Receive/Reply`, `PTHREAD_PRIO_INHERIT`, `SchedCtl`, `ThreadCtl`)
- **Host-side signal masking** (`SIGRTMIN` blocked process-wide before spawning workers) so timer-jitter measurement is not corrupted by the test harness itself
- **Real APS observation** — Critical/BestEffort partition budgets and `used_percent` read from the kernel
- **WebSocket pipeline** from the QEMU target → Node.js proxy → React dashboard, with dual-stack binding so `localhost` resolves over IPv6 as well as IPv4
- **AI Telemetry Diagnostics in the dashboard** — a robust **median/MAD** baseline detector runs in the React frontend over the same rolling frames the charts are drawn from. Every round it scores each metric's smoothed level against a non-overlapping 20-round reference window, expresses the drift in robust sigmas (MAD × 1.4826), and requires the breach to hold for 2 consecutive rounds before raising a red `⚠ Anomaly` badge. Because a median/MAD baseline cannot be dragged upward by the outlier it is judging, and because the comparison window excludes the rounds under test, a sustained regression cannot quietly certify itself. Run over the shipped capture it finds exactly one real episode — **Priority Inheritance +111%, 1.53 µs vs 724 ns, 4.3σ, flagged at round 38 and cleared at round 50** — and nothing else. It is a pure function of the frames on screen: no synthetic data, no stored verdicts, and latency that *improves* is reported as better-than-baseline rather than as a fault.
- **Captured dataset** of 60 real frames shipped in-repo, used to render the demo video deterministically

### How It Uses QNX-Specific Features

- `ClockCycles()` + `SYSPAGE_ENTRY(qtime)` for sub-µs timing at 2.4 GHz
- `SCHED_FIFO` real-time threads via `pthread_setschedparam`
- Native IPC: `ChannelCreate`, `ConnectAttach`, `MsgSend`, `MsgReceive`, `MsgReply`
- Priority inheritance via `PTHREAD_PRIO_INHERIT`
- Adaptive Partitioning via `SchedCtl`
- SMP affinity via `ThreadCtl(_NTO_TCTL_RUNMASK)`

---

## Additional Information

### Screenshots
- `docs/dashboard_live.png` — the live dashboard rendering real target data, including the AI Telemetry Diagnostics panel flagging the Priority Inheritance regression (`⚠ Anomaly`)

### Known Limitations
- Measurements are taken in QEMU (KVM), so absolute values include virtualization overhead; the *relative* behavior and the QNX primitives exercised are the point.
- The YouTube upload of `demo.mp4` is a manual step — a public URL will be added to the "Video URL" section before the deadline.

### Future Work
- Add **security policy** (`procnto -P`) demonstration
- Implement **Qnet distributed messaging** latency
- Build a **custom IFS/boot** image with `mkifs`
- Add a **regression test suite** for CI

---

## Contact

**Submitter**: Mirza Ali Akbar
**GitHub**: @MirzaAliAkbar

---

*This submission is original work created during the hackathon period (Nov 2 – Dec 15, 2026) for the QNX Global Hackathon. Measurements are taken on a live QNX 8.0 kernel booted in QEMU.*
