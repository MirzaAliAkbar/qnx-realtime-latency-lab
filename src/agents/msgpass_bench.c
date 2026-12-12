/*
 * msgpass_bench.c - Message Passing Microbenchmark
 * 
 * Comprehensive QNX message passing benchmarks:
 * - Ping-pong latency (MsgSend/MsgReply) with varying payload sizes
 * - Pulse vs Message overhead comparison
 * - Priority inheritance in IPC (server at low priority, client at high)
 * - Cross-partition messaging (APS)
 * - Proxy attach / network messaging (Qnet) if available
 * 
 * QNX Primitives:
 * - ChannelCreate(), ConnectAttach()
 * - MsgSend(), MsgReceive(), MsgReply()
 * - MsgSendPulse(), MsgDeliverEvent()
 * - _NTO_SIGEV_PULSE for pulse delivery
 * - SchedCtl(SCHED_APS_*) for cross-partition tests
 */

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <pthread.h>
#include <sched.h>
#include <time.h>
#include <errno.h>
#include <sys/neutrino.h>
#include <inttypes.h>
#include <math.h>

#include "latency_types.h"
#include "qnx_helpers.h"
#include "ringbuffer.h"

/* ========================================================================
 * Benchmark State
 * ======================================================================== */

typedef struct {
    latency_config_t *config;
    ringbuffer_t *sample_buffer;
    latency_all_stats_t *stats;
    pthread_mutex_t *stats_mutex;
    volatile int *should_stop;
    
    uint64_t cycles_per_sec;
    
    /* Server channels */
    int chid_normal;
    int chid_low_prio;
    int chid_cross_partition;
    
    /* Connections */
    int coid_normal;
    int coid_low_prio;
    int coid_cross_partition;
    
    /* Thread handles */
    pthread_t server_normal;
    pthread_t server_low_prio;
    pthread_t server_cross_partition;
    pthread_t benchmark_thread;
    pthread_t pulse_thread;
    pthread_t pi_thread;
    
    /* Results storage */
    msgpass_benchmark_t *results;
    
    /* Statistics */
    uint64_t total_iterations;
} msgpass_bench_state_t;

static msgpass_bench_state_t *g_bench = NULL;

/* ========================================================================
 * Server Threads
 * ======================================================================== */

static void* server_normal_thread(void *arg) {
    msgpass_bench_state_t *bs = (msgpass_bench_state_t*)arg;
    
    set_self_priority(20, SCHED_FIFO);
    
    struct _msg_info info;
    char msg[LATENCY_MAX_PAYLOAD_SIZE];
    char reply[LATENCY_MAX_PAYLOAD_SIZE];
    
    while (!(*bs->should_stop)) {
        int rcvid = MsgReceive(bs->chid_normal, msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno != EINTR) continue;
        }
        MsgReply(rcvid, info.srcmsglen, reply, info.srcmsglen);
    }
    return NULL;
}

static void* server_low_prio_thread(void *arg) {
    msgpass_bench_state_t *bs = (msgpass_bench_state_t*)arg;
    
    /* Server at LOW priority - client will be HIGH priority */
    set_self_priority(10, SCHED_FIFO);
    
    struct _msg_info info;
    char msg[LATENCY_MAX_PAYLOAD_SIZE];
    char reply[LATENCY_MAX_PAYLOAD_SIZE];
    
    while (!(*bs->should_stop)) {
        int rcvid = MsgReceive(bs->chid_low_prio, msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno != EINTR) continue;
        }
        /* Simulate some work */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 1000; i++) sum += i;
        MsgReply(rcvid, info.srcmsglen, reply, info.srcmsglen);
    }
    return NULL;
}

static void* server_cross_partition_thread(void *arg) {
    msgpass_bench_state_t *bs = (msgpass_bench_state_t*)arg;
    
    /* Join best-effort partition */
    aps_join_partition(bs->config->aps_partition_besteffort);
    set_self_priority(10, SCHED_FIFO);
    
    struct _msg_info info;
    char msg[LATENCY_MAX_PAYLOAD_SIZE];
    char reply[LATENCY_MAX_PAYLOAD_SIZE];
    
    while (!(*bs->should_stop)) {
        int rcvid = MsgReceive(bs->chid_cross_partition, msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno != EINTR) continue;
        }
        MsgReply(rcvid, info.srcmsglen, reply, info.srcmsglen);
    }
    return NULL;
}

/* ========================================================================
 * Benchmark: Ping-Pong Latency
 * ======================================================================== */

static void run_pingpong_benchmark(msgpass_bench_state_t *bs, int coid, size_t payload_size, 
                                   int cross_partition, latency_stats_t *out_stats) {
    char *msg = malloc(payload_size);
    char *reply = malloc(payload_size);
    if (!msg || !reply) {
        free(msg); free(reply);
        return;
    }
    memset(msg, 0x55, payload_size);
    
    const int iterations = 10000;
    
    for (int i = 0; i < iterations && !(*bs->should_stop); i++) {
        uint64_t start = ClockCycles();
        int rc = MsgSend(coid, msg, payload_size, reply, payload_size);
        uint64_t end = ClockCycles();
        
        if (rc == -1) continue;
        
        uint64_t latency_ns = cycles_to_ns(end - start, bs->cycles_per_sec);
        stats_update(out_stats, latency_ns);
        
        /* Record sample */
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_MSGPASS,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = (uint32_t)payload_size | (cross_partition << 31)
        };
        ringbuffer_push(bs->sample_buffer, &sample);
        
        bs->total_iterations++;
    }
    
    free(msg);
    free(reply);
}

/* ========================================================================
 * Benchmark: Pulse vs Message
 * ======================================================================== */

static void run_pulse_benchmark(msgpass_bench_state_t *bs, int coid, latency_stats_t *out_stats) {
    const int iterations = 10000;
    
    for (int i = 0; i < iterations && !(*bs->should_stop); i++) {
        uint64_t start = ClockCycles();
        int rc = MsgSendPulse(coid, 63, 0, 0);
        uint64_t end = ClockCycles();
        
        if (rc == -1) continue;
        
        uint64_t latency_ns = cycles_to_ns(end - start, bs->cycles_per_sec);
        stats_update(out_stats, latency_ns);
        
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_MSGPASS,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = 0xFFFFFFFF /* Pulse marker */
        };
        ringbuffer_push(bs->sample_buffer, &sample);
        
        bs->total_iterations++;
    }
}

/* ========================================================================
 * Benchmark: Priority Inheritance in IPC
 * ======================================================================== */

static void run_pi_benchmark(msgpass_bench_state_t *bs) {
    /* Client at HIGH priority, server at LOW priority */
    set_self_priority(63, SCHED_FIFO);
    
    char msg[64], reply[64];
    const int iterations = 1000;
    
    for (int i = 0; i < iterations && !(*bs->should_stop); i++) {
        uint64_t start = ClockCycles();
        int rc = MsgSend(bs->coid_low_prio, msg, sizeof(msg), reply, sizeof(reply));
        uint64_t end = ClockCycles();
        
        if (rc == -1) continue;
        
        uint64_t latency_ns = cycles_to_ns(end - start, bs->cycles_per_sec);
        
        /* This measures the blocking time due to priority inheritance */
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_PRIO_INHERIT,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = 0x80000000 /* IPC PI marker */
        };
        ringbuffer_push(bs->sample_buffer, &sample);
        
        pthread_mutex_lock(bs->stats_mutex);
        stats_update(&bs->stats->stats[LATENCY_TYPE_PRIO_INHERIT], latency_ns);
        bs->stats->active_types |= (1 << LATENCY_TYPE_PRIO_INHERIT);
        pthread_mutex_unlock(bs->stats_mutex);
        
        bs->total_iterations++;
        usleep(1000); /* 1ms between PI tests */
    }
}

/* ========================================================================
 * Benchmark: Cross-Partition Messaging
 * ======================================================================== */

static void run_cross_partition_benchmark(msgpass_bench_state_t *bs) {
    /* Client in critical partition, server in best-effort */
    aps_join_partition(bs->config->aps_partition_critical);
    set_self_priority(50, SCHED_FIFO);
    
    char msg[1024], reply[1024];
    const int iterations = 5000;
    
    for (int i = 0; i < iterations && !(*bs->should_stop); i++) {
        uint64_t start = ClockCycles();
        int rc = MsgSend(bs->coid_cross_partition, msg, sizeof(msg), reply, sizeof(reply));
        uint64_t end = ClockCycles();
        
        if (rc == -1) continue;
        
        uint64_t latency_ns = cycles_to_ns(end - start, bs->cycles_per_sec);
        
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_MSGPASS,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = 0x40000000 /* Cross-partition marker */
        };
        ringbuffer_push(bs->sample_buffer, &sample);
        
        bs->total_iterations++;
    }
}

/* ========================================================================
 * Main Benchmark Thread
 * ======================================================================== */

static void* benchmark_main_thread(void *arg) {
    msgpass_bench_state_t *bs = (msgpass_bench_state_t*)arg;
    
    printf("[MsgPass] Benchmark starting...\n");
    
    /* Initialize results */
    bs->results->result_count = 0;
    bs->results->timestamp_ns = get_timestamp_ns();
    
    /* Run benchmarks for each payload size */
    for (int i = 0; i < bs->config->msgpass_payload_count; i++) {
        size_t size = bs->config->msgpass_payload_sizes[i];
        if (size > LATENCY_MAX_PAYLOAD_SIZE) size = LATENCY_MAX_PAYLOAD_SIZE;
        
        msgpass_result_t *result = &bs->results->results[bs->results->result_count];
        result->payload_size = size;
        result->cross_partition = 0;
        
        stats_reset(&result->msg_send_recv);
        stats_reset(&result->pulse_send);
        
        printf("[MsgPass] Testing payload size %zu bytes...\n", size);
        
        /* Normal priority ping-pong */
        run_pingpong_benchmark(bs, bs->coid_normal, size, 0, &result->msg_send_recv);
        stats_compute_percentiles(&result->msg_send_recv);
        
        /* Pulse benchmark */
        if (bs->config->msgpass_use_pulses) {
            run_pulse_benchmark(bs, bs->coid_normal, &result->pulse_send);
            stats_compute_percentiles(&result->pulse_send);
        }
        
        bs->results->result_count++;
        
        if (*bs->should_stop) break;
    }
    
    /* Priority inheritance test */
    if (bs->config->msgpass_server_prio < bs->config->msgpass_client_prio) {
        printf("[MsgPass] Running priority inheritance test...\n");
        run_pi_benchmark(bs);
    }
    
    /* Cross-partition test */
    if (bs->config->msgpass_cross_partition) {
        printf("[MsgPass] Running cross-partition test...\n");
        run_cross_partition_benchmark(bs);
    }
    
    printf("[MsgPass] Benchmark complete: %" PRIu64 " iterations\n", bs->total_iterations);
    return NULL;
}

/* ========================================================================
 * Public API
 * ======================================================================== */

int msgpass_bench_start(latency_config_t *config,
                        ringbuffer_t *sample_buffer,
                        latency_all_stats_t *stats,
                        pthread_mutex_t *stats_mutex,
                        volatile int *should_stop,
                        msgpass_benchmark_t *results,
                        pthread_t *out_thread) {
    
    g_bench = calloc(1, sizeof(msgpass_bench_state_t));
    if (!g_bench) return -1;
    
    g_bench->config = config;
    g_bench->sample_buffer = sample_buffer;
    g_bench->stats = stats;
    g_bench->stats_mutex = stats_mutex;
    g_bench->should_stop = should_stop;
    g_bench->cycles_per_sec = get_clock_cycles_per_sec();
    g_bench->results = results;
    
    /* Create server channels */
    g_bench->chid_normal = create_channel(0);
    g_bench->chid_low_prio = create_channel(0);
    g_bench->chid_cross_partition = create_channel(0);
    
    if (g_bench->chid_normal == -1 || g_bench->chid_low_prio == -1 || g_bench->chid_cross_partition == -1) {
        fprintf(stderr, "[MsgPass] Failed to create channels\n");
        free(g_bench);
        return -1;
    }
    
    g_bench->coid_normal = connect_channel(g_bench->chid_normal, 0);
    g_bench->coid_low_prio = connect_channel(g_bench->chid_low_prio, 0);
    g_bench->coid_cross_partition = connect_channel(g_bench->chid_cross_partition, 0);
    
    /* Start server threads */
    pthread_create(&g_bench->server_normal, NULL, server_normal_thread, g_bench);
    pthread_create(&g_bench->server_low_prio, NULL, server_low_prio_thread, g_bench);
    pthread_create(&g_bench->server_cross_partition, NULL, server_cross_partition_thread, g_bench);
    
    /* Start benchmark thread */
    return pthread_create(out_thread, NULL, benchmark_main_thread, g_bench);
}

void msgpass_bench_stop(void) {
    if (g_bench) {
        if (g_bench->coid_normal != -1) ConnectDetach(g_bench->coid_normal);
        if (g_bench->coid_low_prio != -1) ConnectDetach(g_bench->coid_low_prio);
        if (g_bench->coid_cross_partition != -1) ConnectDetach(g_bench->coid_cross_partition);
        if (g_bench->chid_normal != -1) ChannelDestroy(g_bench->chid_normal);
        if (g_bench->chid_low_prio != -1) ChannelDestroy(g_bench->chid_low_prio);
        if (g_bench->chid_cross_partition != -1) ChannelDestroy(g_bench->chid_cross_partition);
        free(g_bench);
        g_bench = NULL;
    }
}