# DECISIONS.md - Ideation & Selection Analysis

## PHASE 1: Ideation & Selection (45 min)

### Candidate Project Ideas (≥10)

| # | Idea | Description |
|---|------|-------------|
| 1 | **Real-Time Jitter/Latency Lab** | Interactive dashboard measuring scheduling latency, interrupt latency, and message-passing jitter on QNX vs Linux. Uses high-resolution timers, APS partitions, and visualizes worst-case execution time (WCET) distributions. |
| 2 | **Safety-Critical Medical Device Simulator** | Simulates a patient monitor with watchdog, fault injection, and IEC 62304-inspired safety architecture. Resource managers for device drivers, priority inheritance for alarm handling, adaptive partitioning for isolation. |
| 3 | **SDV Sensor-Fusion + Actuator Controller** | Automotive Software-Defined Vehicle demo: camera/LiDAR fusion (synthetic sensor feed) → perception → planning → actuator commands. APS partitions for ASIL-D vs QM, message passing for deterministic communication. |
| 4 | **Port High-Value OSS to QNX** | Port a valuable not-yet-ported project (e.g., `zenoh` for DDS-like pub/sub, `iceoryx2` for zero-copy IPC, `rust-rt` crates, `matplotlib`/`plotly` for dashboards). |
| 5 | **Real-Time-Safe ONNX Inference Runtime** | ONNX Runtime with timing budgets per operator, QNX priority inheritance for model execution, APS for inference partition isolation, measurable inference latency percentiles. |
| 6 | **QNX Resource Manager Framework** | Generic framework for writing resource managers (devices, filesystems, IPC) with code generation, testing harness, and examples (GPIO, I2C, virtual sensors). |
| 7 | **Adaptive Partitioning Scheduler Visualizer** | Live visualization of APS budgets, critical budget enforcement, bankruptcy handling, and partition hierarchy. Web dashboard via resource manager. |
| 8 | **Microkernel Message Passing Benchmark Suite** | Comprehensive bench: MsgSend/MsgReceive latency, pulse vs message, proxy attach, priority inheritance demo, cross-partition messaging. Automated CI on QEMU. |
| 9 | **Security Policy Authoring Tool** | Host tool (Linux/macOS/Win) to author, verify, and deploy QNX security policies (procnto -P). Visual policy editor, static analysis, deployment to QEMU target. |
| 10 | **Real-Time Audio Processing Pipeline** | JACK-compatible audio graph with deterministic scheduling, APS partitions for DSP vs UI, resource manager for audio device, measurable <1ms round-trip latency. |
| 11 | **QNX Boot/Startup Customization Toolkit** | Build custom IFS/boot images, startup code generator, boot time optimization analyzer, secure boot chain verification. Host tool + target demo. |
| 12 | **Distributed Real-Time Lock Manager** | Distributed mutex/lock service using Qnet/Transparent Distributed Processing, priority inheritance across nodes, fault-tolerant leader election. |

---

### Scoring Matrix (1-5 each, higher = better)

| Criteria | Weight | 1: Jitter Lab | 2: Medical Sim | 3: SDV Fusion | 4: OSS Port | 5: ONNX RT | 6: RM Framework | 7: APS Viz | 8: MsgPass Bench | 9: Sec Policy Tool | 10: Audio Pipeline | 11: Boot Toolkit | 12: Dist Lock |
|----------|--------|---------------|----------------|---------------|-------------|------------|-----------------|------------|------------------|-------------------|-------------------|------------------|---------------|
| **Technological Implementation** | 1.0 | 5 | 5 | 4 | 4 | 5 | 5 | 4 | 5 | 4 | 4 | 4 | 4 |
| **Design** | 1.0 | 4 | 5 | 4 | 3 | 4 | 4 | 5 | 3 | 5 | 5 | 3 | 3 |
| **Potential Impact** | 1.0 | 4 | 5 | 5 | 4 | 5 | 4 | 4 | 3 | 4 | 4 | 4 | 4 |
| **Innovation & AI Creativity** | 1.0 | 4 | 4 | 4 | 3 | 5 | 3 | 4 | 3 | 4 | 4 | 3 | 4 |
| **Demo-ability (3 min)** | 1.0 | 5 | 4 | 4 | 3 | 4 | 3 | 5 | 4 | 4 | 5 | 3 | 3 |
| **Feasibility (Time)** | 1.0 | 5 | 3 | 2 | 4 | 2 | 3 | 4 | 5 | 4 | 3 | 3 | 2 |
| **Blocker Risk (inverse)** | 1.0 | 5 | 4 | 3 | 4 | 3 | 4 | 5 | 5 | 4 | 4 | 4 | 2 |
| **QNX-Differentiator Density** | 1.0 | 5 | 5 | 5 | 3 | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 5 |
| **TOTAL (unweighted sum / 40)** | | **37** | **35** | **31** | **28** | **33** | **31** | **36** | **33** | **34** | **33** | **28** | **27** |

---

### Top 3 Candidates

| Rank | Idea | Score | Rationale |
|------|------|-------|-----------|
| **1** | **Real-Time Jitter/Latency Lab** | **37/40** | Highest score. Maximum QNX differentiators (MsgSend, APS, priority inheritance, resource managers, high-res timers). Measurable real-time claims built-in. Excellent demo-ability (live dashboard). Low blocker risk (runs on QEMU). Feasible in time. |
| **2** | **Adaptive Partitioning Scheduler Visualizer** | **36/40** | Strong visual demo, pure QNX-specific tech (APS), but slightly less "real-time measurement" credibility than Jitter Lab. |
| **3** | **Safety-Critical Medical Device Simulator** | **35/40** | High impact/design, but more complex to implement fully (fault injection, watchdog, IEC compliance simulation). |

---

### SELECTED PROJECT: **Real-Time Jitter/Latency Lab** (Idea #1)

**Final Decision**: Build the **Real-Time Jitter/Latency Lab** — an interactive dashboard and measurement suite that demonstrates QNX's deterministic real-time capabilities by measuring and visualizing:
- Scheduling latency (thread ready → running)
- Interrupt latency (IRQ → handler entry)
- Message-passing jitter (MsgSend/MsgReceive round-trip)
- Priority inheritance effectiveness
- APS partition isolation under load
- Cross-core messaging latency (SMP)

**Why this wins**:
1. **Technological Implementation**: Uses 5+ QNX-specific primitives directly
2. **Design**: Clean web dashboard (React/Vue + WebSocket) + native QNX measurement agents
3. **Potential Impact**: Directly addresses QNX's core value prop (determinism) for automotive/medical/robotics
4. **Innovation**: Measures what others claim; reproducible harness in repo
5. **Bonus Prize**: "Best Use of QNX-specific Technologies" — this project IS that
6. **Codelab**: Natural fit for "Measuring Real-Time Latency on QNX 8.0" tutorial

**Architecture Preview** (for PHASE 2):
- **Host Dashboard**: React + TypeScript, served by Node.js, WebSocket to target
- **QNX Target Agents**: 
  - `latency_producer` - high-priority thread generating periodic load
  - `latency_consumer` - measures scheduling/interrupt/message latency
  - `aps_stresser` - creates APS partition contention
  - `msgpass_bench` - MsgSend/MsgReceive microbenchmarks
- **Resource Manager**: `/dev/latency` exposes measurements to host
- **Build**: QNX Makefile (qcc) for target, npm for host
- **Demo**: QEMU x86_64 running QNX 8.0, dashboard on host browser

---

### Rejected Ideas Summary
- Ideas 3, 12: Too complex for time budget (SDV fusion, distributed systems)
- Ideas 4, 5, 11: Valuable but lower QNX-differentiator density or demo-ability
- Ideas 6, 7, 8, 9, 10: Good but Jitter Lab subsumes their best aspects (measurement, APS, messaging)

---

**Next**: PHASE 2 - Architecture (30 min) → Write ARCHITECTURE.md