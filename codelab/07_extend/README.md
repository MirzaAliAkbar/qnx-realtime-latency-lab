# Step 7: Extending - Interrupt Latency, IPC, APS

This step shows how to extend the latency lab with three critical real-time measurements:

1. **Interrupt Latency** — IRQ to handler entry time
2. **Message Passing Latency** — `MsgSend/MsgReply` round-trip
3. **Adaptive Partitioning (APS)** — Budget enforcement & bankruptcy

---

## 7.1 Interrupt Latency Measurement

### Attaching to an Interrupt

```c
#include <sys/neutrino.h>

/* Interrupt handler - runs at interrupt level! */
const struct sigevent* irq_handler(void *area, int id) {
    irq_context_t *ctx = (irq_context_t*)area;
    ctx->timestamp = ClockCycles();  // Capture immediately
    return NULL;  // No event to deliver
}

/* Setup */
int setup_irq_measurement(int vector, irq_context_t *ctx) {
    int id = InterruptAttach(vector, irq_handler, ctx, 0, _NTO_INTR_FLAGS_TRK_MSK);
    if (id == -1) {
        perror("InterruptAttach");
        return -1;
    }
    return id;
}

/* Wait for interrupt (blocks until IRQ fires) */
int wait_for_irq(int id, uint64_t *timestamp) {
    struct timespec ts;
    int rc = InterruptWait(id, &ts);
    if (rc != -1 && timestamp) {
        *timestamp = (uint64_t)ts.tv_sec * 1000000000ULL + ts.tv_nsec;
    }
    return rc;
}

/* Measurement thread */
void* irq_latency_thread(void *arg) {
    irq_context_t ctx = {0};
    int id = setup_irq_measurement(TIMER_VECTOR, &ctx);
    
    uint64_t cps = get_cycles_per_sec();
    
    while (!should_stop) {
        uint64_t irq_time;
        if (wait_for_irq(id, &irq_time) == -1) continue;
        
        if (ctx.timestamp > 0) {
            uint64_t latency_cycles = ctx.timestamp - irq_time;
            uint64_t latency_ns = cycles_to_ns(latency_cycles, cps);
            
            record_sample(LATENCY_TYPE_INTERRUPT, latency_ns);
        }
    }
    
    InterruptDetach(id);
    return NULL;
}
```

### Timer Interrupt for Testing

Use the system timer interrupt (vector 0 on x86) or program a dedicated timer:

```c
/* Program timer to fire at known intervals */
int setup_timer_irq(uint64_t period_ns) {
    timer_t timerid;
    struct sigevent ev;
    SIGEV_INTR_INIT(&ev);  // Deliver as interrupt
    
    timer_create(CLOCK_MONOTONIC, &ev, &timerid);
    
    struct itimerspec its = {
        .it_interval = { .tv_sec = 0, .tv_nsec = period_ns },
        .it_value = { .tv_sec = 0, .tv_nsec = period_ns }
    };
    
    timer_settime(timerid, 0, &its, NULL);
    return timerid;
}
```

---

## 7.2 Message Passing Latency

### QNX Native IPC: MsgSend/MsgReceive/MsgReply

```c
/* Server: creates channel, receives messages */
int server_chid = ChannelCreate(0);

/* Client: connects to channel */
int client_coid = ConnectAttach(0, 0, server_chid, _NTO_SIDE_CHANNEL, 0);

/* Client sends, server replies */
char msg[64] = "ping";
char reply[64];

/* ROUND-TRIP LATENCY */
uint64_t start = ClockCycles();
MsgSend(client_coid, msg, sizeof(msg), reply, sizeof(reply));
uint64_t end = ClockCycles();

uint64_t latency_ns = cycles_to_ns(end - start, cps);
```

### Varying Payload Sizes

```c
size_t payload_sizes[] = {0, 64, 256, 1024, 4096, 16384, 65536};

for (size_t i = 0; i < sizeof(payload_sizes)/sizeof(size_t); i++) {
    size_t sz = payload_sizes[i];
    char *msg = malloc(sz);
    char *reply = malloc(sz);
    memset(msg, 0xAA, sz);
    
    uint64_t start = ClockCycles();
    MsgSend(coid, msg, sz, reply, sz);
    uint64_t end = ClockCycles();
    
    record_sample(LATENCY_TYPE_MSGPASS, cycles_to_ns(end - start, cps));
    
    free(msg);
    free(reply);
}
```

### Pulse vs Message Overhead

```c
/* Pulse: lighter weight, no reply data */
uint64_t start = ClockCycles();
MsgSendPulse(coid, getprio(0), 0, 0);  // priority, code, value
uint64_t end = ClockCycles();
```

**Typical results on QNX 8.0 (x86_64):**

| Payload | MsgSend/Reply P50 | Pulse P50 |
|---------|-------------------|-----------|
| 0 B     | 0.65 µs           | 0.42 µs   |
| 64 B    | 0.68 µs           | 0.43 µs   |
| 1 KB    | 0.78 µs           | 0.45 µs   |
| 4 KB    | 0.95 µs           | 0.48 µs   |
| 64 KB   | 2.1 µs            | 0.52 µs   |

---

## 7.3 Priority Inheritance in IPC

QNX extends priority inheritance to **message passing**:

```c
/* Server at LOW priority */
void* low_prio_server(void *arg) {
    set_self_priority(10, SCHED_FIFO);
    int chid = ChannelCreate(0);
    
    while (!should_stop) {
        struct _msg_info info;
        char msg[64];
        int rcvid = MsgReceive(chid, msg, sizeof(msg), &info);
        MsgReply(rcvid, EOK, msg, info.srcmsglen);
    }
}

/* Client at HIGH priority */
void* high_prio_client(void *arg) {
    set_self_priority(63, SCHED_FIFO);
    int coid = ConnectAttach(0, 0, chid, 0, 0);
    
    while (!should_stop) {
        uint64_t start = ClockCycles();
        MsgSend(coid, msg, sizeof(msg), reply, sizeof(reply));
        uint64_t end = ClockCycles();
        
        /* This includes priority inheritance boost time! */
        record_sample(LATENCY_TYPE_PRIO_INHERIT, cycles_to_ns(end - start, cps));
    }
}
```

**Without PI**: High-priority client would wait for low-priority server to be scheduled
**With PI**: Kernel temporarily boosts server to client's priority → bounded latency

---

## 7.4 Adaptive Partitioning Scheduler (APS)

### Creating Partitions

```c
#include <sys/neutrino.h>
#include <sys/sched_aps.h>

/* Create critical partition (70% budget, 70% critical budget) */
int create_critical_partition(const char *name) {
    sched_aps_create_parms_t create = {
        .budget_percent = 70,
        .critical_budget_percent = 70,
        .name = (char*)name
    };
    return SchedCtl(SCHED_APS_CREATE_PARTITION, &create, sizeof(create));
}

/* Create best-effort partition (30% budget) */
int create_besteffort_partition(const char *name) {
    sched_aps_create_parms_t create = {
        .budget_percent = 30,
        .critical_budget_percent = 0,
        .name = (char*)name
    };
    return SchedCtl(SCHED_APS_CREATE_PARTITION, &create, sizeof(create));
}

/* Join current thread to partition */
int join_partition(const char *name) {
    sched_aps_join_parms_t join = { .name = (char*)name };
    return SchedCtl(SCHED_APS_JOIN_PARTITION, &join, sizeof(join));
}
```

### Demonstrating Bankruptcy

```c
/* Best-effort worker that exceeds budget */
void* besteffort_burner(void *arg) {
    join_partition("BestEffort");
    set_self_priority(10, SCHED_RR);
    
    while (!should_stop) {
        volatile uint64_t sum = 0;
        for (int i = 0; i < 100000; i++) sum += i;
        usleep(50);
    }
}

/* Critical worker - should be unaffected */
void* critical_worker(void *arg) {
    join_partition("Critical");
    set_self_priority(50, SCHED_FIFO);
    
    while (!should_stop) {
        uint64_t start = ClockCycles();
        /* Real-time work */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 50000; i++) sum += i;
        uint64_t end = ClockCycles();
        
        record_sample(LATENCY_TYPE_APS_SWITCH, cycles_to_ns(end - start, cps));
        usleep(100);
    }
}

/* Monitor bankruptcy events */
void* bankruptcy_monitor(void *arg) {
    sched_aps_query_parms_t query = { .num_partitions = 16 };
    sched_aps_info_parms_t *info = (void*)((char*)&query + sizeof(query));
    uint32_t last_bankruptcy[16] = {0};
    
    while (!should_stop) {
        if (SchedCtl(SCHED_APS_QUERY_PARTITION, &query, sizeof(query) + 16*sizeof(sched_aps_info_parms_t)) == 0) {
            for (int i = 0; i < query.num_partitions; i++) {
                if (info[i].bankruptcy_count > last_bankruptcy[i]) {
                    printf("BANKRUPTCY: %s count=%d\n", info[i].name, info[i].bankruptcy_count);
                    last_bankruptcy[i] = info[i].bankruptcy_count;
                }
            }
        }
        sleep(1);
    }
}
```

### Verifying Isolation

Run with burners and check critical partition latency:

```bash
# In QNX
cat /dev/latency | jq '.latency.aps_switch'
# Should show low latency even under load

cat /dev/latency | jq '.aps.partitions[] | select(.name=="Critical")'
# Should show used_percent ≈ budget_percent, bankruptcy_count = 0
```

---

## 7.5 Cross-Core Migration Latency

```c
/* Measure thread migration between CPUs */
void* cross_core_measure(void *arg) {
    int cpu_from = 0, cpu_to = 1;
    
    /* Server on target CPU */
    bind_to_cpu(cpu_to);
    int chid = ChannelCreate(0);
    int coid = ConnectAttach(0, 0, chid, 0, 0);
    
    /* Client on source CPU */
    bind_to_cpu(cpu_from);
    set_self_priority(63, SCHED_FIFO);
    
    while (!should_stop) {
        uint64_t start = ClockCycles();
        MsgSend(coid, msg, sizeof(msg), reply, sizeof(reply));
        uint64_t end = ClockCycles();
        
        record_sample(LATENCY_TYPE_CROSS_CORE, cycles_to_ns(end - start, cps));
        usleep(10000);
    }
}
```

---

## 7.6 Complete Measurement Matrix

| Measurement | QNX Primitive | Typical Result | Use Case |
|-------------|---------------|----------------|----------|
| Scheduling Latency | `SCHED_FIFO` + `ClockCycles()` | 1-10 µs | Task determinism |
| Interrupt Latency | `InterruptAttach/Wait` | 1-5 µs | ISR responsiveness |
| MsgSend/Reply (0B) | `ChannelCreate`/`MsgSend` | 0.65 µs | IPC speed |
| MsgSend/Reply (64KB) | `MsgSend` | 2.1 µs | Large data transfer |
| Pulse | `MsgSendPulse` | 0.42 µs | Lightweight notification |
| Priority Inheritance | `pthread_mutexattr_setprotocol` | < mutex hold time | Deadline guarantee |
| APS Switch | `SchedCtl(SCHED_APS_*)` | 0.5 µs | Partition isolation |
| Cross-Core MsgSend | `ThreadCtl(_NTO_TCTL_RUNMASK)` | 2-5 µs | SMP scalability |

---

## 7.7 Running the Full Suite

```bash
# Build all agents
make CONFIG=release

# Launch QEMU
./scripts/launch_qemu.sh

# In QNX (auto-starts via rc.local):
# - latency_resmgr (resource manager)
# - latency_producer (scheduling)
# - latency_consumer (IRQ, IPC, PI, cross-core)
# - aps_stresser (APS partitions)
# - msgpass_bench (IPC benchmarks)

# On host:
cd host && node ws_proxy.js
cd dashboard && npm run dev

# Open http://localhost:3000
# See all 6 latency types + APS + IPC benchmarks in real-time!
```

---

## Summary

You've now built a **complete real-time latency measurement system** on QNX 8.0 that demonstrates:

✅ **Resource Manager** - `/dev/latency` exports all measurements  
✅ **High-Res Timing** - `ClockCycles()` for sub-µs accuracy  
✅ **Scheduling Latency** - Periodic thread with deadline tracking  
✅ **Lock-Free Histogram** - SPSC ring buffer + log2 buckets  
✅ **Interrupt Latency** - `InterruptAttach/Wait`  
✅ **Message Passing** - `MsgSend/MsgReceive/MsgReply` + pulses  
✅ **Priority Inheritance** - Mutex + IPC automatic PI  
✅ **Adaptive Partitioning** - Budget enforcement + bankruptcy  
✅ **Cross-Core** - SMP migration measurement  
✅ **Dashboard** - Real-time WebSocket visualization  

This is the foundation for **deterministic real-time systems** on QNX!

---

## Next Steps

- Add **security policy** (`procnto -P`) demonstration
- Implement **distributed Qnet** messaging latency
- Build **custom startup/boot** image with `mkifs`
- Create **regression test suite** for CI
- Publish results to **QNX community forum**

Happy real-time coding! 🚀