/*
 * latency_types.h - Common data types for QNX Real-Time Latency Lab
 * 
 * Defines all shared structures, constants, and devctl commands
 * used by the resource manager, measurement agents, and host dashboard.
 */

#ifndef LATENCY_TYPES_H
#define LATENCY_TYPES_H

#include <stdint.h>
#include <sys/neutrino.h>
#include <sys/iomsg.h>

/* ========================================================================
 * Version & Magic
 * ======================================================================== */
#define LATENCY_MAJOR_VERSION    1
#define LATENCY_MINOR_VERSION    0
#define LATENCY_MAGIC            0x4C544E43  /* 'LTNC' - Latency */

/* ========================================================================
 * Measurement Types
 * ======================================================================== */
typedef enum {
    LATENCY_TYPE_SCHEDULING     = 0,  /* Thread ready -> running */
    LATENCY_TYPE_INTERRUPT      = 1,  /* IRQ -> handler entry */
    LATENCY_TYPE_MSGPASS        = 2,  /* MsgSend -> MsgReply round-trip */
    LATENCY_TYPE_PRIO_INHERIT   = 3,  /* Priority inheritance blocking */
    LATENCY_TYPE_CROSS_CORE     = 4,  /* Cross-CPU migration */
    LATENCY_TYPE_APS_SWITCH     = 5,  /* APS partition context switch */
    LATENCY_TYPE_MAX            = 6
} latency_type_e;

/* Human-readable names */
extern const char* latency_type_names[LATENCY_TYPE_MAX];

/* ========================================================================
 * Configuration
 * ======================================================================== */
#define LATENCY_MAX_SAMPLES       10000000  /* 10M samples per type */
#define LATENCY_HISTOGRAM_BUCKETS 64        /* Log2 buckets: 0.125us - 4096us */
#define LATENCY_MAX_PAYLOAD_SIZE  65536     /* 64KB max message payload */
#define LATENCY_RINGBUFFER_SIZE   (1024 * 1024)  /* 1M entries */

/* Measurement configuration */
typedef struct {
    uint32_t magic;                    /* Must be LATENCY_MAGIC */
    uint32_t version;                  /* (major << 16) | minor */
    
    /* Sampling control */
    uint64_t sample_count;             /* Total samples to collect (0 = infinite) */
    uint64_t warmup_samples;           /* Samples to discard at start */
    uint32_t report_interval_ms;       /* Push interval to resource manager */
    
    /* Scheduling latency config */
    int      sched_priority;           /* Thread priority (1-63) */
    int      sched_policy;             /* SCHED_FIFO, SCHED_RR, SCHED_OTHER */
    uint64_t sched_period_ns;          /* Period in nanoseconds */
    int      sched_cpu;                /* CPU affinity (-1 = any) */
    int      sched_inject_pi;          /* Inject priority inversion (0/1) */
    
    /* Interrupt latency config */
    int      irq_vector;               /* Interrupt vector to measure */
    int      irq_cpu;                  /* Target CPU for IRQ */
    
    /* Message passing config */
    int      msgpass_server_prio;      /* Server thread priority */
    int      msgpass_client_prio;      /* Client thread priority */
    size_t   msgpass_payload_sizes[8]; /* Payload sizes to test */
    int      msgpass_payload_count;    /* Number of payload sizes */
    int      msgpass_use_pulses;       /* Test pulses vs messages (0/1) */
    int      msgpass_cross_partition;  /* Cross APS partition (0/1) */
    
    /* Priority inheritance config */
    int      pi_mutex_prio_low;        /* Low priority holder */
    int      pi_mutex_prio_high;       /* High priority waiter */
    int      pi_mutex_prio_medium;     /* Medium priority interferer */
    
    /* Cross-core config */
    int      cross_core_cpu_from;      /* Source CPU */
    int      cross_core_cpu_to;        /* Target CPU */
    
    /* APS config */
    char     aps_partition_critical[32];   /* Critical partition name */
    char     aps_partition_besteffort[32]; /* Best-effort partition name */
    int      aps_budget_critical;      /* Critical budget % */
    int      aps_budget_besteffort;    /* Best-effort budget % */
    
    /* Output control */
    int      output_json;              /* Output JSON (1) or binary (0) */
    int      output_histogram;         /* Include histogram in output */
} latency_config_t;

/* ========================================================================
 * Statistics & Results
 * ======================================================================== */
typedef struct {
    uint64_t count;                    /* Number of samples */
    uint64_t min_ns;                   /* Minimum latency (ns) */
    uint64_t max_ns;                   /* Maximum latency (ns) */
    uint64_t sum_ns;                   /* Sum for mean calculation */
    uint64_t sum_sq_ns;                /* Sum of squares for stddev */
    
    /* Percentiles (computed from histogram) */
    uint64_t p50_ns;                   /* Median */
    uint64_t p90_ns;                   /* 90th percentile */
    uint64_t p99_ns;                   /* 99th percentile */
    uint64_t p999_ns;                  /* 99.9th percentile */
    uint64_t p9999_ns;                 /* 99.99th percentile */
    
    /* Histogram (log2 buckets: bucket[i] = count of samples in [2^i, 2^(i+1)) ns) */
    uint64_t histogram[LATENCY_HISTOGRAM_BUCKETS];
    
    /* Metadata */
    uint64_t start_time_ns;            /* Measurement start (ClockCycles) */
    uint64_t end_time_ns;              /* Measurement end */
    uint32_t cpu_hz;                   /* ClockCycles() frequency */
    int      cpu_count;                /* Number of CPUs */
} latency_stats_t;

/* Per-type statistics */
typedef struct {
    latency_stats_t stats[LATENCY_TYPE_MAX];
    uint32_t active_types;             /* Bitmask of active measurement types */
} latency_all_stats_t;

/* ========================================================================
 * Resource Manager Protocol
 * ======================================================================== */
/* Device path */
#define LATENCY_DEVICE_PATH     "/dev/latency"

/* devctl commands */
#define LATENCY_DEVCTL_BASE     _IOC('_', 'L', 0x00)

#define LATENCY_DEVCTL_START        _IO(LATENCY_DEVCTL_BASE, 0x01)  /* Start measurement */
#define LATENCY_DEVCTL_STOP         _IO(LATENCY_DEVCTL_BASE, 0x02)  /* Stop measurement */
#define LATENCY_DEVCTL_GET_CONFIG   _IOR(LATENCY_DEVCTL_BASE, 0x03, latency_config_t)
#define LATENCY_DEVCTL_SET_CONFIG   _IOW(LATENCY_DEVCTL_BASE, 0x04, latency_config_t)
#define LATENCY_DEVCTL_GET_STATS    _IOR(LATENCY_DEVCTL_BASE, 0x05, latency_all_stats_t)
#define LATENCY_DEVCTL_RESET_STATS  _IO(LATENCY_DEVCTL_BASE, 0x06)  /* Reset all stats */
#define LATENCY_DEVCTL_GET_VERSION  _IOR(LATENCY_DEVCTL_BASE, 0x07, uint32_t)  /* Version */
#define LATENCY_DEVCTL_INJECT_PI    _IO(LATENCY_DEVCTL_BASE, 0x08)  /* Trigger PI scenario */

/* Read/Write protocol:
 * - read(): Returns JSON snapshot of all stats (if config.output_json=1)
 * - write(): Accepts JSON config update (partial)
 */

/* ========================================================================
 * Ring Buffer (Lock-free, Single-Producer/Single-Consumer)
 * ======================================================================== */
typedef struct {
    uint64_t timestamp_ns;             /* ClockCycles() at measurement */
    uint32_t type;                     /* latency_type_e */
    uint32_t cpu;                      /* CPU where measured */
    uint64_t value_ns;                 /* Latency value in nanoseconds */
    uint32_t metadata;                 /* Type-specific: payload size, partition ID, etc. */
} latency_sample_t;

typedef struct {
    volatile uint32_t head;            /* Producer index */
    volatile uint32_t tail;            /* Consumer index */
    uint32_t size;                     /* Buffer size (power of 2) */
    uint32_t mask;                     /* size - 1 */
    latency_sample_t samples[];        /* Flexible array */
} latency_ringbuffer_t;

/* ========================================================================
 * APS Partition Info (for dashboard)
 * ======================================================================== */
#define LATENCY_MAX_APS_PARTITIONS  16
#define LATENCY_MAX_APS_NAME        32

typedef struct {
    char name[LATENCY_MAX_APS_NAME];
    int  id;
    int  budget_percent;               /* Configured budget % */
    int  critical_budget_percent;      /* Critical budget % (for bankruptcy) */
    uint64_t used_cycles;              /* Cycles used in current window */
    uint64_t total_cycles;             /* Total cycles in window */
    int  bankruptcy_count;             /* Number of bankruptcies */
    int  is_critical;                  /* 1 = critical partition */
} aps_partition_info_t;

typedef struct {
    uint32_t partition_count;
    aps_partition_info_t partitions[LATENCY_MAX_APS_PARTITIONS];
    uint64_t timestamp_ns;
} aps_status_t;

/* ========================================================================
 * Message Passing Benchmark Results
 * ======================================================================== */
#define LATENCY_MAX_PAYLOAD_SIZES  8

typedef struct {
    size_t payload_size;
    latency_stats_t msg_send_recv;     /* MsgSend/MsgReply */
    latency_stats_t pulse_send;        /* MsgSendPulse */
    int    cross_partition;            /* 1 = cross APS partition */
} msgpass_result_t;

typedef struct {
    uint32_t result_count;
    msgpass_result_t results[LATENCY_MAX_PAYLOAD_SIZES];
    uint64_t timestamp_ns;
} msgpass_benchmark_t;

/* ========================================================================
 * JSON Output Structures (for dashboard)
 * ======================================================================== */
/* These match the JSON structure sent to the dashboard via WebSocket */

#define LATENCY_JSON_MAX_LEN  (64 * 1024)  /* Max JSON output size */

#endif /* LATENCY_TYPES_H */