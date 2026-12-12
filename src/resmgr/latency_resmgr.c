/*
 * latency_resmgr.c - QNX Resource Manager for Latency Measurements
 * 
 * Implements /dev/latency resource manager that exports real-time
 * latency statistics via read(), write(), and devctl() interfaces.
 * 
 * QNX Primitives Used:
 * - dispatch_create(), dispatch_context_alloc()
 * - resmgr_attach(), iofunc_attr_t, iofunc_funcs_t
 * - thread_pool_create(), thread_pool_start()
 * - iofunc_read_verify(), iofunc_write_verify()
 * - devctl() handling for control commands
 * 
 * Message Passing: Uses QNX native message passing (MsgReceive/MsgReply)
 * Resource Manager Framework: iofunc/resmgr layer
 */

#define _FILE_OFFSET_BITS 64

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/resmgr.h>
#include <sys/neutrino.h>
#include <pthread.h>
#include <inttypes.h>
#include <time.h>
#include <math.h>

#include "latency_types.h"
#include "qnx_helpers.h"
#include "ringbuffer.h"

/* ========================================================================
 * Global State
 * ======================================================================== */

typedef struct {
    /* Resource manager attributes */
    iofunc_attr_t attr;
    iofunc_funcs_t funcs;
    resmgr_connect_funcs_t connect_funcs;
    resmgr_io_funcs_t io_funcs;
    
    /* Dispatch & thread pool */
    dispatch_t *dpp;
    thread_pool_t *tpp;
    dispatch_context_t *ctp;
    
    /* Measurement state */
    latency_config_t config;
    latency_all_stats_t stats;
    ringbuffer_t *sample_buffer;
    
    /* Synchronization */
    pthread_mutex_t stats_mutex;
    pthread_mutex_t config_mutex;
    volatile int measurement_active;
    volatile int should_stop;
    
    /* Thread handles */
    pthread_t producer_thread;
    pthread_t consumer_thread;
    pthread_t aps_stresser_thread;
    pthread_t msgpass_bench_thread;
    
    /* APS status */
    aps_status_t aps_status;
    
    /* Message passing benchmark results */
    msgpass_benchmark_t msgpass_results;
    
    /* Start time */
    uint64_t start_cycles;
    uint64_t cycles_per_sec;
} latency_resmgr_t;

static latency_resmgr_t *g_resmgr = NULL;

/* ========================================================================
 * Forward Declarations
 * ======================================================================== */

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb);
static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb);
static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb);
static int io_open(resmgr_context_t *ctp, io_open_t *msg, RESMGR_HANDLE_T *handle, void *extra);

static void* measurement_producer_thread(void *arg);
static void* measurement_consumer_thread(void *arg);
static void* aps_stresser_thread(void *arg);
static void* msgpass_bench_thread(void *arg);

static int start_measurement(void);
static int stop_measurement(void);
static void reset_statistics(void);
static void update_aps_status(void);
static int generate_json_stats(char *buf, size_t buf_size);

/* ========================================================================
 * Resource Manager Initialization
 * ======================================================================== */

int main(int argc, char *argv[]) {
    printf("=== QNX Latency Resource Manager Starting ===\n");
    printf("QNX SDP Version: %s\n", _syspage_ptr->system_private->syspage_version > 0 ? "8.0+" : "unknown");
    
    /* Allocate global state */
    g_resmgr = calloc(1, sizeof(latency_resmgr_t));
    if (!g_resmgr) {
        fprintf(stderr, "Failed to allocate resource manager state\n");
        return EXIT_FAILURE;
    }
    
    g_resmgr->cycles_per_sec = get_clock_cycles_per_sec();
    g_resmgr->start_cycles = ClockCycles();
    
    /* Initialize default configuration */
    g_resmgr->config.magic = LATENCY_MAGIC;
    g_resmgr->config.version = (LATENCY_MAJOR_VERSION << 16) | LATENCY_MINOR_VERSION;
    g_resmgr->config.sample_count = 0;           /* Infinite */
    g_resmgr->config.warmup_samples = 1000;
    g_resmgr->config.report_interval_ms = 100;
    g_resmgr->config.sched_priority = 63;
    g_resmgr->config.sched_policy = SCHED_FIFO;
    g_resmgr->config.sched_period_ns = 1000000;  /* 1ms */
    g_resmgr->config.sched_cpu = -1;
    g_resmgr->config.sched_inject_pi = 0;
    g_resmgr->config.irq_vector = -1;
    g_resmgr->config.irq_cpu = 0;
    g_resmgr->config.msgpass_server_prio = 10;
    g_resmgr->config.msgpass_client_prio = 63;
    g_resmgr->config.msgpass_payload_sizes[0] = 0;
    g_resmgr->config.msgpass_payload_sizes[1] = 64;
    g_resmgr->config.msgpass_payload_sizes[2] = 1024;
    g_resmgr->config.msgpass_payload_sizes[3] = 4096;
    g_resmgr->config.msgpass_payload_sizes[4] = 65536;
    g_resmgr->config.msgpass_payload_count = 5;
    g_resmgr->config.msgpass_use_pulses = 1;
    g_resmgr->config.msgpass_cross_partition = 0;
    g_resmgr->config.pi_mutex_prio_low = 10;
    g_resmgr->config.pi_mutex_prio_high = 63;
    g_resmgr->config.pi_mutex_prio_medium = 30;
    g_resmgr->config.cross_core_cpu_from = 0;
    g_resmgr->config.cross_core_cpu_to = 1;
    strncpy(g_resmgr->config.aps_partition_critical, "Critical", sizeof(g_resmgr->config.aps_partition_critical) - 1);
    strncpy(g_resmgr->config.aps_partition_besteffort, "BestEffort", sizeof(g_resmgr->config.aps_partition_besteffort) - 1);
    g_resmgr->config.aps_budget_critical = 70;
    g_resmgr->config.aps_budget_besteffort = 30;
    g_resmgr->config.output_json = 1;
    g_resmgr->config.output_histogram = 1;
    
    /* Initialize mutexes */
    pthread_mutex_init(&g_resmgr->stats_mutex, NULL);
    pthread_mutex_init(&g_resmgr->config_mutex, NULL);
    
    /* Create sample ring buffer (1M entries) */
    g_resmgr->sample_buffer = ringbuffer_create(LATENCY_RINGBUFFER_SIZE);
    if (!g_resmgr->sample_buffer) {
        fprintf(stderr, "Failed to create ring buffer\n");
        return EXIT_FAILURE;
    }
    
    /* Initialize statistics */
    reset_statistics();
    
    /* Create dispatch interface */
    g_resmgr->dpp = dispatch_create();
    if (!g_resmgr->dpp) {
        perror("dispatch_create");
        return EXIT_FAILURE;
    }
    
    /* Initialize resource manager attributes */
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &g_resmgr->connect_funcs,
                     _RESMGR_IO_NFUNCS, &g_resmgr->io_funcs);
    
    g_resmgr->connect_funcs.open = io_open;
    g_resmgr->io_funcs.read = io_read;
    g_resmgr->io_funcs.write = io_write;
    g_resmgr->io_funcs.devctl = io_devctl;
    
    iofunc_attr_init(&g_resmgr->attr, S_IFCHR | 0666, NULL, NULL);
    
    /* Attach resource manager */
    resmgr_attach_t attach = {
        .path = LATENCY_DEVICE_PATH,
        .flags = _RESMGR_FLAG_BEFORE | _RESMGR_FLAG_AFTER,
        .connect_funcs = &g_resmgr->connect_funcs,
        .io_funcs = &g_resmgr->io_funcs,
        .attr = &g_resmgr->attr
    };
    
    if (resmgr_attach(g_resmgr->dpp, &attach, NULL, NULL) == -1) {
        perror("resmgr_attach");
        return EXIT_FAILURE;
    }
    
    printf("Registered resource manager at %s\n", LATENCY_DEVICE_PATH);
    
    /* Create thread pool */
    thread_pool_attr_t pool_attr = {
        .handle = g_resmgr->dpp,
        .context_alloc = dispatch_context_alloc,
        .block_func = dispatch_block,
        .handler_func = dispatch_handler,
        .context_free = dispatch_context_free,
        .lo_water = 2,
        .hi_water = 4,
        .maximum = 10,
        .increment = 1
    };
    
    g_resmgr->tpp = thread_pool_create(&pool_attr, POOL_FLAG_EXIT_SELF);
    if (!g_resmgr->tpp) {
        perror("thread_pool_create");
        return EXIT_FAILURE;
    }
    
    /* Allocate dispatch context */
    g_resmgr->ctp = dispatch_context_alloc(g_resmgr->dpp);
    
    printf("Resource manager ready. Starting measurement threads...\n");
    
    /* Start measurement threads */
    start_measurement();
    
    printf("Starting thread pool event loop...\n");
    
    /* Run thread pool (blocks forever) */
    thread_pool_start(g_resmgr->tpp);
    
    /* Cleanup (never reached in normal operation) */
    stop_measurement();
    thread_pool_destroy(g_resmgr->tpp);
    dispatch_destroy(g_resmgr->dpp);
    ringbuffer_destroy(g_resmgr->sample_buffer);
    pthread_mutex_destroy(&g_resmgr->stats_mutex);
    pthread_mutex_destroy(&g_resmgr->config_mutex);
    free(g_resmgr);
    
    return EXIT_SUCCESS;
}

/* ========================================================================
 * Resource Manager Callbacks
 * ======================================================================== */

static int io_open(resmgr_context_t *ctp, io_open_t *msg, RESMGR_HANDLE_T *handle, void *extra) {
    return iofunc_open_default(ctp, msg, handle, extra);
}

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    /* Verify read access */
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    
    /* Generate JSON output */
    char json_buf[LATENCY_JSON_MAX_LEN];
    int json_len = generate_json_stats(json_buf, sizeof(json_buf));
    
    if (json_len <= 0) {
        return _RESMGR_ERRNO(EIO);
    }
    
    /* Set up IOV for response */
    SETIOV(ctp->iov, json_buf, json_len);
    
    /* Update OCB offset */
    ocb->offset = json_len;
    
    return _RESMGR_NPARTS(1);
}

static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb) {
    /* Verify write access */
    int status = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    
    /* Read the incoming data (JSON config update) */
    char *buf = malloc(msg->i.nbytes + 1);
    if (!buf) return _RESMGR_ERRNO(ENOMEM);
    
    resmgr_msgread(ctp, buf, msg->i.nbytes, sizeof(*msg));
    buf[msg->i.nbytes] = '\0';
    
    /* Parse JSON config (simplified - in production use cJSON or similar) */
    pthread_mutex_lock(&g_resmgr->config_mutex);
    
    /* Simple parsing for key fields - real implementation would use JSON parser */
    if (strstr(buf, "\"sample_count\"")) {
        char *val = strstr(buf, "\"sample_count\"");
        val = strchr(val, ':');
        if (val) g_resmgr->config.sample_count = strtoull(val + 1, NULL, 10);
    }
    if (strstr(buf, "\"sched_priority\"")) {
        char *val = strstr(buf, "\"sched_priority\"");
        val = strchr(val, ':');
        if (val) g_resmgr->config.sched_priority = atoi(val + 1);
    }
    if (strstr(buf, "\"sched_period_ns\"")) {
        char *val = strstr(buf, "\"sched_period_ns\"");
        val = strchr(val, ':');
        if (val) g_resmgr->config.sched_period_ns = strtoull(val + 1, NULL, 10);
    }
    if (strstr(buf, "\"measurement_active\":true")) {
        pthread_mutex_unlock(&g_resmgr->config_mutex);
        start_measurement();
        free(buf);
        return _RESMGR_NPARTS(0);
    }
    if (strstr(buf, "\"measurement_active\":false")) {
        pthread_mutex_unlock(&g_resmgr->config_mutex);
        stop_measurement();
        free(buf);
        return _RESMGR_NPARTS(0);
    }
    
    pthread_mutex_unlock(&g_resmgr->config_mutex);
    free(buf);
    
    return _RESMGR_NPARTS(0);
}

static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb) {
    void *data = _DEVCTL_DATA(msg->i);
    int nbytes = 0;
    int status = EOK;
    
    switch (msg->i.dcmd) {
        case LATENCY_DEVCTL_START:
            start_measurement();
            break;
            
        case LATENCY_DEVCTL_STOP:
            stop_measurement();
            break;
            
        case LATENCY_DEVCTL_GET_CONFIG: {
            pthread_mutex_lock(&g_resmgr->config_mutex);
            memcpy(data, &g_resmgr->config, sizeof(latency_config_t));
            pthread_mutex_unlock(&g_resmgr->config_mutex);
            nbytes = sizeof(latency_config_t);
            break;
        }
        
        case LATENCY_DEVCTL_SET_CONFIG: {
            latency_config_t *new_config = (latency_config_t*)data;
            if (new_config->magic == LATENCY_MAGIC) {
                pthread_mutex_lock(&g_resmgr->config_mutex);
                memcpy(&g_resmgr->config, new_config, sizeof(latency_config_t));
                pthread_mutex_unlock(&g_resmgr->config_mutex);
            } else {
                status = EINVAL;
            }
            break;
        }
        
        case LATENCY_DEVCTL_GET_STATS: {
            pthread_mutex_lock(&g_resmgr->stats_mutex);
            update_aps_status();
            memcpy(data, &g_resmgr->stats, sizeof(latency_all_stats_t));
            pthread_mutex_unlock(&g_resmgr->stats_mutex);
            nbytes = sizeof(latency_all_stats_t);
            break        }
        
        case LATENCY_DEVCTL_RESET_STATS:
            reset_statistics();
            break;
            
        case LATENCY_DEVCTL_GET_VERSION: {
            uint32_t version = (LATENCY_MAJOR_VERSION << 16) | LATENCY_MINOR_VERSION;
            memcpy(data, &version, sizeof(uint32_t));
            nbytes = sizeof(uint32_t);
            break;
        }
        
        case LATENCY_DEVCTL_INJECT_PI:
            /* Signal producer to inject priority inversion */
            /* Implementation depends on producer thread design */
            break;
            
        default:
            status = ENOTTY;
            break;
    }
    
    if (status != EOK) return _RESMGR_ERRNO(status);
    
    memset(&msg->o, 0, sizeof(msg->o));
    msg->o.nbytes = nbytes;
    msg->o.ret_val = 0;
    
    return _RESMGR_PTR(ctp, &msg->o, sizeof(msg->o) + nbytes);
}

/* ========================================================================
 * Measurement Control
 * ======================================================================== */

static int start_measurement(void) {
    if (g_resmgr->measurement_active) {
        printf("Measurement already active\n");
        return 0;
    }
    
    printf("Starting measurement threads...\n");
    g_resmgr->should_stop = 0;
    g_resmgr->measurement_active = 1;
    g_resmgr->start_cycles = ClockCycles();
    
    /* Reset statistics */
    reset_statistics();
    
    /* Create producer thread (scheduling latency) */
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, g_resmgr->config.sched_policy);
    struct sched_param param = { .sched_priority = g_resmgr->config.sched_priority };
    pthread_attr_setschedparam(&attr, &param);
    
    if (g_resmgr->config.sched_cpu >= 0) {
        cpu_set_t cpuset;
        CPU_ZERO(&cpuset);
        CPU_SET(g_resmgr->config.sched_cpu, &cpuset);
        pthread_attr_setaffinity_np(&attr, sizeof(cpu_set_t), &cpuset);
    }
    
    pthread_create(&g_resmgr->producer_thread, &attr, measurement_producer_thread, NULL);
    pthread_create(&g_resmgr->consumer_thread, NULL, measurement_consumer_thread, NULL);
    pthread_create(&g_resmgr->aps_stresser_thread, NULL, aps_stresser_thread, NULL);
    pthread_create(&g_resmgr->msgpass_bench_thread, NULL, msgpass_bench_thread, NULL);
    
    pthread_attr_destroy(&attr);
    
    printf("Measurement threads started\n");
    return 0;
}

static int stop_measurement(void) {
    if (!g_resmgr->measurement_active) return 0;
    
    printf("Stopping measurement threads...\n");
    g_resmgr->should_stop = 1;
    g_resmgr->measurement_active = 0;
    
    /* Wait for threads to finish */
    pthread_join(g_resmgr->producer_thread, NULL);
    pthread_join(g_resmgr->consumer_thread, NULL);
    pthread_join(g_resmgr->aps_stresser_thread, NULL);
    pthread_join(g_resmgr->msgpass_bench_thread, NULL);
    
    printf("Measurement threads stopped\n");
    return 0;
}

static void reset_statistics(void) {
    pthread_mutex_lock(&g_resmgr->stats_mutex);
    memset(&g_resmgr->stats, 0, sizeof(latency_all_stats_t));
    for (int i = 0; i < LATENCY_TYPE_MAX; i++) {
        g_resmgr->stats.stats[i].min_ns = UINT64_MAX;
    }
    g_resmgr->stats.active_types = 0;
    pthread_mutex_unlock(&g_resmgr->stats_mutex);
    
    /* Clear ring buffer */
    while (ringbuffer_pop(g_resmgr->sample_buffer, &(latency_sample_t){0}) == 0) {
        /* Drain */
    }
}

/* ========================================================================
 * JSON Generation
 * ======================================================================== */

static int generate_json_stats(char *buf, size_t buf_size) {
    pthread_mutex_lock(&g_resmgr->stats_mutex);
    update_aps_status();
    
    uint64_t cycles_per_sec = g_resmgr->cycles_per_sec;
    uint64_t elapsed_ns = cycles_to_ns(ClockCycles() - g_resmgr->start_cycles, cycles_per_sec);
    
    int offset = 0;
    offset += snprintf(buf + offset, buf_size - offset,
        "{"
        "\"version\":%d.%d,"
        "\"timestamp_ns\":%" PRIu64 ","
        "\"elapsed_ns\":%" PRIu64 ","
        "\"measurement_active\":%s,"
        "\"cycles_per_sec\":%" PRIu64 ","
        "\"cpu_count\":%d,",
        LATENCY_MAJOR_VERSION, LATENCY_MINOR_VERSION,
        get_timestamp_ns(), elapsed_ns,
        g_resmgr->measurement_active ? "true" : "false",
        cycles_per_sec, get_cpu_count());
    
    /* Per-type statistics */
    offset += snprintf(buf + offset, buf_size - offset, "\"latency\":{");
    for (int i = 0; i < LATENCY_TYPE_MAX; i++) {
        latency_stats_t *s = &g_resmgr->stats.stats[i];
        if (s->count == 0) continue;
        
        if (i > 0) offset += snprintf(buf + offset, buf_size - offset, ",");
        
        double mean_ns = s->count > 0 ? (double)s->sum_ns / s->count : 0;
        double variance = s->count > 0 ? (double)s->sum_sq_ns / s->count - mean_ns * mean_ns : 0;
        double stddev_ns = variance > 0 ? sqrt(variance) : 0;
        
        offset += snprintf(buf + offset, buf_size - offset,
            "\"%s\":{"
            "\"count\":%" PRIu64 ","
            "\"min_ns\":%" PRIu64 ","
            "\"max_ns\":%" PRIu64 ","
            "\"mean_ns\":%.3f,"
            "\"stddev_ns\":%.3f,"
            "\"p50_ns\":%" PRIu64 ","
            "\"p90_ns\":%" PRIu64 ","
            "\"p99_ns\":%" PRIu64 ","
            "\"p999_ns\":%" PRIu64 ","
            "\"p9999_ns\":%" PRIu64 "}",
            latency_type_names[i],
            s->count, s->min_ns, s->max_ns,
            mean_ns, stddev_ns,
            s->p50_ns, s->p90_ns, s->p99_ns, s->p999_ns, s->p9999_ns);
    }
    offset += snprintf(buf + offset, buf_size - offset, "},");
    
    /* APS Status */
    offset += snprintf(buf + offset, buf_size - offset, "\"aps\":{");
    offset += snprintf(buf + offset, buf_size - offset, "\"partition_count\":%d,", g_resmgr->aps_status.partition_count);
    offset += snprintf(buf + offset, buf_size - offset, "\"partitions\":[");
    for (int i = 0; i < g_resmgr->aps_status.partition_count; i++) {
        aps_partition_info_t *p = &g_resmgr->aps_status.partitions[i];
        if (i > 0) offset += snprintf(buf + offset, buf_size - offset, ",");
        offset += snprintf(buf + offset, buf_size - offset,
            "{\"name\":\"%s\",\"id\":%d,\"budget_percent\":%d,\"used_percent\":%.1f,\"bankruptcy_count\":%d,\"critical\":%d}",
            p->name, p->id, p->budget_percent,
            p->total_cycles > 0 ? (double)p->used_cycles * 100.0 / p->total_cycles : 0,
            p->bankruptcy_count, p->is_critical);
    }
    offset += snprintf(buf + offset, buf_size - offset, "]},");
    
    /* Message Passing Benchmark Results */
    offset += snprintf(buf + offset, buf_size - offset, "\"msgpass\":{");
    offset += snprintf(buf + offset, buf_size - offset, "\"result_count\":%d,", g_resmgr->msgpass_results.result_count);
    offset += snprintf(buf + offset, buf_size - offset, "\"results\":[");
    for (int i = 0; i < g_resmgr->msgpass_results.result_count; i++) {
        msgpass_result_t *r = &g_resmgr->msgpass_results.results[i];
        if (i > 0) offset += snprintf(buf + offset, buf_size - offset, ",");
        offset += snprintf(buf + offset, buf_size - offset,
            "{\"payload_size\":%zu,\"msg_send_recv_p50\":%" PRIu64 ",\"msg_send_recv_p99\":%" PRIu64 ",\"pulse_p50\":%" PRIu64 ",\"cross_partition\":%d}",
            r->payload_size, r->msg_send_recv.p50_ns, r->msg_send_recv.p99_ns, r->pulse_send.p50_ns, r->cross_partition);
    }
    offset += snprintf(buf + offset, buf_size - offset, "]}");
    
    offset += snprintf(buf + offset, buf_size - offset, "}");
    
    pthread_mutex_unlock(&g_resmgr->stats_mutex);
    return offset;
}

/* ========================================================================
 * APS Status Update
 * ======================================================================== */

static void update_aps_status(void) {
    sched_aps_query_parms_t query = { .num_partitions = LATENCY_MAX_APS_PARTITIONS };
    sched_aps_info_parms_t *info = (sched_aps_info_parms_t*)((char*)&query + sizeof(query));
    
    if (SchedCtl(SCHED_APS_QUERY_PARTITION, &query, sizeof(query) + LATENCY_MAX_APS_PARTITIONS * sizeof(sched_aps_info_parms_t)) == 0) {
        g_resmgr->aps_status.partition_count = query.num_partitions;
        g_resmgr->aps_status.timestamp_ns = get_timestamp_ns();
        
        for (int i = 0; i < query.num_partitions && i < LATENCY_MAX_APS_PARTITIONS; i++) {
            aps_partition_info_t *p = &g_resmgr->aps_status.partitions[i];
            strncpy(p->name, info[i].name, LATENCY_MAX_APS_NAME - 1);
            p->id = info[i].id;
            p->budget_percent = info[i].budget_percent;
            p->critical_budget_percent = info[i].critical_budget_percent;
            p->used_cycles = info[i].used_cycles;
            p->total_cycles = info[i].total_cycles;
            p->bankruptcy_count = info[i].bankruptcy_count;
            p->is_critical = (info[i].flags & SCHED_APS_PARTITION_CRITICAL) != 0;
        }
    }
}

/* ========================================================================
 * Measurement Threads (Stubs - Full implementation in agent files)
 * ======================================================================== */

static void* measurement_producer_thread(void *arg) {
    /* High-priority periodic thread that generates load */
    /* Full implementation in src/agents/latency_producer.c */
    (void)arg;
    
    struct timespec period;
    period.tv_sec = 0;
    period.tv_nsec = g_resmgr->config.sched_period_ns;
    
    /* Set priority */
    set_self_priority(g_resmgr->config.sched_priority, g_resmgr->config.sched_policy);
    if (g_resmgr->config.sched_cpu >= 0) bind_to_cpu(g_resmgr->config.sched_cpu);
    
    uint64_t cycles_per_sec = g_resmgr->cycles_per_sec;
    uint64_t sample_count = 0;
    
    while (!g_resmgr->should_stop) {
        uint64_t start = ClockCycles();
        
        /* Do some work (configurable burn) */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 1000; i++) sum += i;
        
        uint64_t end = ClockCycles();
        uint64_t latency_ns = cycles_to_ns(end - start, cycles_per_sec);
        
        /* Record sample */
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_SCHEDULING,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = 0
        };
        
        ringbuffer_push(g_resmgr->sample_buffer, &sample);
        
        /* Update stats */
        pthread_mutex_lock(&g_resmgr->stats_mutex);
        stats_update(&g_resmgr->stats.stats[LATENCY_TYPE_SCHEDULING], latency_ns);
        g_resmgr->stats.active_types |= (1 << LATENCY_TYPE_SCHEDULING);
        pthread_mutex_unlock(&g_resmgr->stats_mutex);
        
        sample_count++;
        if (g_resmgr->config.sample_count > 0 && sample_count >= g_resmgr->config.sample_count) {
            break;
        }
        
        /* Sleep until next period */
        clock_nanosleep(CLOCK_MONOTONIC, 0, &period, NULL);
    }
    
    return NULL;
}

static void* measurement_consumer_thread(void *arg) {
    /* Consumes samples from ring buffer, computes additional stats */
    /* Full implementation in src/agents/latency_consumer.c */
    (void)arg;
    
    latency_sample_t samples[1024];
    
    while (!g_resmgr->should_stop) {
        uint32_t count = ringbuffer_pop_all(g_resmgr->sample_buffer, samples, 1024);
        
        for (uint32_t i = 0; i < count; i++) {
            pthread_mutex_lock(&g_resmgr->stats_mutex);
            stats_update(&g_resmgr->stats.stats[samples[i].type], samples[i].value_ns);
            g_resmgr->stats.active_types |= (1 << samples[i].type);
            pthread_mutex_unlock(&g_resmgr->stats_mutex);
        }
        
        /* Periodically compute percentiles */
        if (count > 0) {
            pthread_mutex_lock(&g_resmgr->stats_mutex);
            for (int t = 0; t < LATENCY_TYPE_MAX; t++) {
                if (g_resmgr->stats.stats[t].count > 0) {
                    stats_compute_percentiles(&g_resmgr->stats.stats[t]);
                }
            }
            pthread_mutex_unlock(&g_resmgr->stats_mutex);
        }
        
        usleep(10000);  /* 10ms */
    }
    
    return NULL;
}

static void* aps_stresser_thread(void *arg) {
    /* Creates APS partition load */
    /* Full implementation in src/agents/aps_stresser.c */
    (void)arg;
    
    /* Join best-effort partition */
    aps_join_partition(g_resmgr->config.aps_partition_besteffort);
    
    while (!g_resmgr->should_stop) {
        /* Burn CPU in best-effort partition */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 100000; i++) sum += i;
        usleep(1000);
    }
    
    return NULL;
}

static void* msgpass_bench_thread(void *arg) {
    /* Message passing benchmark */
    /* Full implementation in src/agents/msgpass_bench.c */
    (void)arg;
    
    /* Simple ping-pong benchmark */
    int chid = create_channel(0);
    if (chid == -1) return NULL;
    
    int coid = connect_channel(chid, 0);
    if (coid == -1) return NULL;
    
    char msg[64];
    char reply[64];
    
    while (!g_resmgr->should_stop) {
        for (int i = 0; i < g_resmgr->config.msgpass_payload_count; i++) {
            size_t size = g_resmgr->config.msgpass_payload_sizes[i];
            if (size > sizeof(msg)) size = sizeof(msg);
            
            uint64_t start = ClockCycles();
            MsgSend(coid, msg, size, reply, sizeof(reply));
            uint64_t end = ClockCycles();
            
            uint64_t latency_ns = cycles_to_ns(end - start, g_resmgr->cycles_per_sec);
            
            pthread_mutex_lock(&g_resmgr->stats_mutex);
            stats_update(&g_resmgr->stats.stats[LATENCY_TYPE_MSGPASS], latency_ns);
            g_resmgr->stats.active_types |= (1 << LATENCY_TYPE_MSGPASS);
            pthread_mutex_unlock(&g_resmgr->stats_mutex);
        }
        usleep(100000);  /* 100ms */
    }
    
    return NULL;
}