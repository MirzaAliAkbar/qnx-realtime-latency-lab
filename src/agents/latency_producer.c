/*
 * latency_producer.c - High-Priority Periodic Load Generator
 * 
 * Generates controlled CPU load at real-time priority to measure
 * scheduling latency. Supports priority inversion injection.
 * 
 * QNX Primitives:
 * - pthread_create() with explicit scheduling (SCHED_FIFO, priority 63)
 * - ClockCycles() for high-resolution timing
 * - TimerCreate()/TimerSettime() for periodic activation
 * - ThreadCtl(_NTO_TCTL_RUNMASK) for CPU affinity
 * - mutex with PTHREAD_PRIO_INHERIT for priority inversion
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
 * Producer State
 * ======================================================================== */

typedef struct {
    /* Configuration */
    latency_config_t *config;
    ringbuffer_t *sample_buffer;
    latency_all_stats_t *stats;
    pthread_mutex_t *stats_mutex;
    volatile int *should_stop;
    
    /* Timing */
    uint64_t cycles_per_sec;
    uint64_t period_cycles;
    uint64_t warmup_cycles;
    
    /* Priority inversion */
    pthread_mutex_t pi_mutex;
    volatile int pi_active;
    
    /* Statistics */
    uint64_t samples_produced;
    uint64_t samples_dropped;
} producer_state_t;

static producer_state_t *g_producer = NULL;

/* ========================================================================
 * Priority Inversion Injection
 * ======================================================================== */

static void* pi_holder_thread(void *arg) {
    producer_state_t *ps = (producer_state_t*)arg;
    
    /* Low priority thread holds mutex */
    set_self_priority(ps->config->pi_mutex_prio_low, SCHED_FIFO);
    
    while (!(*ps->should_stop)) {
        if (ps->pi_active) {
            pthread_mutex_lock(&ps->pi_mutex);
            /* Hold for a while */
            struct timespec hold = { .tv_sec = 0, .tv_nsec = 10000000 }; /* 10ms */
            nanosleep(&hold, NULL);
            pthread_mutex_unlock(&ps->pi_mutex);
            ps->pi_active = 0;
        }
        usleep(1000); /* 1ms */
    }
    return NULL;
}

static void* pi_waiter_thread(void *arg) {
    producer_state_t *ps = (producer_state_t*)arg;
    
    /* High priority thread waits on mutex */
    set_self_priority(ps->config->pi_mutex_prio_high, SCHED_FIFO);
    
    while (!(*ps->should_stop)) {
        if (ps->pi_active) {
            uint64_t start = ClockCycles();
            pthread_mutex_lock(&ps->pi_mutex);
            uint64_t end = ClockCycles();
            uint64_t blocking_ns = cycles_to_ns(end - start, ps->cycles_per_sec);
            
            /* Record priority inheritance blocking time */
            latency_sample_t sample = {
                .timestamp_ns = get_timestamp_ns(),
                .type = LATENCY_TYPE_PRIO_INHERIT,
                .cpu = get_current_cpu(),
                .value_ns = blocking_ns,
                .metadata = 0
            };
            ringbuffer_push(ps->sample_buffer, &sample);
            
            pthread_mutex_lock(ps->stats_mutex);
            stats_update(&ps->stats->stats[LATENCY_TYPE_PRIO_INHERIT], blocking_ns);
            ps->stats->active_types |= (1 << LATENCY_TYPE_PRIO_INHERIT);
            pthread_mutex_unlock(ps->stats_mutex);
            
            pthread_mutex_unlock(&ps->pi_mutex);
        }
        usleep(1000);
    }
    return NULL;
}

static void* pi_medium_thread(void *arg) {
    /* Medium priority thread that preempts low-priority holder */
    producer_state_t *ps = (producer_state_t*)arg;
    set_self_priority(ps->config->pi_mutex_prio_medium, SCHED_FIFO);
    
    while (!(*ps->should_stop)) {
        if (ps->pi_active) {
            /* Burn CPU to preempt low-priority holder */
            volatile uint64_t sum = 0;
            for (int i = 0; i < 100000; i++) sum += i;
        }
        usleep(100);
    }
    return NULL;
}

/* ========================================================================
 * Main Producer Thread
 * ======================================================================== */

static void* producer_main_thread(void *arg) {
    producer_state_t *ps = (producer_state_t*)arg;
    
    /* Set real-time priority */
    set_self_priority(ps->config->sched_priority, ps->config->sched_policy);
    if (ps->config->sched_cpu >= 0) bind_to_cpu(ps->config->sched_cpu);
    
    printf("[Producer] Started at priority %d, policy %s, CPU %d, period %" PRIu64 "ns\n",
           ps->config->sched_priority,
           ps->config->sched_policy == SCHED_FIFO ? "FIFO" : "RR",
           ps->config->sched_cpu,
           ps->config->sched_period_ns);
    
    /* Initialize priority inversion mutex */
    mutex_init_pi(&ps->pi_mutex);
    ps->pi_active = 0;
    
    /* Start PI helper threads if enabled */
    pthread_t pi_holder, pi_waiter, pi_medium;
    if (ps->config->sched_inject_pi) {
        pthread_create(&pi_holder, NULL, pi_holder_thread, ps);
        pthread_create(&pi_waiter, NULL, pi_waiter_thread, ps);
        pthread_create(&pi_medium, NULL, pi_medium_thread, ps);
    }
    
    /* Periodic timer setup */
    struct timespec period_ts;
    period_ts.tv_sec = 0;
    period_ts.tv_nsec = ps->config->sched_period_ns;
    
    uint64_t next_deadline = ClockCycles() + ns_to_cycles(ps->config->sched_period_ns, ps->cycles_per_sec);
    
    while (!(*ps->should_stop)) {
        uint64_t ready_time = ClockCycles();
        
        /* Measure scheduling latency: ready_time - expected_deadline */
        uint64_t expected = next_deadline;
        int64_t lateness_cycles = (int64_t)ready_time - (int64_t)expected;
        uint64_t lateness_ns = cycles_to_ns(lateness_cycles > 0 ? lateness_cycles : 0, ps->cycles_per_sec);
        
        /* Record scheduling latency sample */
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_SCHEDULING,
            .cpu = get_current_cpu(),
            .value_ns = lateness_ns,
            .metadata = (uint32_t)(lateness_cycles > 0 ? lateness_cycles : 0)
        };
        
        if (ringbuffer_push(ps->sample_buffer, &sample) != 0) {
            ps->samples_dropped++;
        } else {
            ps->samples_produced++;
            
            pthread_mutex_lock(ps->stats_mutex);
            stats_update(&ps->stats->stats[LATENCY_TYPE_SCHEDULING], lateness_ns);
            ps->stats->active_types |= (1 << LATENCY_TYPE_SCHEDULING);
            pthread_mutex_unlock(ps->stats_mutex);
        }
        
        /* Do configurable work */
        if (ps->config->sched_inject_pi && (ps->samples_produced % 1000 == 0)) {
            /* Trigger priority inversion scenario */
            ps->pi_active = 1;
        }
        
        /* Burn CPU cycles (simulate work) */
        volatile uint64_t work_sum = 0;
        int work_iterations = 1000; /* Configurable */
        for (int i = 0; i < work_iterations; i++) {
            work_sum += i * i;
        }
        
        /* Update next deadline */
        next_deadline += ps->period_cycles;
        
        /* Sleep until next period (using high-res timer) */
        clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &period_ts, NULL);
        
        /* Handle sample count limit */
        if (ps->config->sample_count > 0 && ps->samples_produced >= ps->config->sample_count) {
            break;
        }
    }
    
    /* Cleanup PI threads */
    if (ps->config->sched_inject_pi) {
        pthread_join(pi_holder, NULL);
        pthread_join(pi_waiter, NULL);
        pthread_join(pi_medium, NULL);
    }
    
    pthread_mutex_destroy(&ps->pi_mutex);
    
    printf("[Producer] Finished: produced=%" PRIu64 ", dropped=%" PRIu64 "\n",
           ps->samples_produced, ps->samples_dropped);
    return NULL;
}

/* ========================================================================
 * Public API
 * ======================================================================== */

int latency_producer_start(latency_config_t *config,
                           ringbuffer_t *sample_buffer,
                           latency_all_stats_t *stats,
                           pthread_mutex_t *stats_mutex,
                           volatile int *should_stop,
                           pthread_t *out_thread) {
    
    g_producer = calloc(1, sizeof(producer_state_t));
    if (!g_producer) return -1;
    
    g_producer->config = config;
    g_producer->sample_buffer = sample_buffer;
    g_producer->stats = stats;
    g_producer->stats_mutex = stats_mutex;
    g_producer->should_stop = should_stop;
    g_producer->cycles_per_sec = get_clock_cycles_per_sec();
    g_producer->period_cycles = ns_to_cycles(config->sched_period_ns, g_producer->cycles_per_sec);
    g_producer->warmup_cycles = ns_to_cycles(config->warmup_samples * config->sched_period_ns, g_producer->cycles_per_sec);
    
    return pthread_create(out_thread, NULL, producer_main_thread, g_producer);
}

void latency_producer_stop(void) {
    if (g_producer) {
        free(g_producer);
        g_producer = NULL;
    }
}