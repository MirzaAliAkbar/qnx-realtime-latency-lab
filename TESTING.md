# TESTING.md - Test Plan and Procedures

## Overview

This document describes the testing strategy for the QNX Real-Time Latency Lab, including unit tests, integration tests, and the real-time measurement harness.

## Test Categories

### 1. Unit Tests (QNX Target)

Located in `src/tests/`:

| Test | Purpose | Run Command |
|------|---------|-------------|
| `test_ringbuffer.c` | Lock-free ring buffer correctness | `./test_ringbuffer` |
| `test_aps_api.c` | APS partition create/join/query | `./test_aps_api` |
| `test_msgpass.c` | Basic MsgSend/Receive/Pulse | `./test_msgpass` |

**Building tests:**
```bash
make CONFIG=debug
# Test binaries in build/debug/tests/
```

**Running on QNX:**
```bash
# Copy to QNX target
scp -P 2222 build/debug/tests/* root@localhost:/tmp/

# On QNX
/tmp/test_ringbuffer
/tmp/test_aps_api
/tmp/test_msgpass
```

### 2. Integration Tests

| Test | Description | Expected Result |
|------|-------------|-----------------|
| `test_full_stack.sh` | Launch QEMU, start agents, verify `/dev/latency` | JSON output with all 6 latency types |
| `test_dashboard_connect.sh` | Dashboard connects, receives data, displays charts | WebSocket connected, charts updating |

### 3. Real-Time Measurement Harness

**Script**: `scripts/measure_latency.sh`

**Purpose**: Automated end-to-end measurement producing statistical report.

**Usage:**
```bash
./scripts/measure_latency.sh --duration 30 --output results/
```

**Outputs:**
- `results/latency_report_YYYYMMDD_HHMMSS.md` - Human-readable report
- `results/latency_raw_YYYYMMDD_HHMMSS.json` - Raw data for analysis

**Measured Metrics:**

| Metric | Target | Measurement Method |
|--------|--------|-------------------|
| Scheduling Latency P50 | < 3 µs | Periodic thread deadline tracking |
| Scheduling Latency P99 | < 5 µs | 10,000+ samples |
| Scheduling Latency Max | < 10 µs | Worst-case over duration |
| Interrupt Latency P99 | < 5 µs | Timer IRQ handler entry |
| MsgSend/Reply (0B) P50 | < 1 µs | Ping-pong benchmark |
| MsgSend/Reply (64KB) P50 | < 3 µs | Large payload benchmark |
| Priority Inheritance | Bounded | High-prio client + low-prio server |
| APS Bankruptcy | Best-effort only | Critical partition unaffected |

### 4. Regression Tests

**CI Pipeline** (GitHub Actions):

```yaml
# .github/workflows/test.yml
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Install QEMU
        run: sudo apt-get install -y qemu-system-x86
      - name: Build
        run: make CONFIG=release
      - name: Static Analysis
        run: cppcheck --enable=all src/
```

### 5. Performance Benchmarks

Run before each release:

```bash
# Baseline measurement (idle system)
./scripts/measure_latency.sh --duration 60 --output results/baseline/

# Under load (APS best-effort burners)
./scripts/measure_latency.sh --duration 60 --output results/under_load/

# Compare
diff results/baseline/latency_report_*.md results/under_load/latency_report_*.md
```

**Acceptance Criteria:**
- Scheduling P99 < 10 µs (idle), < 15 µs (under load)
- No critical partition bankruptcies
- All 6 latency types reporting data
- Dashboard receives updates < 100ms latency

---

## Test Data Format

### Raw JSON Structure

```json
{
  "version": "1.0",
  "timestamp_ns": 1702345678901234567,
  "elapsed_ns": 30000000000,
  "measurement_active": false,
  "cycles_per_sec": 2400000000,
  "cpu_count": 4,
  "latency": {
    "scheduling": { "count": 30000, "min_ns": 1200, "max_ns": 8700, ... },
    "interrupt": { "count": 15000, ... },
    "message_passing": { ... },
    "priority_inheritance": { ... },
    "cross_core": { ... },
    "aps_switch": { ... }
  },
  "aps": {
    "partition_count": 2,
    "partitions": [
      { "name": "Critical", "budget_percent": 70, "used_percent": 65.2, ... },
      { "name": "BestEffort", "budget_percent": 30, "used_percent": 28.5, ... }
    ]
  },
  "msgpass": {
    "result_count": 5,
    "results": [
      { "payload_size": 0, "msg_send_recv_p50": 650, "msg_send_recv_p99": 890, ... }
    ]
  }
}
```

---

## Debugging Failed Tests

| Failure | Likely Cause | Fix |
|---------|--------------|-----|
| `resmgr_attach` fails | Path already registered | Use `_RESMGR_FLAG_BEFORE` or different path |
| `ClockCycles()` returns 0 | Wrong CPU | Check `SYSPAGE_ENTRY(qtime)->cycles_per_sec` |
| `MsgSend` returns -1 | Server not running | Start server thread first |
| APS partition create fails | Already exists | Query first, or run as root |
| WebSocket connection refused | Proxy not running | Start `node ws_proxy.js` |
| Dashboard shows no data | QEMU serial port wrong | Check `/tmp/qnx-serial` |

---

## Continuous Integration

The project includes GitHub Actions workflow for automated testing:

```bash
# Local CI simulation
act push  # Requires act tool
```

---

## Code Coverage

```bash
# Build with coverage
make CONFIG=coverage  # Adds -fprofile-arcs -ftest-coverage

# Run tests
./build/coverage/tests/test_*

# Generate report
lcov --capture --directory build/coverage --output coverage.info
genhtml coverage.info --output coverage_report
```