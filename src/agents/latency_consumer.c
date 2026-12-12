/*
 * latency_consumer.c - Latency Measurement Consumer
 * 
 * Measures multiple types of latency on QNX:
 * 1. Scheduling latency (thread ready -> running)
 * 2. Interrupt latency (IRQ -> handler entry)
 * 3. Message passing jitter (MsgSend/MsgReceive round-trip)
 * 4. Priority inheritance blocking time
 * 5. Cross-core migration latency
 * 
 * QNX Primitives:
 * - ClockCycles() for sub-microsecond timing
 * - InterruptAttach()/InterruptWait() for IRQ latency
 * - MsgSend()/MsgReceive()/MsgReply() for IPC latency
 * - pthread_mutex_t with PTHREAD_PRIO_INHERIT
 * - ThreadCtl(_NTO_TCTL_RUNMASK) for CPU affinity
 * - ChannelCreate()/ConnectAttach() for message passing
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
#include <sys/syspage.h>
#include <inttypes.h>
#include <math.h>

#include "latency_types.h"
#include "qnx_helpers.h"
#include "ringbuffer.h"

/* ========================================================================
 * Consumer State
 * ======================================================================== */

typedef struct {
    latency_config_t *config;
    ringbuffer_t *sample_buffer;
    latency_all_stats_t *stats;
    pthread_mutex_t *stats_mutex;
    volatile int *should_stop;
    
    uint64_t cycles_per_sec;
    
    /* Interrupt measurement */
    int irq_id;
    volatile uint64_t irq_timestamp;
    
    /* Message passing */
    int msgpass_chid;
    int msgpass_coid;
    pthread_t msgpass_server_thread;
    
    /* Cross-core */
    pthread_t cross_core_thread;
    
    /* Statistics */
    uint64_t samples_consumed;
} consumer_state_t;

static consumer_state_t *g_consumer = NULL;

/* ========================================================================
 * Interrupt Latency Measurement
 * ======================================================================== */

static const struct sigevent* irq_handler(void *area, int id) {
    consumer_state_t *cs = (consumer_state_t*)area;
    cs->irq_timestamp = ClockCycles();
    return NULL; /* No event to deliver */
}

static void* irq_measurement_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    if (cs->config->irq_vector <= 0) return NULL;
    
    /* Attach to interrupt vector */
    cs->irq_id = interrupt_attach(cs->config->irq_vector, irq_handler, cs, _NTO_INTR_FLAGS_TRK_MSK);
    if (cs->irq_id == -1) {
        fprintf(stderr, "[Consumer] Failed to attach IRQ %d: %s\n", 
                cs->config->irq_vector, strerror(errno));
        return NULL;
    }
    
    if (cs->config->irq_cpu >= 0) bind_to_cpu(cs->config->irq_cpu);
    
    printf("[Consumer] Interrupt measurement started on IRQ %d\n", cs->config->irq_vector);
    
    while (!(*cs->should_stop)) {
        /* Wait for interrupt */
        uint64_t timestamp;
        if (interrupt_wait(cs->irq_id, &timestamp) == -1) {
            if (errno != EINTR) {
                fprintf(stderr, "[Consumer] InterruptWait failed: %s\n", strerror(errno));
            }
            continue;
        }
        
        /* Calculate interrupt latency */
        if (cs->irq_timestamp > 0) {
            uint64_t latency_cycles = cs->irq_timestamp - timestamp;
            uint64_t latency_ns = cycles_to_ns(latency_cycles, cs->cycles_per_sec);
            
            latency_sample_t sample = {
                .timestamp_ns = get_timestamp_ns(),
                .type = LATENCY_TYPE_INTERRUPT,
                .cpu = get_current_cpu(),
                .value_ns = latency_ns,
                .metadata = cs->config->irq_vector
            };
            
            ringbuffer_push(cs->sample_buffer, &sample);
            
            pthread_mutex_lock(cs->stats_mutex);
            stats_update(&cs->stats->stats[LATENCY_TYPE_INTERRUPT], latency_ns);
            cs->stats->active_types |= (1 << LATENCY_TYPE_INTERRUPT);
            pthread_mutex_unlock(cs->stats_mutex);
        }
    }
    
    interrupt_detach(cs->irq_id);
    return NULL;
}

/* ========================================================================
 * Message Passing Server Thread
 * ======================================================================== */

static void* msgpass_server_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    set_self_priority(cs->config->msgpass_server_prio, SCHED_FIFO);
    
    while (!(*cs->should_stop)) {
        struct _msg_info info;
        char msg[LATENCY_MAX_PAYLOAD_SIZE];
        int rcvid = msg_receive(cs->msgpass_chid, msg, sizeof(msg), &info);
        
        if (rcvid == -1) {
            if (errno != EINTR) {
                fprintf(stderr, "[Consumer] MsgReceive failed: %s\n", strerror(errno));
            }
            continue;
        }
        
        /* Immediate reply */
        msg_reply(rcvid, EOK, msg, info.srcmsglen);
    }
    
    return NULL;
}

/* ========================================================================
 * Message Passing Benchmark Thread (Client)
 * ======================================================================== */

static void* msgpass_benchmark_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    set_self_priority(cs->config->msgpass_client_prio, SCHED_FIFO);
    
    printf("[Consumer] Message passing benchmark started\n");
    
    while (!(*cs->should_stop)) {
        for (int i = 0; i < cs->config->msgpass_payload_count; i++) {
            size_t size = cs->config->msgpass_payload_sizes[i];
            if (size > LATENCY_MAX_PAYLOAD_SIZE) size = LATENCY_MAX_PAYLOAD_SIZE;
            
            char *msg = malloc(size);
            char *reply = malloc(size);
            if (!msg || !reply) {
                free(msg); free(reply);
                continue;
            }
            memset(msg, 0xAA, size);
            
            uint64_t start = ClockCycles();
            int rc = MsgSend(cs->msgpass_coid, msg, size, reply, size);
            uint64_t end = ClockCycles();
            
            free(msg);
            free(reply);
            
            if (rc == -1) {
                fprintf(stderr, "[Consumer] MsgSend failed: %s\n", strerror(errno));
                continue;
            }
            
            uint64_t latency_ns = cycles_to_ns(end - start, cs->cycles_per_sec);
            
            latency_sample_t sample = {
                .timestamp_ns = get_timestamp_ns(),
                .type = LATENCY_TYPE_MSGPASS,
                .cpu = get_current_cpu(),
                .value_ns = latency_ns,
                .metadata = (uint32_t)size
            };
            
            ringbuffer_push(cs->sample_buffer, &sample);
            
            pthread_mutex_lock(cs->stats_mutex);
            stats_update(&cs->stats->stats[LATENCY_TYPE_MSGPASS], latency_ns);
            cs->stats->active_types |= (1 << LATENCY_TYPE_MSGPASS);
            pthread_mutex_unlock(cs->stats_mutex);
        }
        
        usleep(100000); /* 100ms between benchmark runs */
    }
    
    return NULL;
}

/* ========================================================================
 * Pulse vs Message Comparison
 * ======================================================================== */

static void* pulse_benchmark_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    if (!cs->config->msgpass_use_pulses) return NULL;
    
    set_self_priority(cs->config->msgpass_client_prio, SCHED_FIFO);
    
    while (!(*cs->should_stop)) {
        uint64_t start = ClockCycles();
        int rc = MsgSendPulse(cs->msgpass_coid, cs->config->msgpass_client_prio, 0, 0);
        uint64_t end = ClockCycles();
        
        if (rc == -1) {
            fprintf(stderr, "[Consumer] MsgSendPulse failed: %s\n", strerror(errno));
        } else {
            uint64_t latency_ns = cycles_to_ns(end - start, cs->cycles_per_sec);
            
            latency_sample_t sample = {
                .timestamp_ns = get_timestamp_ns(),
                .type = LATENCY_TYPE_MSGPASS,
                .cpu = get_current_cpu(),
                .value_ns = latency_ns,
                .metadata = 0xFFFFFFFF /* Pulse marker */
            };
            
            ringbuffer_push(cs->sample_buffer, &sample);
        }
        
        usleep(10000); /* 10ms */
    }
    
    return NULL;
}

/* ========================================================================
 * Cross-Core Migration Measurement
 * ======================================================================== */

static void* cross_core_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    int cpu_from = cs->config->cross_core_cpu_from;
    int cpu_to = cs->config->cross_core_cpu_to;
    int cpu_count = get_cpu_count();
    
    if (cpu_from >= cpu_count || cpu_to >= cpu_count || cpu_from == cpu_to) {
        return NULL;
    }
    
    /* Create channel on target CPU */
    bind_to_cpu(cpu_to);
    int chid = create_channel(0);
    int coid = connect_channel(chid, 0);
    
    bind_to_cpu(cpu_from);
    set_self_priority(63, SCHED_FIFO);
    
    printf("[Consumer] Cross-core measurement: CPU %d -> CPU %d\n", cpu_from, cpu_to);
    
    while (!(*cs->should_stop)) {
        char msg[64], reply[64];
        
        uint64_t start = ClockCycles();
        MsgSend(coid, msg, sizeof(msg), reply, sizeof(reply));
        uint64_t end = ClockCycles();
        
        uint64_t latency_ns = cycles_to_ns(end - start, cs->cycles_per_sec);
        
        latency_sample_t sample = {
            .timestamp_ns = get_timestamp_ns(),
            .type = LATENCY_TYPE_CROSS_CORE,
            .cpu = get_current_cpu(),
            .value_ns = latency_ns,
            .metadata = (cpu_from << 16) | cpu_to
        };
        
        ringbuffer_push(cs->sample_buffer, &sample);
        
        pthread_mutex_lock(cs->stats_mutex);
        stats_update(&cs->stats->stats[LATENCY_TYPE_CROSS_CORE], latency_ns);
        cs->stats->active_types |= (1 << LATENCY_TYPE_CROSS_CORE);
        pthread_mutex_unlock(cs->stats_mutex);
        
        usleep(10000); /* 10ms */
    }
    
    return NULL;
}

/* ========================================================================
 * Main Consumer Thread - Consumes from Ring Buffer
 * ======================================================================== */

static void* consumer_main_thread(void *arg) {
    consumer_state_t *cs = (consumer_state_t*)arg;
    
    latency_sample_t samples[4096];
    
    printf("[Consumer] Main consumer thread started\n");
    
    while (!(*cs->should_stop)) {
        uint32_t count = ringbuffer_pop_all(cs->sample_buffer, samples, 4096);
        
        for (uint32_t i = 0; i < count; i++) {
            pthread_mutex_lock(cs->stats_mutex);
            stats_update(&cs->stats->stats[samples[i].type], samples[i].value_ns);
            cs->stats->active_types |= (1 << samples[i].type);
            pthread_mutex_unlock(cs->stats_mutex);
            cs->samples_consumed++;
        }
        
        /* Periodically compute percentiles */
        if (count > 0) {
            pthread_mutex_lock(cs->stats_mutex);
            for (int t = 0; t < LATENCY_TYPE_MAX; t++) {
                if (cs->stats->stats[t].count > 0) {
                    stats_compute_percentiles(&cs->stats->stats[t]);
                }
            }
            pthread_mutex_unlock(cs->stats_mutex);
        }
        
        usleep(5000); /* 5ms */
    }
    
    printf("[Consumer] Finished: consumed=%" PRIu64 "\n", cs->samples_consumed);
    return NULL;
}

/* ========================================================================
 * Public API
 * ======================================================================== */

int latency_consumer_start(latency_config_t *config,
                           ringbuffer_t *sample_buffer,
                           latency_all_stats_t *stats,
                           pthread_mutex_t *stats_mutex,
                           volatile int *should_stop,
                           pthread_t *out_main_thread) {
    
    g_consumer = calloc(1, sizeof(consumer_state_t));
    if (!g_consumer) return -1;
    
    g_consumer->config = config;
    g_consumer->sample_buffer = sample_buffer;
    g_consumer->stats = stats;
    g_consumer->stats_mutex = stats_mutex;
    g_consumer->should_stop = should_stop;
    g_consumer->cycles_per_sec = get_clock_cycles_per_sec();
    
    /* Create message passing channel */
    g_consumer->msgpass_chid = create_channel(0);
    if (g_consumer->msgpass_chid == -1) {
        free(g_consumer);
        return -1;
    }
    g_consumer->msgpass_coid = connect_channel(g_consumer->msgpass_chid, 0);
    if (g_consumer->msgpass_coid == -1) {
        ChannelDestroy(g_consumer->msgpass_chid);
        free(g_consumer);
        return -1;
    }
    
    /* Start sub-threads */
    pthread_t threads[5];
    int thread_count = 0;
    
    pthread_create(&threads[thread_count++], NULL, consumer_main_thread, g_consumer);
    pthread_create(&threads[thread_count++], NULL, msgpass_server_thread, g_consumer);
    pthread_create(&threads[thread_count++], NULL, msgpass_benchmark_thread, g_consumer);
    
    if (config->msgpass_use_pulses) {
        pthread_create(&threads[thread_count++], NULL, pulse_benchmark_thread, g_consumer);
    }
    
    if (config->irq_vector > 0) {
        pthread_create(&threads[thread_count++], NULL, irq_measurement_thread, g_consumer);
    }
    
    if (config->cross_core_cpu_from >= 0 && config->cross_core_cpu_to >= 0) {
        pthread_create(&threads[thread_count++], NULL, cross_core_thread, g_consumer);
    }
    
    *out_main_thread = threads[0];
    return 0;
}

void latency_consumer_stop(void) {
    if (g_consumer) {
        if (g_consumer->msgpass_coid != -1) ConnectDetach(g_consumer->msgpass_coid);
        if (g_consumer->msgpass_chid != -1) ChannelDestroy(g_consumer->msgpass_chid);
        free(g_consumer);
        g_consumer = NULL;
    }
}