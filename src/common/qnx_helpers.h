/*
 * qnx_helpers.h - QNX-specific helper functions and macros
 * 
 * Common utilities for working with QNX 8.0 primitives:
 * - High-resolution timing (ClockCycles, SYSPAGE_ENTRY)
 * - Thread scheduling and affinity
 * - APS partition management
 * - Message passing helpers
 * - Resource manager boilerplate
 * - Lock-free ring buffer
 */

#ifndef QNX_HELPERS_H
#define QNX_HELPERS_H

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <inttypes.h>
#include "latency_types.h"

/* ========================================================================
 * High-Resolution Timing
 * ======================================================================== */

/* Get ClockCycles() frequency in Hz (from syspage) */
static inline uint64_t get_clock_cycles_per_sec(void) {
    return SYSPAGE_ENTRY(qtime)->cycles_per_sec;
}

/* Convert ClockCycles delta to nanoseconds */
static inline uint64_t cycles_to_ns(uint64_t cycles, uint64_t cycles_per_sec) {
    return (cycles * 1000000000ULL) / cycles_per_sec;
}

/* Convert nanoseconds to ClockCycles */
static inline uint64_t ns_to_cycles(uint64_t ns, uint64_t cycles_per_sec) {
    return (ns * cycles_per_sec) / 1000000000ULL;
}

/* Read current high-resolution timestamp in nanoseconds */
static inline uint64_t get_timestamp_ns(void) {
    static uint64_t cycles_per_sec = 0;
    if (cycles_per_sec == 0) {
        cycles_per_sec = get_clock_cycles_per_sec();
    }
    return cycles_to_ns(ClockCycles(), cycles_per_sec);
}

/* Read raw ClockCycles() */
static inline uint64_t get_clock_cycles(void) {
    return ClockCycles();
}

/* ========================================================================
 * Thread Scheduling & Affinity
 * ======================================================================== */

/* Set thread to real-time FIFO priority */
static inline int set_realtime_priority(pthread_t thread, int priority, int policy) {
    struct sched_param param = { .sched_priority = priority };
    return pthread_setschedparam(thread, policy, &param);
}

/* Set current thread priority */
static inline int set_self_priority(int priority, int policy) {
    return set_realtime_priority(pthread_self(), priority, policy);
}

/* Get current thread priority */
static inline int get_self_priority(int *policy, struct sched_param *param) {
    return pthread_getschedparam(pthread_self(), policy, param);
}

/* Set CPU affinity (runmask) for current thread */
static inline int set_cpu_affinity(int cpu) {
    if (cpu < 0) return 0;  /* No affinity */
    uint64_t runmask = 1ULL << cpu;
    return ThreadCtl(_NTO_TCTL_RUNMASK_GET_AND_SET, &runmask);
}

/* Get current CPU */
static inline int get_current_cpu(void) {
    uint64_t runmask;
    if (ThreadCtl(_NTO_TCTL_RUNMASK_GET_AND_SET, &runmask) == -1) return -1;
    return __builtin_ctzll(runmask);
}

/* Bind thread to specific CPU (for cross-core tests) */
static inline int bind_to_cpu(int cpu) {
    return set_cpu_affinity(cpu);
}

/* ========================================================================
 * Adaptive Partitioning (APS) Helpers
 * ======================================================================== */

/* Create APS partition */
static inline int aps_create_partition(const char *name, int budget_percent, int critical_budget_percent) {
    sched_aps_create_parms_t create = {
        .budget_percent = budget_percent,
        .critical_budget_percent = critical_budget_percent,
        .name = (char*)name
    };
    return SchedCtl(SCHED_APS_CREATE_PARTITION, &create, sizeof(create));
}

/* Join thread to APS partition */
static inline int aps_join_partition(const char *name) {
    sched_aps_join_parms_t join = {
        .name = (char*)name,
        .id = 0
    };
    return SchedCtl(SCHED_APS_JOIN_PARTITION, &join, sizeof(join));
}

/* Set partition for current thread (by ID) */
static inline int aps_set_partition(int partition_id) {
    sched_aps_partition_parms_t parms = { .id = partition_id };
    return SchedCtl(SCHED_APS_SET_PARTITION, &parms, sizeof(parms));
}

/* Get partition info */
static inline int aps_get_partition_info(sched_aps_info_parms_t *info) {
    return SchedCtl(SCHED_APS_QUERY_PARTITION, info, sizeof(*info));
}

/* Get all partition info */
static inline int aps_get_all_partitions(sched_aps_query_parms_t *query, int max_partitions) {
    return SchedCtl(SCHED_APS_QUERY_PARTITION, query, sizeof(*query) + max_partitions * sizeof(sched_aps_info_parms_t));
}

/* ========================================================================
 * Message Passing Helpers
 * ======================================================================== */

/* Create channel with default flags */
static inline int create_channel(unsigned flags) {
    return ChannelCreate(flags);
}

/* Connect to channel (local) */
static inline int connect_channel(int chid, int pid) {
    return ConnectAttach(pid ? pid : 0, chid, _NTO_SIDE_CHANNEL, 0, 0);
}

/* Standard MsgSend with error handling */
static inline int msg_send(int coid, const void *smsg, size_t sbytes, void *rmsg, size_t rbytes) {
    return MsgSend(coid, smsg, sbytes, rmsg, rbytes);
}

/* Send pulse */
static inline int msg_send_pulse(int coid, int priority, int code, int value) {
    struct _pulse pulse = {
        .type = _PULSE_TYPE,
        .subtype = 0,
        .code = code,
        .value.sival_int = value
    };
    return MsgSendPulse(coid, priority, code, value);
}

/* Receive message (blocking) */
static inline int msg_receive(int chid, void *msg, size_t bytes, struct _msg_info *info) {
    return MsgReceive(chid, msg, bytes, info);
}

/* Reply to message */
static inline int msg_reply(int rcvid, int status, const void *msg, size_t bytes) {
    return MsgReply(rcvid, status, msg, bytes);
}

/* Error-checking wrappers */
#define CHECK_MSG_SEND(coid, smsg, sbytes, rmsg, rbytes) \
    do { \
        int _rc = msg_send(coid, smsg, sbytes, rmsg, rbytes); \
        if (_rc == -1) { \
            fprintf(stderr, "MsgSend failed at %s:%d: %s\n", __FILE__, __LINE__, strerror(errno)); \
        } \
    } while(0)

/* ========================================================================
 * Interrupt Handling
 * ======================================================================== */

/* Interrupt handler prototype */
typedef const struct sigevent* (*interrupt_handler_t)(void *area, int id);

/* Attach interrupt handler */
static inline int interrupt_attach(int vector, interrupt_handler_t handler, void *area, int flags) {
    struct sigevent event;
    SIGEV_INTR_INIT(&event);
    return InterruptAttach(vector, handler, area, 0, flags);
}

/* Detach interrupt */
static inline int interrupt_detach(int id) {
    return InterruptDetach(id);
}

/* Wait for interrupt */
static inline int interrupt_wait(int id, uint64_t *timestamp) {
    struct timespec ts;
    int rc = InterruptWait(id, &ts);
    if (timestamp && rc != -1) {
        *timestamp = (uint64_t)ts.tv_sec * 1000000000ULL + ts.tv_nsec;
    }
    return rc;
}

/* ========================================================================
 * Mutex with Priority Inheritance
 * ======================================================================== */

/* Initialize mutex with priority inheritance */
static inline int mutex_init_pi(pthread_mutex_t *mutex) {
    pthread_mutexattr_t attr;
    pthread_mutexattr_init(&attr);
    pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);
    pthread_mutexattr_settype(&attr, PTHREAD_MUTEX_NORMAL);
    int rc = pthread_mutex_init(mutex, &attr);
    pthread_mutexattr_destroy(&attr);
    return rc;
}

/* ========================================================================
 * Lock-Free Ring Buffer (Single Producer / Single Consumer)
 * ======================================================================== */

/* Initialize ring buffer (must be power of 2 size) */
static inline latency_ringbuffer_t* ringbuffer_create(uint32_t size) {
    /* Round up to power of 2 */
    size--;
    size |= size >> 1;
    size |= size >> 2;
    size |= size >> 4;
    size |= size >> 8;
    size |= size >> 16;
    size++;
    
    size_t total_size = sizeof(latency_ringbuffer_t) + size * sizeof(latency_sample_t);
    latency_ringbuffer_t *rb = calloc(1, total_size);
    if (!rb) return NULL;
    
    rb->size = size;
    rb->mask = size - 1;
    rb->head = 0;
    rb->tail = 0;
    return rb;
}

/* Destroy ring buffer */
static inline void ringbuffer_destroy(latency_ringbuffer_t *rb) {
    free(rb);
}

/* Try to push sample (non-blocking, returns 0 on success, -1 if full) */
static inline int ringbuffer_push(latency_ringbuffer_t *rb, const latency_sample_t *sample) {
    uint32_t head = rb->head;
    uint32_t next_head = (head + 1) & rb->mask;
    
    if (next_head == rb->tail) {
        return -1;  /* Full */
    }
    
    rb->samples[head] = *sample;
    __atomic_store_n(&rb->head, next_head, __ATOMIC_RELEASE);
    return 0;
}

/* Try to pop sample (non-blocking, returns 0 on success, -1 if empty) */
static inline int ringbuffer_pop(latency_ringbuffer_t *rb, latency_sample_t *sample) {
    uint32_t tail = rb->tail;
    
    if (tail == rb->head) {
        return -1;  /* Empty */
    }
    
    *sample = rb->samples[tail];
    __atomic_store_n(&rb->tail, (tail + 1) & rb->mask, __ATOMIC_RELEASE);
    return 0;
}

/* Get available samples */
static inline uint32_t ringbuffer_available(const latency_ringbuffer_t *rb) {
    uint32_t head = __atomic_load_n(&rb->head, __ATOMIC_ACQUIRE);
    uint32_t tail = __atomic_load_n(&rb->tail, __ATOMIC_ACQUIRE);
    return (head >= tail) ? (head - tail) : (rb->size - tail + head);
}

/* Get free space */
static inline uint32_t ringbuffer_free(const latency_ringbuffer_t *rb) {
    return rb->size - 1 - ringbuffer_available(rb);
}

/* ========================================================================
 * Statistics Computation
 * ======================================================================== */

/* Update running statistics with new sample */
static inline void stats_update(latency_stats_t *stats, uint64_t value_ns) {
    stats->count++;
    if (value_ns < stats->min_ns || stats->count == 1) stats->min_ns = value_ns;
    if (value_ns > stats->max_ns) stats->max_ns = value_ns;
    stats->sum_ns += value_ns;
    stats->sum_sq_ns += value_ns * value_ns;
    
    /* Histogram bucket (log2) */
    if (value_ns > 0) {
        int bucket = 63 - __builtin_clzll(value_ns);
        if (bucket >= LATENCY_HISTOGRAM_BUCKETS) bucket = LATENCY_HISTOGRAM_BUCKETS - 1;
        stats->histogram[bucket]++;
    } else {
        stats->histogram[0]++;
    }
}

/* Compute percentiles from histogram */
static inline void stats_compute_percentiles(latency_stats_t *stats) {
    if (stats->count == 0) return;
    
    uint64_t target_counts[] = {
        stats->count / 2,           /* p50 */
        stats->count * 90 / 100,    /* p90 */
        stats->count * 99 / 100,    /* p99 */
        stats->count * 999 / 1000,  /* p999 */
        stats->count * 9999 / 10000 /* p9999 */
    };
    uint64_t *percentiles[] = {
        &stats->p50_ns, &stats->p90_ns, &stats->p99_ns, &stats->p999_ns, &stats->p9999_ns
    };
    
    uint64_t cumulative = 0;
    for (int b = 0; b < LATENCY_HISTOGRAM_BUCKETS; b++) {
        cumulative += stats->histogram[b];
        for (int p = 0; p < 5; p++) {
            if (cumulative >= target_counts[p] && *percentiles[p] == 0) {
                *percentiles[p] = (1ULL << b);  /* Approximate: bucket lower bound */
            }
        }
    }
    
    /* Ensure max is at least p9999 */
    if (stats->p9999_ns == 0) stats->p9999_ns = stats->max_ns;
    if (stats->p999_ns == 0) stats->p999_ns = stats->max_ns;
    if (stats->p99_ns == 0) stats->p99_ns = stats->max_ns;
    if (stats->p90_ns == 0) stats->p90_ns = stats->max_ns;
    if (stats->p50_ns == 0) stats->p50_ns = stats->max_ns;
}

/* Reset statistics */
static inline void stats_reset(latency_stats_t *stats) {
    memset(stats, 0, sizeof(*stats));
    stats->min_ns = UINT64_MAX;
}

/* Print statistics (for debugging) */
static inline void stats_print(const latency_stats_t *stats, const char *label, uint64_t cycles_per_sec) {
    if (stats->count == 0) {
        printf("%s: no samples\n", label);
        return;
    }
    
    double mean_ns = (double)stats->sum_ns / stats->count;
    double variance = (double)stats->sum_sq_ns / stats->count - mean_ns * mean_ns;
    double stddev_ns = variance > 0 ? sqrt(variance) : 0;
    
    printf("%s: count=%" PRIu64 " min=%.3fμs max=%.3fμs mean=%.3fμs stddev=%.3fμs p50=%.3fμs p99=%.3fμs p999=%.3fμs\n",
           label,
           stats->count,
           stats->min_ns / 1000.0,
           stats->max_ns / 1000.0,
           mean_ns / 1000.0,
           stddev_ns / 1000.0,
           stats->p50_ns / 1000.0,
           stats->p99_ns / 1000.0,
           stats->p999_ns / 1000.0);
}

/* ========================================================================
 * Error Handling Macros
 * ======================================================================== */

#define QNX_CHECK(call) \
    do { \
        int _rc = (call); \
        if (_rc == -1) { \
            fprintf(stderr, "QNX ERROR at %s:%d: %s failed: %s\n", \
                    __FILE__, __LINE__, #call, strerror(errno)); \
            return -1; \
        } \
    } while(0)

#define QNX_CHECK_VOID(call) \
    do { \
        int _rc = (call); \
        if (_rc == -1) { \
            fprintf(stderr, "QNX ERROR at %s:%d: %s failed: %s\n", \
                    __FILE__, __LINE__, #call, strerror(errno)); \
            return; \
        } \
    } while(0)

/* ========================================================================
 * Utility: CPU Count
 * ======================================================================== */

static inline int get_cpu_count(void) {
    return sysconf(_SC_NPROCESSORS_ONLN);
}

/* ========================================================================
 * JSON Helpers (minimal, for resource manager output)
 * ======================================================================== */

/* Write stats as JSON to buffer */
static inline int stats_to_json(const latency_stats_t *stats, const char *name, 
                                 char *buf, size_t buf_size, uint64_t cycles_per_sec) {
    if (stats->count == 0) {
        return snprintf(buf, buf_size, "\"%s\":{\"count\":0}", name);
    }
    
    double mean_ns = (double)stats->sum_ns / stats->count;
    double variance = (double)stats->sum_sq_ns / stats->count - mean_ns * mean_ns;
    double stddev_ns = variance > 0 ? sqrt(variance) : 0;
    
    return snprintf(buf, buf_size,
        "\"%s\":{\"count\":%" PRIu64 ",\"min_ns\":%" PRIu64 ",\"max_ns\":%" PRIu64
        ",\"mean_ns\":%.3f,\"stddev_ns\":%.3f,\"p50_ns\":%" PRIu64
        ",\"p90_ns\":%" PRIu64 ",\"p99_ns\":%" PRIu64 ",\"p999_ns\":%" PRIu64
        ",\"p9999_ns\":%" PRIu64 "}",
        name, stats->count, stats->min_ns, stats->max_ns,
        mean_ns, stddev_ns,
        stats->p50_ns, stats->p90_ns, stats->p99_ns, stats->p999_ns, stats->p9999_ns);
}

#endif /* QNX_HELPERS_H */