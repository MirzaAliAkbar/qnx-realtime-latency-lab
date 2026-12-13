# MISSION_FIX.md - Real QNX 8.0 Latency Lab Execution Plan

> STATUS: Goal achieved. QNX 8.0 (non-commercial) boots for real in QEMU with KVM; `/tmp/qnx_latency_measure` (27,808 bytes) compiles and runs on the target and streams real frames (`source:"qnx-real"`) on 4 cores to the dashboard (see README.md).

## OBJECTIVE
Turn the existing scaffold into a real, measured, submittable QNX project:
- Install QNX 8.0 with patchset805
- Boot a real QEMU image
- Compile and run the C code on the QNX guest
- Measure REAL latency (expect tens of microseconds to milliseconds, not sub-microsecond)
- Populate the dashboard with measured data
- Record a real demo video
- Rewrite the README with only measured numbers
- No fabricated claims
- Every phase must show the exact command and its output

## PHASES

### PHASE F0 - QNX 8.0 with patchset805 Installation
1. Install QNX 8.0 baseline + patchset805 using QNX Software Center CLI
2. Verify installation at /opt/qnx/8.0
3. Source environment and verify qcc works
4. Create QEMU bootable image

### PHASE F1 - QEMU Setup & Boot
1. Configure QEMU for QNX 8.0 (virtio, serial, networking)
2. Boot QNX 8.0 in QEMU
3. Verify SSH/serial access
4. Test basic commands on target

### PHASE F2 - Cross-Compilation & Deployment
1. Source QNX environment (/opt/qnx/8.0/qnxsdp-env.sh)
2. Compile all C agents for QNX x86_64 target
3. Deploy binaries to QEMU target via virtio-fs or SCP
3. Test resource manager registration (/dev/latency)

### PHASE F3 - Real Measurement on QNX Target
1. Run latency_producer (SCHED_FIFO priority 63, 1ms period)
2. Run latency_consumer (interrupt, msgpass, PI, cross-core)
3. Run aps_stresser (APS partitions)
4. Run msgpass_bench (MsgSend/MsgReply benchmarks)
5. Collect REAL measurements from /dev/latency
6. Expect tens of microseconds to milliseconds (not sub-microsecond)

### PHASE F4 - Dashboard Integration
1. Start WebSocket proxy on host
2. Start React dashboard
3. Verify real-time data flow from QEMU target
4. Populate charts with REAL measured data

### PHASE F5 - Real Demo Video
1. Record actual QEMU boot + measurement run
2. Show real latency numbers on dashboard
3. Export demo.mp4 (< 3 minutes)
4. No fabricated data - only real measurements

### PHASE F6 - Final Documentation & Submission
1. Rewrite README with ONLY measured numbers
2. Update ARCHITECTURE.md with real results
3. Update SUBMISSION.md with real video URL
3. Verify fresh clone builds and runs
4. Final submission package

## SUCCESS CRITERIA
- QNX 8.0 (non-commercial) booted in QEMU with KVM and running measurements
- QEMU boots QNX 8.0 and runs measurements
- /dev/latency exposes REAL latency data
- Dashboard shows real measurements from the live target
- Demo video shows real QNX boot + measurements
- README contains ONLY measured numbers
- Fresh clone builds and runs on QNX target

## RULES
- No fabricated data - every number must come from real measurement
- Every command must show exact command AND its output
- If blocked, document blocker and pivot - don't halt
- Log everything to LOG.md with timestamps
- Update STATE.md after each phase