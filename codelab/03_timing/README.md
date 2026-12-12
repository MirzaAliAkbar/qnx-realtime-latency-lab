# Step 3: High-Resolution Timing with ClockCycles()

## Why ClockCycles()?

QNX provides `ClockCycles()` — a **cycle-accurate, per-CPU timestamp counter** that reads the hardware timestamp register (TSC on x86, CNTVCT on ARM). This gives **sub-nanosecond resolution** without system call overhead.

Unlike `clock_gettime(CLOCK_MONOTONIC, ...)` which involves a syscall, `ClockCycles()` is a **user-space instruction** (RDTSC on x86).

## The QTime Structure

The system page (`SYSPAGE_ENTRY(qtime)`) contains timing calibration data:

```c
struct qtime_entry {
    uint64_t cycles_per_sec;    // TSC frequency in Hz
    uint64_t nsec;              // Current time (nanoseconds since boot)
    uint64_t nsec_tod_adjust;   // Wall clock adjustment
    int      nsec_inc;          // Nanoseconds per tick
    // ...
};
```

## Basic Timing

```c
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <stdint.h>
#include <stdio.h>

/* Get cycles per second (calibrated at boot) */
static inline uint64_t get_cycles_per_sec(void) {
    return SYSPAGE_ENTRY(qtime)->cycles_per_sec;
}

/* Convert cycles to nanoseconds */
static inline uint64_t cycles_to_ns(uint64_t cycles, uint64_t cps) {
    return (cycles * 1000000000ULL) / cps;
}

/* Convert nanoseconds to cycles */
static inline uint64_t ns_to_cycles(uint64_t ns, uint64_t cps) {
    return (ns * cps) / 1000000000ULL;
}

/* Current timestamp in nanoseconds */
static inline uint64_t get_timestamp_ns(void) {
    static uint64_t cps = 0;
    if (cps == 0) cps = get_cycles_per_sec();
    return cycles_to_ns(ClockCycles(), cps);
}

int main(void) {
    uint64_t cps = get_cycles_per_sec();
    printf("Cycles per second: %llu Hz (%.2f GHz)\n", cps, cps / 1e9);
    
    uint64_t start = ClockCycles();
    
    /* Do some work */
    volatile uint64_t sum = 0;
    for (int i = 0; i < 1000000; i++) sum += i;
    
    uint64_t end = ClockCycles();
    uint64_t elapsed_cycles = end - start;
    uint64_t elapsed_ns = cycles_to_ns(elapsed_cycles, cps);
    
    printf("Elapsed: %llu cycles = %llu ns = %.3f µs\n",
           elapsed_cycles, elapsed_ns, elapsed_ns / 1000.0);
    
    return 0;
}
```

## Measuring Function Overhead

```c
/* Measure function call overhead */
void measure_overhead(void) {
    uint64_t cps = get_cycles_per_sec();
    const int iterations = 1000000;
    
    /* Empty loop baseline */
    uint64_t start = ClockCycles();
    for (int i = 0; i < iterations; i++) {
        __asm__ volatile("" ::: "memory");  // Compiler barrier
    }
    uint64_t baseline = ClockCycles() - start;
    
    /* Function call */
    start = ClockCycles();
    for (int i = 0; i < iterations; i++) {
        get_timestamp_ns();
    }
    uint64_t with_func = ClockCycles() - start;
    
    printf("Baseline: %.2f cycles/iter\n", (double)baseline / iterations);
    printf("With func: %.2f cycles/iter\n", (double)with_func / iterations);
    printf("Overhead: %.2f cycles = %.2f ns\n", 
           (double)(with_func - baseline) / iterations,
           (double)cycles_to_ns(with_func - baseline, cps) / iterations);
}
```

## Periodic Timing with TimerCreate()

For real-time periodic tasks, use POSIX timers:

```c
#include <time.h>
#include <signal.h>

/* Create high-resolution periodic timer */
timer_t create_periodic_timer(uint64_t period_ns, void (*handler)(union sigval)) {
    struct sigevent ev;
    SIGEV_THREAD_INIT(&ev, handler, NULL, NULL);
    
    timer_t timerid;
    timer_create(CLOCK_MONOTONIC, &ev, &timerid);
    
    struct itimerspec its = {
        .it_interval = { .tv_sec = 0, .tv_nsec = period_ns },
        .it_value = { .tv_sec = 0, .tv_nsec = period_ns }
    };
    
    timer_settime(timerid, 0, &its, NULL);
    return timerid;
}

/* Example handler */
void timer_handler(union sigval sv) {
    static uint64_t last = 0;
    uint64_t now = ClockCycles();
    if (last > 0) {
        uint64_t period_cycles = now - last;
        uint64_t period_ns = cycles_to_ns(period_cycles, get_cycles_per_sec());
        printf("Period: %llu ns (jitter: %lld ns)\n", 
               period_ns, (long long)period_ns - 1000000);
    }
    last = now;
}
```

## TimerTimeout() for Blocking with Deadline

QNX's `TimerTimeout()` sets a timeout on **any blocking kernel call**:

```c
#include <sys/neutrino.h>

/* Block on MsgReceive with 1ms timeout */
int timed_receive(int chid, void *msg, size_t bytes, struct _msg_info *info) {
    struct timespec timeout;
    timeout.tv_sec = 0;
    timeout.tv_nsec = 1000000;  // 1ms
    
    TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &timeout, NULL);
    return MsgReceive(chid, msg, bytes, info);
}
```

## TSC Synchronization Across CPUs

On multi-core systems, TSC may not be synchronized. QNX handles this in `SYSPAGE_ENTRY(qtime)`:

```c
/* Check if TSC is synchronized */
bool is_tsc_synced(void) {
    return (SYSPAGE_ENTRY(qtime)->flags & QTIME_FLAG_TSC_SYNC) != 0;
}

/* Get per-CPU cycle offset (if unsynced) */
int64_t get_cpu_cycle_offset(int cpu) {
    return SYSPAGE_ENTRY(qtime)->cycle_offset[cpu];
}
```

## Best Practices

| Practice | Reason |
|----------|--------|
| Cache `cycles_per_sec` | Avoids syspage lookup on every call |
| Use `ClockCycles()` for intervals | No syscall overhead |
| Use `TimerTimeout()` for deadlines | Kernel-enforced, works on all blocking calls |
| Calibrate at startup | Account for CPU frequency scaling |
| Use `__builtin_ia32_pause()` in spin loops | Reduces power on x86 |

## Complete Timing Helper Header

```c
/* qnx_timing.h */
#ifndef QNX_TIMING_H
#define QNX_TIMING_H

#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <stdint.h>

static inline uint64_t qnx_cycles_per_sec(void) {
    return SYSPAGE_ENTRY(qtime)->cycles_per_sec;
}

static inline uint64_t qnx_cycles_to_ns(uint64_t cycles) {
    return (cycles * 1000000000ULL) / qnx_cycles_per_sec();
}

static inline uint64_t qnx_ns_to_cycles(uint64_t ns) {
    return (ns * qnx_cycles_per_sec()) / 1000000000ULL;
}

static inline uint64_t qnx_timestamp_ns(void) {
    return qnx_cycles_to_ns(ClockCycles());
}

static inline uint64_t qnx_clock_cycles(void) {
    return ClockCycles();
}

#endif
```

## Next Step

→ [Step 4: Measuring Thread Scheduling Latency](04_thread_latency/README.md)