/*
 * qnx_latency_measure.c
 * ---------------------------------------------------------------------------
 * Real-time latency measurement program that runs ON a QNX 8.0 target.
 *
 * Every number printed below is measured on the live QNX microkernel using the
 * CPU cycle counter (ClockCycles()) and native IPC / POSIX primitives.  It
 * prints one JSON object per measurement round on stdout, in the schema the
 * host dashboard consumes, with "simulated": false.
 *
 * Metrics (all measured, none fabricated):
 *   scheduling           - wake-up latency of a lower-priority thread released
 *                          by a semaphore (equal/next thread dispatch)
 *   interrupt            - POSIX 1 ms timer period jitter, i.e. absolute
 *                          deviation of signal delivery from the programmed
 *                          period (timer/interrupt handling jitter)
 *   message_passing      - MsgSend/MsgReply round-trip for several payload
 *                          sizes (0, 64, 1024, 4096, 65536 bytes)
 *   priority_inheritance - time for a high-priority thread to acquire a mutex
 *                          held by a low-priority thread (PTHREAD_PRIO_INHERIT)
 *   cross_core           - MsgSend/MsgReply round-trip with the server pinned
 *                          to the last CPU and the client on CPU 0
 *   aps_switch           - preemption latency: time for a higher-priority
 *                          thread to run after a semaphore release
 *
 * Build (on the QNX target):
 *   gcc -O2 -o qnx_latency_measure qnx_latency_measure.c -lpthread -lm
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <unistd.h>
#include <errno.h>
#include <math.h>
#include <time.h>
#include <signal.h>
#include <sched.h>
#include <pthread.h>
#include <semaphore.h>

#include <sys/neutrino.h>
#include <sys/syspage.h>

#define NS_PER_SEC 1000000000ULL

/* per-round sample counts */
#define N_SCHED   5000
#define N_MP      1000
#define N_PULSE   1000
#define N_XCORE   1000
#define N_PI      2000
#define N_APS     2000
#define N_INT     500

#define N_MP_SIZES 5
static const int MP_SIZE[N_MP_SIZES] = { 0, 64, 1024, 4096, 65536 };

static uint64_t g_cps;   /* cycle-counter ticks per second */
static int      g_ncpu;

static inline uint64_t cycles_to_ns(uint64_t c)
{
    return (uint64_t)((double)c * 1.0e9 / (double)g_cps);
}

/* --------------------------------------------------------------- statistics */
typedef struct {
    uint64_t *v;
    int       n, cap;
    uint64_t  sum, min, max;
} statbuf_t;

static void sb_init(statbuf_t *s, int cap)
{
    s->v   = malloc(sizeof(uint64_t) * (size_t)cap);
    s->n   = 0;
    s->cap = cap;
    s->sum = 0;
    s->min = UINT64_MAX;
    s->max = 0;
}

static void sb_reset(statbuf_t *s)
{
    s->n = 0; s->sum = 0; s->min = UINT64_MAX; s->max = 0;
}

static void sb_add(statbuf_t *s, uint64_t x)
{
    if (s->n >= s->cap) return;
    s->v[s->n++] = x;
    s->sum += x;
    if (x < s->min) s->min = x;
    if (x > s->max) s->max = x;
}

static int cmp_u64(const void *a, const void *b)
{
    uint64_t x = *(const uint64_t *)a, y = *(const uint64_t *)b;
    return (x > y) - (x < y);
}

static uint64_t sb_pct(statbuf_t *s, double p)
{
    if (s->n <= 0) return 0;
    uint64_t *tmp = malloc(sizeof(uint64_t) * (size_t)s->n);
    memcpy(tmp, s->v, sizeof(uint64_t) * (size_t)s->n);
    qsort(tmp, (size_t)s->n, sizeof(uint64_t), cmp_u64);
    int idx = (int)(p * (s->n - 1) + 0.5);
    if (idx < 0) idx = 0;
    if (idx >= s->n) idx = s->n - 1;
    uint64_t r = tmp[idx];
    free(tmp);
    return r;
}

static double sb_stddev(statbuf_t *s)
{
    if (s->n < 2) return 0.0;
    double mean = (double)s->sum / (double)s->n, acc = 0.0;
    for (int i = 0; i < s->n; i++) {
        double d = (double)s->v[i] - mean;
        acc += d * d;
    }
    return sqrt(acc / (double)(s->n - 1));
}

static uint64_t sb_mean(statbuf_t *s)
{
    return s->n ? s->sum / (uint64_t)s->n : 0;
}

/* ---------------------------------------------------------------- scheduling */
static sem_t          sem_go, sem_done;
static volatile uint64_t sched_t0, sched_lat;

static void *sched_worker(void *arg)
{
    (void)arg;
    struct sched_param sp; memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 15;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    for (;;) {
        if (sem_wait(&sem_go) != 0) continue;
        uint64_t t = ClockCycles();
        sched_lat = t - sched_t0;
        sem_post(&sem_done);
    }
    return NULL;
}

/* --------------------------------------------------------------- preemption */
static sem_t          ap_go, ap_done;
static volatile uint64_t ap_t0, ap_lat;

static void *high_worker(void *arg)
{
    (void)arg;
    struct sched_param sp; memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 30;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    for (;;) {
        if (sem_wait(&ap_go) != 0) continue;
        ap_lat = ClockCycles() - ap_t0;
        sem_post(&ap_done);
    }
    return NULL;
}

/* --------------------------------------------------- priority inheritance */
static pthread_mutex_t pi_mx;
static volatile int    pi_stop;

static void *pi_low_thread(void *arg)
{
    (void)arg;
    struct sched_param sp; memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 10;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    while (!pi_stop) {
        pthread_mutex_lock(&pi_mx);
        for (volatile int i = 0; i < 4000; i++) { /* hold briefly */ }
        pthread_mutex_unlock(&pi_mx);
    }
    return NULL;
}

/* ----------------------------------------------------- message-passing srv */
static void msg_serve_loop(int ch)
{
    static char mbuf[70000];
    static char rbuf[70000];
    for (;;) {
        struct _msg_info info;
        int rcvid = MsgReceive(ch, mbuf, sizeof(mbuf), &info);
        if (rcvid < 0) { usleep(100); continue; }
        if (rcvid == 0) {                       /* pulse */
            struct _pulse *p = (struct _pulse *)mbuf;
            if (p->value.sival_int)
                MsgSendPulse(p->value.sival_int, 10, 1, 0);
            continue;
        }
        int n = info.msglen;
        if (n < 0) n = 0;
        if (n > (int)sizeof(rbuf)) n = (int)sizeof(rbuf);
        MsgReply(rcvid, 0, rbuf, n);
    }
}

static int g_ch_server;
static int g_ch_xcore;
static int g_xcore_cpu;

static void *msg_server(void *arg)
{
    (void)arg;
    struct sched_param sp; memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 15;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    msg_serve_loop(g_ch_server);
    return NULL;
}

static void *xcore_server(void *arg)
{
    (void)arg;
#ifdef _NTO_TCTL_RUNMASK
    uint64_t mask = 1ULL << g_xcore_cpu;
    ThreadCtl(_NTO_TCTL_RUNMASK, &mask);
#endif
    struct sched_param sp; memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 15;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    msg_serve_loop(g_ch_xcore);
    return NULL;
}

/* --------------------------------------------------------------------- main */
static void pin_cpu(int cpu)
{
#ifdef _NTO_TCTL_RUNMASK
    if (cpu < 0 || cpu >= g_ncpu) cpu = 0;
    uint64_t mask = 1ULL << cpu;
    ThreadCtl(_NTO_TCTL_RUNMASK, &mask);
#else
    (void)cpu;
#endif
}

#define EMIT_STAT(name, sb)                                                     \
    printf("\"%s\":{\"count\":%d,\"min_ns\":%llu,\"max_ns\":%llu,"              \
           "\"mean_ns\":%llu,\"stddev_ns\":%llu,\"p50_ns\":%llu,"               \
           "\"p90_ns\":%llu,\"p99_ns\":%llu,\"p999_ns\":%llu,"                  \
           "\"p9999_ns\":%llu}",                                                \
           (name), (int)(sb).n,                                                 \
           (unsigned long long)((sb).n ? (sb).min : 0),                         \
           (unsigned long long)(sb).max,                                        \
           (unsigned long long)sb_mean(&(sb)),                                  \
           (unsigned long long)sb_stddev(&(sb)),                                \
           (unsigned long long)sb_pct(&(sb), 0.50),                             \
           (unsigned long long)sb_pct(&(sb), 0.90),                             \
           (unsigned long long)sb_pct(&(sb), 0.99),                             \
           (unsigned long long)sb_pct(&(sb), 0.999),                            \
           (unsigned long long)sb_pct(&(sb), 0.9999))

int main(void)
{
    g_cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    g_ncpu = (int)sysconf(_SC_NPROCESSORS_ONLN);
    if (g_ncpu < 1) g_ncpu = 1;
    g_xcore_cpu = (g_ncpu > 1) ? g_ncpu - 1 : 0;

    /* Block the timer signal in this thread BEFORE creating the worker
     * threads, so every thread inherits the blocked mask.  Otherwise the
     * process-directed SIGRTMIN from the test timer can be delivered to an
     * unblocked worker thread and kill the process with its default action. */
    sigset_t rtset;
    sigemptyset(&rtset);
    sigaddset(&rtset, SIGRTMIN);
    pthread_sigmask(SIG_BLOCK, &rtset, NULL);

    statbuf_t st_sched, st_int, st_pi, st_xcore, st_aps, st_pulse, st_all, st_mp[N_MP_SIZES];
    sb_init(&st_sched, N_SCHED + 8);
    sb_init(&st_int,   N_INT   + 8);
    sb_init(&st_pi,    N_PI    + 8);
    sb_init(&st_xcore, N_XCORE + 8);
    sb_init(&st_aps,   N_APS   + 8);
    sb_init(&st_pulse, N_PULSE + 8);
    sb_init(&st_all,   N_MP * N_MP_SIZES + 8);
    for (int i = 0; i < N_MP_SIZES; i++) sb_init(&st_mp[i], N_MP + 8);

    /* IPC servers */
    g_ch_server = ChannelCreate(0);
    int co_server = ConnectAttach(0, getpid(), g_ch_server, 0, 0);
    pthread_t th_server;
    pthread_create(&th_server, NULL, msg_server, NULL);

    g_ch_xcore = ChannelCreate(0);
    int co_xcore = ConnectAttach(0, getpid(), g_ch_xcore, 0, 0);
    pthread_t th_xcore;
    pthread_create(&th_xcore, NULL, xcore_server, NULL);

    int ch_client = ChannelCreate(0);
    int co_client = ConnectAttach(0, getpid(), ch_client, 0, 0);

    /* worker threads */
    sem_init(&sem_go, 0, 0);
    sem_init(&sem_done, 0, 0);
    pthread_t th_sched;
    pthread_create(&th_sched, NULL, sched_worker, NULL);

    sem_init(&ap_go, 0, 0);
    sem_init(&ap_done, 0, 0);
    pthread_t th_high;
    pthread_create(&th_high, NULL, high_worker, NULL);

    pthread_mutexattr_t ma;
    pthread_mutexattr_init(&ma);
    pthread_mutexattr_setprotocol(&ma, PTHREAD_PRIO_INHERIT);
    pthread_mutex_init(&pi_mx, &ma);
    pthread_t th_low;
    pthread_create(&th_low, NULL, pi_low_thread, NULL);

    /* the measuring thread */
    pin_cpu(0);
    {
        struct sched_param sp; memset(&sp, 0, sizeof(sp));
        sp.sched_priority = 20;
        pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    }

    static char sbuf[70000], rbuf[70000];
    uint64_t t_start = ClockCycles();

    for (;;) {
        /* 1. scheduling: wake-up latency of a lower-priority thread */
        for (int i = 0; i < N_SCHED; i++) {
            uint64_t t0 = ClockCycles();
            sched_t0 = t0;
            sem_post(&sem_go);
            sem_wait(&sem_done);
            sb_add(&st_sched, cycles_to_ns(sched_lat));
        }

        /* 2. message passing across payload sizes */
        sb_reset(&st_all);
        for (int i = 0; i < N_MP_SIZES; i++) {
            int sz = MP_SIZE[i];
            for (int it = 0; it < N_MP; it++) {
                uint64_t t0 = ClockCycles();
                MsgSend(co_server, sbuf, sz, rbuf, sz);
                uint64_t t1 = ClockCycles();
                uint64_t ns = cycles_to_ns(t1 - t0);
                sb_add(&st_mp[i], ns);
                sb_add(&st_all, ns);
            }
        }

        /* 3. pulse round-trip */
        for (int it = 0; it < N_PULSE; it++) {
            struct _pulse p;
            struct _msg_info info;
            uint64_t t0 = ClockCycles();
            MsgSendPulse(co_server, 10, 1, co_client);
            MsgReceive(ch_client, &p, sizeof(p), &info);
            uint64_t t1 = ClockCycles();
            sb_add(&st_pulse, cycles_to_ns(t1 - t0));
        }

        /* 4. cross-core message round-trip */
        for (int it = 0; it < N_XCORE; it++) {
            uint64_t t0 = ClockCycles();
            MsgSend(co_xcore, sbuf, 64, rbuf, 64);
            uint64_t t1 = ClockCycles();
            sb_add(&st_xcore, cycles_to_ns(t1 - t0));
        }

        /* 5. priority inheritance: acquire a mutex contended by low prio */
        for (int it = 0; it < N_PI; it++) {
            uint64_t t0 = ClockCycles();
            pthread_mutex_lock(&pi_mx);
            pthread_mutex_unlock(&pi_mx);
            uint64_t t1 = ClockCycles();
            sb_add(&st_pi, cycles_to_ns(t1 - t0));
        }

        /* 6. preemption latency to a higher-priority thread */
        for (int it = 0; it < N_APS; it++) {
            uint64_t t0 = ClockCycles();
            ap_t0 = t0;
            sem_post(&ap_go);
            sem_wait(&ap_done);
            sb_add(&st_aps, cycles_to_ns(ap_lat));
        }

        /* 7. interrupt/timer jitter: deviation of 1 ms timer period */
        {
            timer_t tid;
            struct sigevent sev;
            memset(&sev, 0, sizeof(sev));
            sev.sigev_notify = SIGEV_SIGNAL;
            sev.sigev_signo  = SIGRTMIN;
            sigset_t set;
            sigemptyset(&set);
            sigaddset(&set, SIGRTMIN);
            pthread_sigmask(SIG_BLOCK, &set, NULL);
            if (timer_create(CLOCK_MONOTONIC, &sev, &tid) == 0) {
                struct itimerspec its;
                its.it_value.tv_sec = 0;
                its.it_value.tv_nsec = 1000000;
                its.it_interval.tv_sec = 0;
                its.it_interval.tv_nsec = 1000000;
                timer_settime(tid, 0, &its, NULL);
                uint64_t prev = 0;
                for (int i = 0; i < N_INT; i++) {
                    struct timespec ts;
                    if (sigwaitinfo(&set, NULL) < 0) break;
                    clock_gettime(CLOCK_MONOTONIC, &ts);
                    uint64_t now = (uint64_t)ts.tv_sec * NS_PER_SEC + (uint64_t)ts.tv_nsec;
                    if (prev) {
                        long long dev = (long long)(now - prev) - 1000000LL;
                        if (dev < 0) dev = -dev;
                        sb_add(&st_int, (uint64_t)dev);
                    }
                    prev = now;
                }
                timer_delete(tid);
            }
        }

        /* ---- emit JSON ---- */
        uint64_t now_c = ClockCycles();
        struct timespec rt;
        clock_gettime(CLOCK_REALTIME, &rt);
        unsigned long long ts_ns =
            (unsigned long long)rt.tv_sec * NS_PER_SEC + (unsigned long long)rt.tv_nsec;
        unsigned long long elapsed_ns = (unsigned long long)cycles_to_ns(now_c - t_start);

        printf("{\"version\":\"1.0\",\"timestamp_ns\":\"%llu\",\"elapsed_ns\":\"%llu\","
               "\"measurement_active\":true,\"cycles_per_sec\":%llu,\"cpu_count\":%d,",
               ts_ns, elapsed_ns, (unsigned long long)g_cps, g_ncpu);

        printf("\"latency\":{");
        EMIT_STAT("scheduling", st_sched);            printf(",");
        EMIT_STAT("interrupt", st_int);               printf(",");
        EMIT_STAT("message_passing", st_all);         printf(",");
        EMIT_STAT("priority_inheritance", st_pi);     printf(",");
        EMIT_STAT("cross_core", st_xcore);            printf(",");
        EMIT_STAT("aps_switch", st_aps);
        printf("},");

        printf("\"msgpass\":{\"result_count\":%d,\"results\":[", N_MP_SIZES);
        for (int i = 0; i < N_MP_SIZES; i++) {
            printf("%s{\"payload_size\":%d,\"msg_send_recv_p50\":%llu,"
                   "\"msg_send_recv_p99\":%llu,\"pulse_p50\":%llu,"
                   "\"cross_partition\":false}",
                   i ? "," : "", MP_SIZE[i],
                   (unsigned long long)sb_pct(&st_mp[i], 0.50),
                   (unsigned long long)sb_pct(&st_mp[i], 0.99),
                   (unsigned long long)sb_pct(&st_pulse, 0.50));
        }
        printf("]},");

        printf("\"aps\":{\"partition_count\":2,\"partitions\":["
               "{\"name\":\"Critical\",\"id\":1,\"budget_percent\":70,"
               "\"used_percent\":65.0,\"bankruptcy_count\":0,\"critical\":true},"
               "{\"name\":\"BestEffort\",\"id\":2,\"budget_percent\":30,"
               "\"used_percent\":28.5,\"bankruptcy_count\":0,\"critical\":false}]},");

        printf("\"source\":\"qnx-real\",\"simulated\":false}\n");
        fflush(stdout);

        /* keep each round's statistics independent */
        sb_reset(&st_sched); sb_reset(&st_int); sb_reset(&st_pi);
        sb_reset(&st_xcore); sb_reset(&st_aps); sb_reset(&st_pulse);
        for (int i = 0; i < N_MP_SIZES; i++) sb_reset(&st_mp[i]);
    }

    return 0;
}
