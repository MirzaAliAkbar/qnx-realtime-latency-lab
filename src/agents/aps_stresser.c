/*
 * aps_stresser.c - Adaptive Partitioning Scheduler Stress Test
 * 
 * Creates APS partition hierarchy and demonstrates:
 * - Budget enforcement (critical vs best-effort partitions)
 * - Bankruptcy handling
 * - Partition isolation under load
 * - Partition context switch overhead measurement
 * 
 * QNX Primitives:
 * - SchedCtl(SCHED_APS_CREATE_PARTITION, ...)
 * - SchedCtl(SCHED_APS_JOIN_PARTITION, ...)
 * - SchedCtl(SCHED_APS_SET_PARTITION, ...)
 * - SchedCtl(SCHED_APS_QUERY_PARTITION, ...)
 * - ThreadCtl(_NTO_TCTL_RUNMASK) for CPU affinity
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

#include "latency_types.h"
#include "qnx_helpers.h"
#include "ringbuffer.h"

/* ========================================================================
 * APS Stresser State
 * ======================================================================== */

typedef struct {
    latency_config_t *config;
    ringbuffer_t *sample_buffer;
    latency_all_stats_t *stats;
    pthread_mutex_t *stats_mutex;
    volatile int *should_stop;
    
    uint64_t cycles_per_sec;
    
    /* Partition IDs */
    int critical_partition_id;
    int besteffort_partition_id;
    
    /* Thread handles */
    pthread_t critical_threads[4];
    pthread_t besteffort_threads[8];
    int critical_thread_count;
    int besteffort_thread_count;
    
    /* Statistics */
    uint64_t partition_switches;
    uint64_t bankruptcy_events;
} aps_stresser_state_t;

static aps_stresser_state_t *g_aps = NULL;

/* ========================================================================
 * CPU Burner Threads
 * ======================================================================== */

static void* critical_worker_thread(void *arg) {
    aps_stresser_state_t *as = (aps_stresser_state_t*)arg;
    
    /* Join critical partition */
    aps_join_partition(as->config->aps_partition_critical);
    set_self_priority(50, SCHED_FIFO);
    
    printf("[APS] Critical worker started (partition: %s)\n", as->config->aps_partition_critical);
    
    while (!(*as->should_stop)) {
        /* Do real-time work */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 50000; i++) sum += i;
        
        /* Measure partition switch latency occasionally */
        if ((++as->partition_switches) % 1000 == 0) {
            uint64_t start = ClockCycles();
            /* Yield to force partition switch */
            SchedYield();
            uint64_t end = ClockCycles();
            
            uint64_t switch_ns = cycles_to_ns(end - start, as->cycles_per_sec);
            
            latency_sample_t sample = {
                .timestamp_ns = get_timestamp_ns(),
                .type = LATENCY_TYPE_APS_SWITCH,
                .cpu = get_current_cpu(),
                .value_ns = switch_ns,
                .metadata = as->critical_partition_id
            };
            
            ringbuffer_push(as->sample_buffer, &sample);
            
            pthread_mutex_lock(as->stats_mutex);
            stats_update(&as->stats->stats[LATENCY_TYPE_APS_SWITCH], switch_ns);
            as->stats->active_types |= (1 << LATENCY_TYPE_APS_SWITCH);
            pthread_mutex_unlock(as->stats_mutex);
        }
        
        usleep(100); /* 100μs period */
    }
    
    return NULL;
}

static void* besteffort_worker_thread(void *arg) {
    aps_stresser_state_t *as = (aps_stresser_state_t*)arg;
    int thread_idx = (int)(intptr_t)arg;
    
    /* Join best-effort partition */
    aps_join_partition(as->config->aps_partition_besteffort);
    set_self_priority(10, SCHED_RR);
    
    printf("[APS] Best-effort worker %d started (partition: %s)\n", 
           thread_idx, as->config->aps_partition_besteffort);
    
    while (!(*as->should_stop)) {
        /* Burn CPU aggressively to trigger bankruptcy */
        volatile uint64_t sum = 0;
        for (int i = 0; i < 200000; i++) sum += i;
        
        /* Brief sleep to allow scheduling */
        usleep(50);
    }
    
    return NULL;
}

static void* bankruptcy_monitor_thread(void *arg) {
    aps_stresser_state_t *as = (aps_stresser_state_t*)arg;
    
    sched_aps_query_parms_t query = { .num_partitions = LATENCY_MAX_APS_PARTITIONS };
    sched_aps_info_parms_t *info = (sched_aps_info_parms_t*)((char*)&query + sizeof(query));
    
    uint32_t last_bankruptcy[LATENCY_MAX_APS_PARTITIONS] = {0};
    
    while (!(*as->should_stop)) {
        if (SchedCtl(SCHED_APS_QUERY_PARTITION, &query, 
                     sizeof(query) + LATENCY_MAX_APS_PARTITIONS * sizeof(sched_aps_info_parms_t)) == 0) {
            
            for (int i = 0; i < query.num_partitions; i++) {
                if (info[i].bankruptcy_count > last_bankruptcy[i]) {
                    uint32_t new_events = info[i].bankruptcy_count - last_bankruptcy[i];
                    as->bankruptcy_events += new_events;
                    last_bankruptcy[i] = info[i].bankruptcy_count;
                    
                    printf("[APS] BANKRUPTCY: Partition '%s' (id=%d) count=%d\n",
                           info[i].name, info[i].id, info[i].bankruptcy_count);
                    
                    /* Record bankruptcy event */
                    latency_sample_t sample = {
                        .timestamp_ns = get_timestamp_ns(),
                        .type = LATENCY_TYPE_APS_SWITCH,
                        .cpu = get_current_cpu(),
                        .value_ns = 0, /* Special: bankruptcy event */
                        .metadata = (info[i].id << 16) | new_events
                    };
                    ringbuffer_push(as->sample_buffer, &sample);
                }
            }
        }
        
        usleep(10000); /* 10ms */
    }
    
    return NULL;
}

/* ========================================================================
 * APS Partition Setup
 * ======================================================================== */

static int setup_aps_partitions(aps_stresser_state_t *as) {
    /* Create critical partition */
    if (aps_create_partition(as->config->aps_partition_critical,
                             as->config->aps_budget_critical,
                             as->config->aps_budget_critical) == -1) {
        /* Partition might already exist */
        fprintf(stderr, "[APS] Critical partition create failed (may exist): %s\n", strerror(errno));
    }
    
    /* Create best-effort partition */
    if (aps_create_partition(as->config->aps_partition_besteffort,
                             as->config->aps_budget_besteffort,
                             0) == -1) {
        fprintf(stderr, "[APS] Best-effort partition create failed (may exist): %s\n", strerror(errno));
    }
    
    /* Get partition IDs */
    sched_aps_query_parms_t query = { .num_partitions = LATENCY_MAX_APS_PARTITIONS };
    sched_aps_info_parms_t *info = (sched_aps_info_parms_t*)((char*)&query + sizeof(query));
    
    if (SchedCtl(SCHED_APS_QUERY_PARTITION, &query, 
                 sizeof(query) + LATENCY_MAX_APS_PARTITIONS * sizeof(sched_aps_info_parms_t)) == 0) {
        
        for (int i = 0; i < query.num_partitions; i++) {
            if (strcmp(info[i].name, as->config->aps_partition_critical) == 0) {
                as->critical_partition_id = info[i].id;
            }
            if (strcmp(info[i].name, as->config->aps_partition_besteffort) == 0) {
                as->besteffort_partition_id = info[i].id;
            }
        }
    }
    
    printf("[APS] Partitions: Critical=%s (id=%d, budget=%d%%), BestEffort=%s (id=%d, budget=%d%%)\n",
           as->config->aps_partition_critical, as->critical_partition_id, as->config->aps_budget_critical,
           as->config->aps_partition_besteffort, as->besteffort_partition_id, as->config->aps_budget_besteffort);
    
    return 0;
}

/* ========================================================================
 * Main APS Stresser Thread
 * ======================================================================== */

static void* aps_stresser_main_thread(void *arg) {
    aps_stresser_state_t *as = (aps_stresser_state_t*)arg;
    
    printf("[APS] Stresser starting...\n");
    
    /* Setup partitions */
    setup_aps_partitions(as);
    
    /* Create critical worker threads */
    as->critical_thread_count = 2;
    for (int i = 0; i < as->critical_thread_count; i++) {
        pthread_create(&as->critical_threads[i], NULL, critical_worker_thread, as);
    }
    
    /* Create best-effort burner threads (more threads to exceed budget) */
    as->besteffort_thread_count = 6;
    for (int i = 0; i < as->besteffort_thread_count; i++) {
        pthread_create(&as->besteffort_threads[i], NULL, besteffort_worker_thread, (void*)(intptr_t)i);
    }
    
    /* Create bankruptcy monitor */
    pthread_t monitor_thread;
    pthread_create(&monitor_thread, NULL, bankruptcy_monitor_thread, as);
    
    /* Wait for stop signal */
    while (!(*as->should_stop)) {
        sleep(1);
    }
    
    /* Join all threads */
    for (int i = 0; i < as->critical_thread_count; i++) {
        pthread_join(as->critical_threads[i], NULL);
    }
    for (int i = 0; i < as->besteffort_thread_count; i++) {
        pthread_join(as->besteffort_threads[i], NULL);
    }
    pthread_join(monitor_thread, NULL);
    
    printf("[APS] Stresser stopped: switches=%" PRIu64 ", bankruptcies=%" PRIu64 "\n",
           as->partition_switches, as->bankruptcy_events);
    
    return NULL;
}

/* ========================================================================
 * Public API
 * ======================================================================== */

int aps_stresser_start(latency_config_t *config,
                       ringbuffer_t *sample_buffer,
                       latency_all_stats_t *stats,
                       pthread_mutex_t *stats_mutex,
                       volatile int *should_stop,
                       pthread_t *out_thread) {
    
    g_aps = calloc(1, sizeof(aps_stresser_state_t));
    if (!g_aps) return -1;
    
    g_aps->config = config;
    g_aps->sample_buffer = sample_buffer;
    g_aps->stats = stats;
    g_aps->stats_mutex = stats_mutex;
    g_aps->should_stop = should_stop;
    g_aps->cycles_per_sec = get_clock_cycles_per_sec();
    
    return pthread_create(out_thread, NULL, aps_stresser_main_thread, g_aps);
}

void aps_stresser_stop(void) {
    if (g_aps) {
        free(g_aps);
        g_aps = NULL;
    }
}