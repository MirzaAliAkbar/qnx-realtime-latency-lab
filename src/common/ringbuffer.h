/*
 * ringbuffer.h - Lock-free ring buffer for latency samples
 * 
 * Single-producer, single-consumer (SPSC) lock-free ring buffer
 * optimized for high-frequency latency sample recording on QNX.
 * Uses C11 atomic operations for memory ordering guarantees.
 */

#ifndef RINGBUFFER_H
#define RINGBUFFER_H

#include <stdint.h>
#include <stdlib.h>
#include <stdatomic.h>
#include "latency_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ========================================================================
 * Ring Buffer Structure
 * ======================================================================== */

typedef struct {
    /* Producer side (written by producer, read by consumer) */
    _Atomic(uint32_t) head;
    
    /* Consumer side (written by consumer, read by producer) */
    _Atomic(uint32_t) tail;
    
    /* Buffer configuration (immutable after init) */
    uint32_t size;      /* Must be power of 2 */
    uint32_t mask;      /* size - 1 */
    
    /* Padding to avoid false sharing between head/tail */
    char pad[64 - 2 * sizeof(_Atomic(uint32_t)) - 2 * sizeof(uint32_t)];
    
    /* Sample data (flexible array) */
    latency_sample_t samples[];
} ringbuffer_t;

/* ========================================================================
 * Creation / Destruction
 * ======================================================================== */

/* 
 * Create a new ring buffer with at least 'capacity' entries.
 * Actual size rounded up to next power of 2.
 * Returns NULL on allocation failure.
 */
static inline ringbuffer_t* ringbuffer_create(uint32_t capacity) {
    /* Round up to power of 2 */
    uint32_t size = capacity;
    size--;
    size |= size >> 1;
    size |= size >> 2;
    size |= size >> 4;
    size |= size >> 8;
    size |= size >> 16;
    size++;
    
    if (size < 2) size = 2;
    
    size_t total_size = sizeof(ringbuffer_t) + size * sizeof(latency_sample_t);
    ringbuffer_t *rb = (ringbuffer_t*)calloc(1, total_size);
    if (!rb) return NULL;
    
    rb->size = size;
    rb->mask = size - 1;
    atomic_init(&rb->head, 0);
    atomic_init(&rb->tail, 0);
    
    return rb;
}

/* Destroy ring buffer */
static inline void ringbuffer_destroy(ringbuffer_t *rb) {
    if (rb) free(rb);
}

/* ========================================================================
 * Producer API (Single Producer Thread)
 * ======================================================================== */

/* 
 * Try to push a sample. Non-blocking.
 * Returns 0 on success, -1 if buffer is full.
 * Must only be called from the producer thread.
 */
static inline int ringbuffer_push(ringbuffer_t *rb, const latency_sample_t *sample) {
    uint32_t head = atomic_load_explicit(&rb->head, memory_order_relaxed);
    uint32_t next_head = (head + 1) & rb->mask;
    
    /* Check if full (next_head == tail) */
    if (next_head == atomic_load_explicit(&rb->tail, memory_order_acquire)) {
        return -1;  /* Buffer full */
    }
    
    /* Store sample */
    rb->samples[head] = *sample;
    
    /* Publish with release semantics */
    atomic_store_explicit(&rb->head, next_head, memory_order_release);
    return 0;
}

/* 
 * Push sample with busy-wait (spins until space available).
 * Use only when you know consumer will keep up.
 */
static inline void ringbuffer_push_blocking(ringbuffer_t *rb, const latency_sample_t *sample) {
    while (ringbuffer_push(rb, sample) == -1) {
        /* Spin - on QNX, could use SchedYield() or pause */
        __builtin_ia32_pause();
    }
}

/* ========================================================================
 * Consumer API (Single Consumer Thread)
 * ======================================================================== */

/* 
 * Try to pop a sample. Non-blocking.
 * Returns 0 on success, -1 if buffer is empty.
 * Must only be called from the consumer thread.
 */
static inline int ringbuffer_pop(ringbuffer_t *rb, latency_sample_t *sample) {
    uint32_t tail = atomic_load_explicit(&rb->tail, memory_order_relaxed);
    
    /* Check if empty (tail == head) */
    if (tail == atomic_load_explicit(&rb->head, memory_order_acquire)) {
        return -1;  /* Buffer empty */
    }
    
    /* Load sample */
    *sample = rb->samples[tail];
    
    /* Publish with release semantics */
    atomic_store_explicit(&rb->tail, (tail + 1) & rb->mask, memory_order_release);
    return 0;
}

/* Pop all available samples into array. Returns count popped. */
static inline uint32_t ringbuffer_pop_all(ringbuffer_t *rb, latency_sample_t *out_samples, uint32_t max_samples) {
    uint32_t count = 0;
    while (count < max_samples && ringbuffer_pop(rb, &out_samples[count]) == 0) {
        count++;
    }
    return count;
}

/* ========================================================================
 * Status Queries (Thread-Safe)
 * ======================================================================== */

/* Get number of available samples (consumer view) */
static inline uint32_t ringbuffer_available(const ringbuffer_t *rb) {
    uint32_t head = atomic_load_explicit(&rb->head, memory_order_acquire);
    uint32_t tail = atomic_load_explicit(&rb->tail, memory_order_acquire);
    return (head >= tail) ? (head - tail) : (rb->size - tail + head);
}

/* Get free space (producer view) */
static inline uint32_t ringbuffer_free(const ringbuffer_t *rb) {
    return rb->size - 1 - ringbuffer_available(rb);
}

/* Check if empty */
static inline int ringbuffer_is_empty(const ringbuffer_t *rb) {
    return atomic_load_explicit(&rb->head, memory_order_acquire) == 
           atomic_load_explicit(&rb->tail, memory_order_acquire);
}

/* Check if full */
static inline int ringbuffer_is_full(const ringbuffer_t *rb) {
    uint32_t head = atomic_load_explicit(&rb->head, memory_order_acquire);
    uint32_t next_head = (head + 1) & rb->mask;
    return next_head == atomic_load_explicit(&rb->tail, memory_order_acquire);
}

/* Get capacity */
static inline uint32_t ringbuffer_capacity(const ringbuffer_t *rb) {
    return rb->size - 1;
}

/* Get utilization percentage (0-100) */
static inline uint32_t ringbuffer_utilization(const ringbuffer_t *rb) {
    uint32_t avail = ringbuffer_available(rb);
    return (avail * 100) / (rb->size - 1);
}

/* ========================================================================
 * Batch Operations (for efficiency)
 * ======================================================================== */

/* Push multiple samples at once (producer only) */
static inline uint32_t ringbuffer_push_batch(ringbuffer_t *rb, const latency_sample_t *samples, uint32_t count) {
    uint32_t pushed = 0;
    while (pushed < count && ringbuffer_push(rb, &samples[pushed]) == 0) {
        pushed++;
    }
    return pushed;
}

/* ========================================================================
 * Memory Barrier Helpers
 * ======================================================================== */

/* Ensure all prior writes are visible to consumer */
static inline void ringbuffer_flush(ringbuffer_t *rb) {
    atomic_thread_fence(memory_order_release);
}

/* Ensure consumer sees latest producer state */
static inline void ringbuffer_sync(ringbuffer_t *rb) {
    atomic_thread_fence(memory_order_acquire);
}

#ifdef __cplusplus
}
#endif

#endif /* RINGBUFFER_H */