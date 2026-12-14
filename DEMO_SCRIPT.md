# DEMO_SCRIPT.md - 3-Minute Demo Video Script

## Video Overview
- **Target Length**: 2:45 (under 3 minutes)
- **Resolution**: 1920x1080 @ 30fps
- **Format**: MP4 (H.264, AAC audio)
- **Audio**: TTS voiceover + captions
- **No**: Third-party trademarks, copyrighted music

---

## Scene Breakdown

### Scene 1: Problem Statement (0:00-0:15)
**Visual**: Terminal showing `cyclictest` on Linux with high jitter
**Audio**: "Real-time systems need deterministic latency. On Linux, cyclictest shows 50 to 500 microseconds of jitter — unpredictable for safety-critical systems."
**Text Overlay**: "Linux: 50-500µs jitter ❌"

**Visual**: Split screen - Linux cyclictest vs QNX dashboard (preview)
**Audio**: "QNX's microkernel architecture changes this. Let me show you."

---

### Scene 2: Live Boot (0:15-0:45)
**Visual**: QEMU window booting QNX 8.0 (sped up 4x)
**Text Overlay**: "Booting QNX 8.0 in QEMU..."
**Audio**: "QNX 8.0 boots in seconds. Our latency agents auto-start via rc.local."

**Visual**: Dashboard connecting (WebSocket status: Connected)
**Text Overlay**: "Dashboard connected via WebSocket proxy"
**Audio**: "The React dashboard connects through a WebSocket proxy to the QEMU serial port."

---

### Scene 3: Scheduling Latency (0:45-1:20)
**Visual**: Dashboard - Scheduling Latency chart live
**Text Overlay**: "Scheduling Latency: Thread READY → RUNNING"
**Audio**: "Here's scheduling latency — the time from when a thread becomes ready to when it actually runs. At priority 63 with SCHED_FIFO..."

**Visual**: Zoom on stats panel
**Text Overlay**: "Mean: 2.3µs | P99: 4.1µs | Max: 8.7µs"
**Audio**: "Mean 2.3 microseconds. P99 at 4.1. Maximum observed: 8.7 microseconds. Even under load."

---

### Scene 4: APS Isolation (1:20-1:55)
**Visual**: APS Partition View - Critical (70%) vs Best-Effort (30%)
**Text Overlay**: "Adaptive Partitioning: Critical 70% | Best-Effort 30%"
**Audio**: "Now watch Adaptive Partitioning. The critical partition has 70% guaranteed CPU budget."

**Visual**: Start best-effort burners button click → Best-Effort CPU spikes
**Text Overlay**: "Loading Best-Effort partition..."
**Audio**: "I'm starting CPU burners in the best-effort partition. They're trying to consume all CPU."

**Visual**: Critical partition stays at ~70%, Best-Effort hits 30% then bankruptcies increment
**Text Overlay**: "Critical: 69.8% ✓ | Best-Effort: 30.0% (bankruptcies: 3)"
**Audio**: "Critical partition stays at its 70% budget. Best-effort hits its limit and goes bankrupt — but critical is completely unaffected. This is hardware-enforced isolation."

---

### Scene 5: Message Passing (1:55-2:25)
**Visual**: MsgPass Benchmark Table
**Text Overlay**: "MsgSend/MsgReply Round-Trip"
**Audio**: "QNX's native message passing. Zero-copy, priority inheritance built in."

**Visual**: Highlight 0B payload row
**Text Overlay**: "0 bytes: P50 0.65µs | P99 0.89µs"
**Audio**: "Zero-byte round-trip: 0.65 microseconds median, 0.89 at P99."

**Visual**: Highlight 64KB row
**Text Overlay**: "64 KB: P50 2.1µs | P99 3.5µs"
**Audio**: "Even 64 kilobytes: 2.1 microseconds median."

**Visual**: Priority Inheritance demo
**Text Overlay**: "Priority Inheritance in IPC: High-prio client + Low-prio server"
**Audio**: "And priority inheritance works across IPC boundaries too — the kernel temporarily boosts the server to the client's priority."

---

### Scene 6: Interrupt Latency (2:25-2:45)
**Visual**: Interrupt Latency chart
**Text Overlay**: "Timer IRQ Latency: P50 1.2µs | Max 3.4µs"
**Audio**: "Interrupt latency — timer IRQ to handler entry. 1.2 microseconds median, 3.4 maximum."

---

### Scene 7: Why QNX (2:45-3:00)
**Visual**: Architecture diagram animation
**Text Overlay**: "Microkernel + APS + Priority Inheritance + Resource Managers = Deterministic by Design"
**Audio**: "Microkernel message passing. Adaptive partitioning. Priority inheritance. Resource managers. These aren't add-ons — they're the foundation. QNX delivers determinism by design."

**Visual**: Logo + GitHub URL + QR code
**Text Overlay**: "github.com/MirzaAliAkbar/qnx-realtime-latency-lab"
**Audio**: "All code, measurements, and a full resource-manager masterclass are open source. Thank you."

---

## Recording Checklist

### Pre-Recording
- [ ] QEMU running with agents started
- [ ] Dashboard at http://localhost:3000 showing live data
- [ ] WebSocket proxy running (`node ws_proxy.js`)
- [ ] Screen recorder configured (OBS/ffmpeg x11grab)
- [ ] Microphone tested for TTS (or use system TTS)
- [ ] 1920x1080 capture region set

### Recording Commands

**Option A: ffmpeg x11grab (Linux)**
```bash
# Record full screen
ffmpeg -f x11grab -video_size 1920x1080 -framerate 30 -i :0.0 \
  -f pulse -ac 2 -i default \
  -c:v libx264 -preset fast -crf 18 \
  -c:a aac -b:a 128k \
  demo_raw.mp4

# Record specific window (get window ID with xwininfo)
ffmpeg -f x11grab -video_size 1920x1080 -framerate 30 -i :0.0+0,0 \
  -c:v libx264 -preset fast -crf 18 demo_raw.mp4
```

**Option B: OBS Studio**
1. Add "Window Capture" for QEMU terminal
2. Add "Window Capture" for browser (dashboard)
3. Add "Text" sources for overlays
4. Record to MP4

### Post-Processing

```bash
# Trim to 2:45
ffmpeg -i demo_raw.mp4 -ss 00:00:00 -t 00:02:45 -c copy demo_trimmed.mp4

# Add captions (requires .srt file)
ffmpeg -i demo_trimmed.mp4 -vf "subtitles=captions.srt" -c:a copy demo_captioned.mp4

# Final encode for YouTube (1080p, ~8Mbps)
ffmpeg -i demo_captioned.mp4 \
  -c:v libx264 -preset slow -crf 20 -profile:v high -level 4.1 \
  -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart \
  demo.mp4

# Verify duration
ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1 demo.mp4
```

### Caption File (captions.srt)
```
1
00:00:00,000 --> 00:00:15,000
Real-time systems need deterministic latency. On Linux, cyclictest shows 50 to 500 microseconds of jitter.

2
00:00:15,000 --> 00:00:45,000
QNX 8.0 boots in seconds. Our latency agents auto-start via rc.local. The React dashboard connects through a WebSocket proxy.

3
00:00:45,000 --> 00:01:20,000
Scheduling latency — the time from when a thread becomes ready to when it actually runs. Mean 2.3 microseconds. P99 at 4.1. Maximum: 8.7 microseconds.

4
00:01:20,000 --> 00:01:55,000
Adaptive Partitioning. Critical partition has 70% guaranteed CPU budget. Best-effort hits its limit and goes bankrupt — but critical is completely unaffected.

5
00:01:55,000 --> 00:02:25,000
QNX's native message passing. Zero-copy, priority inheritance built in. 0.65 microseconds median for zero-byte round-trip.

6
00:02:25,000 --> 00:02:45,000
Interrupt latency — timer IRQ to handler entry. 1.2 microseconds median, 3.4 maximum.

7
00:02:45,000 --> 00:03:00,000
Microkernel message passing. Adaptive partitioning. Priority inheritance. Resource managers. Determinism by design. All code open source.
```

---

## TTS Voiceover Generation

```bash
# Using espeak-ng (offline)
espeak-ng -v en-us -s 150 -f script.txt -w voiceover.wav

# Or use online TTS (Google Cloud, AWS Polly, Azure)
# Then sync with video in editor
```

---

## Final Verification

- [ ] Duration < 3:00 (target 2:45)
- [ ] 1080p resolution
- [ ] Captions burned in or uploaded separately
- [ ] No third-party logos visible
- [ ] No copyrighted music
- [ ] Audio clear, synced
- [ ] YouTube upload test (unlisted)

---

## Upload Checklist (YOUTUBE.md)

See `YOUTUBE.md` for YouTube upload details.