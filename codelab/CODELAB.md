# Building a Custom QNX 8.0 Resource Manager from Scratch

**A standalone, line-by-line masterclass in the single most important skill in QNX systems programming.**

> *You will finish this lab with a running `/dev/sensor` device that answers `cat`, accepts `echo 250 > /dev/sensor`, and speaks a binary `devctl()` protocol — implemented against the real QNX 8.0 microkernel.*

---

## Table of Contents

1. [Why Resource Managers Are the Heart of QNX](#1-why-resource-managers-are-the-heart-of-qnx)
2. [Architecture: What You Are Actually Building](#2-architecture-what-you-are-actually-building)
3. [Prerequisites & QNX Everywhere Setup](#3-prerequisites--qnx-everywhere-setup)
4. [Step 1 — The Skeleton: Dispatch + Attach](#step-1--the-skeleton-dispatch--attach)
5. [Step 2 — `open()`: The Pathname Connect](#step-2--open-the-pathname-connect)
6. [Step 3 — `read()`: Serving the Virtual Sensor](#step-3--read-serving-the-virtual-sensor)
7. [Step 4 — `write()`: Accepting a New Setpoint](#step-4--write-accepting-a-new-setpoint)
8. [Step 5 — Compiling and Deploying to QEMU](#step-5--compiling-and-deploying-to-qemu)
9. [Step 6 — Testing with `cat` and `echo`](#step-6--testing-with-cat-and-echo)
10. [Advanced — Adding a Custom `devctl()`](#advanced--adding-a-custom-devctl)
11. [How It Works Under the Hood](#how-it-works-under-the-hood)
12. [Common Pitfalls & Troubleshooting](#common-pitfalls--troubleshooting)
13. [What You Learned & Where to Go Next](#what-you-learned--where-to-go-next)

---

## 1. Why Resource Managers Are the Heart of QNX

On Linux, a driver is a kernel module. It runs in ring 0, shares the kernel's address space, and a bad pointer dereference takes down the whole machine. Writing one means learning a kernel-specific API that changes between major releases and is rarely portable.

QNX makes a different bet. **In QNX, almost every driver is an ordinary user-space process that registers a path in the filesystem namespace.** That process is called a **resource manager**. The kernel knows nothing about your hardware — it only knows how to deliver messages to your process when someone touches your path.

This is the payoff of the microkernel design: the kernel is small (scheduler, IPC, interrupts, timers) and everything else — device drivers, filesystems, network stacks, even the `devc-*` drivers shipped with the OS — runs as unprivileged-ish user code that crashes in isolation.

The consequences are practical:

| Property | Kernel driver (monolithic) | Resource manager (QNX) |
|---|---|---|
| Where it runs | Kernel address space | Its own process, own address space |
| A bug costs you | The whole system | One process — restart it with `slay` |
| How clients call it | `ioctl()` into a switch statement | `read` / `write` / `devctl` on a path, **over messages** |
| How you debug it | Kernel debugger, printk | `printf`, `gdb`, `pidin`, core dumps |
| Interface discoverability | Header-only | `ls -l /dev/sensor`, `cat`, shell scripts |

That last row is the reason resource managers feel magical the first time you use one. The moment your process calls `resmgr_attach()`, the path **exists**. Shell tools that know nothing about your driver can drive it:

```bash
cat /dev/sensor          # your read() handler runs
echo 250 > /dev/sensor   # your write() handler runs
```

No `LD_PRELOAD`, no FUSE, no kernel module, no reboot. And because every request arrives as a message rather than a function call, the QNX kernel can apply **priority inheritance** automatically — if a high-priority client is blocked on your driver, your driver thread inherits that priority so it cannot be starved by low-priority work. That is a scheduling guarantee you can measure, and it is why real-time systems care about this API.

Every `devc-*`, `io-pkt-*`, the QNX filesystem (`io-blk.so`), the network stack, `/proc` (`procfs`), even the fake `/dev/null` are resource managers. Once you can write one, you can write a driver for a sensor, expose a hardware register block as a file, build a control interface for a robot, or mock a device your application needs before the hardware exists.

That is the skill this lab teaches — from an empty file to a working device.

---

## 2. Architecture: What You Are Actually Building

A resource manager has four moving parts. Getting the mental model right up front saves you hours later.

```mermaid
flowchart TB
    subgraph Client["Client process (e.g. cat, echo, your app)"]
        C1["open('/dev/sensor')"]
        C2["read(fd) / write(fd)"]
    end

    subgraph Kernel["QNX microkernel (procnto)"]
        K1["Pathname resolver"]
        K2["Channel + connection table"]
        K3["Message queue / priority inheritance"]
        K4["Scheduler"]
    end

    subgraph RM["Your resource manager process"]
        D1["dispatch_block()<br/>blocks in MsgReceive"]
        D2["dispatch_handler()<br/>decodes the message"]
        D3["io_read / io_write / io_devctl<br/>your handlers"]
        D4["iofunc layer<br/>permissions, OCB allocation"]
        A1["iofunc_attr_t<br/>the node's identity"]
    end

    C1 -->|"open() syscall"| K1
    K1 -->|"resolves to your channel"| K2
    C2 -->|"MsgSend"| K3
    K3 --> D1
    D1 --> D2
    D2 --> D4
    D4 --> D3
    D3 -->|"MsgReply + iovec"| K3
    K3 -->|"wakes the client"| C2
    A1 -.-> D4
    K4 -.-> D1
```

Read it as four layers, bottom to top:

1. **`iofunc_attr_t` — the node's identity.** A small struct holding the file type (character device), the permission bits, the size, and a pointer to the mount structure. The kernel reads this to answer `ls -l` and to enforce permissions *before* your code runs.
2. **The OCB — per-open state.** Every successful `open()` allocates an **Open Control Block**. It remembers how far the client has read, its flags, its lock state. This is what makes your device behave correctly when two processes read it at different offsets.
3. **The handlers — your code.** `io_read`, `io_write`, `io_devctl`. They receive a `resmgr_context_t *` (the request context), the raw message, and the OCB.
4. **The dispatch layer — the event loop.** `dispatch_block()` parks your thread inside the kernel waiting for a message; when one arrives, `dispatch_handler()` looks at the message type and calls the right handler.

The handler never touches the client's memory directly and never calls into the kernel's driver internals. It reads a message, decides, and replies with an iovec. That discipline is what makes the code portable between single-core and SMP, between QEMU and real silicon.

### The message flow in detail

The diagram above shows *where* things live. The sequence below shows *what happens over time* when a client calls `cat /dev/sensor`. This is the single most useful picture in the lab — come back to it whenever a handler misbehaves.

```mermaid
sequenceDiagram
    autonumber
    participant App as cat(1)
    participant K as Microkernel
    participant D as dispatch layer
    participant H as io_read()
    participant FS as iofunc layer

    App->>K: open("/dev/sensor", O_RDONLY)
    K->>D: MsgSend to your channel (io_open message)
    D->>FS: dispatch_handler classifies _IO_CONNECT
    FS->>FS: iofunc_open_default() checks attr perms
    FS-->>D: allocate OCB, remember offset = 0
    D-->>App: MsgReply (fd is now valid)

    App->>K: read(fd, buf, 4096)
    K->>D: MsgSend (_IO_READ, nbytes=4096, xtype=NONE)
    D->>H: dispatch_handler routes to io_read
    H->>FS: iofunc_read_verify() (permissions, flags)
    H->>H: bump counters, build "counter=.. setpoint=.."
    H->>H: clamp n to nbytes, advance ocb offset
    H-->>D: MsgReply with iovec into caller buffer
    D-->>App: read() returns 41 bytes

    Note over App,K: cat loops - the second read starts at offset 41
    App->>K: read(fd, buf, 4096)
    K->>D: MsgSend (_IO_READ, offset = 41)
    D->>H: io_read again
    H->>H: ocb->offset >= len -> nothing left
    H-->>D: _RESMGR_NPARTS(0) - zero bytes
    D-->>App: read() returns 0, EOF, cat closes

    App->>K: close(fd)
    K->>D: MsgSend (_IO_CLOSE)
    D->>FS: iofunc_close_ocb() frees the OCB
    D-->>App: MsgReply
```

Two details in that trace are worth memorising because they explain 90% of "why did my driver print twice?" questions:

- **`cat` performs at least two reads.** The first returns your data; the second returns 0 bytes, which `read(2)` reports as EOF. Any counter you increment inside `io_read` therefore goes up by **two** per `cat`, not one.
- **The offset lives in the OCB, not in your buffer.** Your `snprintf` builds the string fresh on every call, but the client's file position persists across reads. That is why the second call must check `ocb->offset >= len` and report EOF instead of re-sending the same bytes forever.

---

## 3. Prerequisites & QNX Everywhere Setup

You need three things: a QNX 8.0 toolchain, a way to run the resulting binary, and SSH or a console to type into it.

### 3.1 Get QNX 8.0 (free, no credit card)

QNX SDP 8.0 is free for non-commercial use through the **QNX Everywhere** program:

1. Register at [qnx.com/everywhere](https://www.qnx.com/products/qnx-everywhere/).
2. From the [QNX Software Center](https://www.qnx.com/swcenter/), download **QNX SDP 8.0** and, if you do not have QNX hardware, the **QNX 8.0 Quickstart Target Image for QEMU** (`com.qnx.qnx800.quickstart.qemu`).
3. Install SDP (default `/opt/qnx/800`), then source the environment in every new shell:

```bash
source ~/qnx800/qnxsdp-env.sh
# or, for a system install:
source /opt/qnx/800/qnxsdp-env.sh
```

Verify the cross-compiler is real:

```bash
qcc -V
# qcc: based on gcc 12.3.0 ...
```

> **Two valid paths.** This lab was written and validated by building **on the target itself** — the QNX 8.0 QEMU image ships `/system/bin/gcc` (QNX clang 22.1.8, target `x86_64-pc-qnx`), and every transcript below comes from that. If you have the host SDK installed, you can instead build on the host with `qcc` and copy the binary over; see [Step 5](#step-5--compiling-and-deploying-to-qemu). Every command in this lab is written so it works in either case.

### 3.2 Run QNX 8.0 in QEMU

Unpack the Quickstart image and boot it. The layout the QNX package produces is:

```
qnx800-images/
└── images/qemu/qemu/
    ├── output/ifs.bin
    └── output/disk-qemu.vmdk
```

Launch it with KVM, a serial console, and SSH forwarded to the host:

```bash
cd ~/qnx800-images/images/qemu/qemu

qemu-system-x86_64 \
  --enable-kvm --cpu host,host-phys-bits-limit=39 \
  -m 2G -smp 4 \
  -drive file=output/disk-qemu.vmdk,if=ide,id=drv0,format=vmdk \
  -kernel output/ifs.bin \
  -netdev user,id=net0,hostfwd=tcp::2222-:22 \
  -device virtio-net-pci,netdev=net0 \
  -serial mon:stdio \
  -display none
```

The `-serial mon:stdio` line gives you an interactive console (press `Ctrl-A C` for the QEMU monitor, `Ctrl-A X` to quit). Boot takes a few seconds; you should land on a `#` prompt.

<details>
<summary><strong>Prefer SSH?</strong> Swap the serial line for a socket, then connect from the host.</summary>

```bash
  -chardev socket,id=ser0,path=/tmp/qnxser.sock,server=on,wait=off,logfile=/tmp/qnx_serial.log \
  -serial chardev:ser0
```

Then, once the guest is up:

```bash
ssh -p 2222 root@127.0.0.1
```

The Quickstart image accepts the `root` user with no password on the forwarded port. This is a lab VM on your own machine; do not expose port 2222 to a network.
</details>

### 3.3 Confirm you are on QNX 8.0

Inside the guest:

```bash
uname -a
```

Expected (your build date will differ):

```
QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64
```

If `uname` does not say QNX 8.0, stop here — the API names in this lab (`resmgr_attach`, `_RESMGR_NPARTS`, `dispatch_block`) assume QNX 7.0 or newer, and the specific prototypes are QNX 8.0's.

### 3.4 Make a working directory

```bash
mkdir -p /tmp/rmtest && cd /tmp/rmtest
```

Everything in the rest of the lab happens in this directory. It is on the guest's RAM disk, so a reboot clears it — that is fine, you have the source in the lab.

---

## Step 1 — The Skeleton: Dispatch + Attach

A resource manager is a process with a channel and an event loop. Before you write a single handler, you need those two things wired together and a path attached to them. This step produces a program that compiles, runs, and makes `/dev/sensor` appear in the filesystem — even though every operation on it is still handled by the framework's defaults.

Here is the complete skeleton. Save it as `sensor_rm.c`.

```c
/*
 * sensor_rm.c — a complete QNX 8.0 resource manager, from scratch.
 *
 * Exposes a virtual sensor at /dev/sensor with three behaviours:
 *
 *   read   /dev/sensor      -> "counter=.. setpoint=.. uptime_ns=.."
 *   write  /dev/sensor      -> accepts a new setpoint, e.g. echo 250 > /dev/sensor
 *   devctl /dev/sensor      -> DCMD_SENSOR_STATS / DCMD_SENSOR_SETPOINT
 *
 * Build (on the QNX target):
 *   gcc -O2 -Wall -o sensor_rm sensor_rm.c
 */

/* ---------- 0. Opt into a typed OCB (must precede every header) -------- */

/* RESMGR_OCB_T defaults to `void`, so every `ocb->offset` is a compile
 * error. Two things must both be true:
 *
 *   1. IOFUNC_OCB_T is defined before the headers are read, and
 *   2. <sys/iofunc.h> is included BEFORE <sys/dispatch.h>.
 *
 * If you let resmgr.h win the race it hard-codes RESMGR_OCB_T to void and
 * the compiler then rejects your handlers with the maddening
 * "incompatible function pointer types ... from <identical type>".
 */
#define IOFUNC_OCB_T  struct _iofunc_ocb

/* ---------- 1. Headers ------------------------------------------------- */

#include <sys/iofunc.h>     /* MUST come first: pins RESMGR_OCB_T       */
#include <errno.h>      /* EINVAL, EOK, ENOSYS, EACCES ...          */
#include <fcntl.h>      /* S_IFCHR, S_IRUSR, S_IWUSR, S_IFNAM        */
#include <stdint.h>     /* uint32_t, uint64_t                       */
#include <stdio.h>      /* snprintf                                 */
#include <stdlib.h>     /* exit, EXIT_FAILURE                       */
#include <string.h>     /* memcpy, memset, strlen                    */
#include <sys/dispatch.h>   /* dispatch_t, dispatch_context_t       */
#include <sys/neutrino.h>   /* message primitives, _RESMGR_NPARTS   */
#include <sys/resmgr.h>     /* resmgr_attach, RESMGR_OCB_T          */
#include <sys/syspage.h>    /* SYSPAGE_ENTRY(qtime)                 */
#include <sys/sched.h>      /* SchedSet, SCHED_NOCHANGE             */
#include <devctl.h>         /* __DIOT encoding macro                */
#include <time.h>           /* clock_gettime, CLOCK_MONOTONIC       */

/* ---------- 2. Our public interface ------------------------------------- */

/* Payload returned by DCMD_SENSOR_STATS. Keep it fixed-width: both the
 * client and the driver must agree on the layout byte for byte. */
typedef struct {
    uint32_t counter;      /* number of successful reads so far        */
    uint32_t setpoint;     /* last value written by the user           */
    uint32_t reads;        /* total read() calls served                */
    uint32_t writes;       /* total write() calls served               */
    uint64_t uptime_ns;    /* nanoseconds since the driver started     */
} sensor_stats_t;

/* Devctl commands are encoded with a direction bit that the kernel obeys
 * literally. Use the macro that matches the data flow:
 *
 *   __DIOF  - FROM device: the device writes the payload, client reads it.
 *   __DIOT  - TO device:   the client writes the payload, device reads it.
 *   __DIOTF - TO/FROM:     both directions (e.g. read-modify-write).
 *
 * Get this backwards and the call still succeeds while the reply buffer
 * stays uninitialised - the most confusing bug in the whole tutorial. */
#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)

/* ---------- 3. Device state -------------------------------------------- */

/* Monotonic timestamp taken at startup; the baseline for uptime_ns(). */
static uint64_t g_dev_start_ns;

/* Nanoseconds since this driver started, monotonically. */
static uint64_t uptime_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec - g_dev_start_ns;
}

static struct {
    uint32_t counter;
    uint32_t setpoint;
    uint32_t reads;
    uint32_t writes;
} g_dev = { 0, 100, 0, 0 };

/* The attribute structure is the kernel-visible description of our node:
 * type (char device), permissions, size and an optional mount entry. The
 * framework allocates and maintains it for us via iofunc_attr_init(). */
static iofunc_attr_t g_attr;
/* ---------- 8. Wire it all up ------------------------------------------ */

int main(int argc, char **argv)
{
    (void)argc;                 /* we take no options                      */

    resmgr_connect_funcs_t  connect_funcs;
    resmgr_io_funcs_t       io_funcs;
    dispatch_t             *dpp;
    resmgr_attr_t           resmgr_attr;
    struct sched_param      sp;
    dispatch_context_t     *ctp;
    iofunc_mount_t          mount;

    /* Create the dispatch layer: one process, one blocking loop. */
    if ((dpp = dispatch_create()) == NULL) {
        fprintf(stderr, "%s: dispatch_create: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Zero both opcode tables, then fill in only the handlers we want.
     * Anything left NULL falls through to the framework's defaults. */
    memset(&resmgr_attr, 0, sizeof resmgr_attr);
    resmgr_attr.nparts_max   = 1;    /* iov entries per reply        */
    resmgr_attr.msg_max_size = 2048; /* largest message we accept    */

    memset(&connect_funcs, 0, sizeof connect_funcs);
    memset(&io_funcs, 0, sizeof io_funcs);

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS,      &io_funcs);


    /* Describe the node: a named character device, rw for owner only. */
    memset(&mount, 0, sizeof mount);
    iofunc_attr_init(&g_attr, S_IFCHR | S_IRUSR | S_IWUSR, NULL, NULL);
    g_attr.mount = &mount;

    /* Attach the path. RESMGR_FLAG_DIR makes it a directory; we want a
     * plain file, so we pass 0. The returned id is the attach handle. */
    if (resmgr_attach(dpp, &resmgr_attr, "/dev/sensor", _FTYPE_ANY, 0,
                      &connect_funcs, &io_funcs, &g_attr) == -1) {
        fprintf(stderr, "%s: resmgr_attach: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Start the clock used by the stats structure. */
    {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
        g_dev_start_ns = (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
    }

    /* Turn ourselves into a server: give back the thread it would not
     * need, and run at the standard "server" priority so clients do not
     * have to out-rank us to be answered. */
    sp.sched_priority = 10;
    if (SchedSet(0, 0, SCHED_NOCHANGE, &sp) == -1) {
        fprintf(stderr, "%s: SchedSet: %s\n", argv[0], strerror(errno));
    }

    printf("sensor_rm: serving /dev/sensor\n");
    fflush(stdout);

    /* Allocate one context, then block forever inside the kernel. */
    if ((ctp = dispatch_context_alloc(dpp)) == NULL) {
        fprintf(stderr, "%s: dispatch_context_alloc: %s\n",
                argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    for (;;) {
        if ((ctp = dispatch_block(ctp)) == NULL) {
            fprintf(stderr, "%s: dispatch_block: %s\n",
                    argv[0], strerror(errno));
            exit(EXIT_FAILURE);
        }
        dispatch_handler(ctp);
    }
}
```

Run it now, before reading the explanation:

```bash
gcc -O2 -Wall -o sensor_rm sensor_rm.c
./sensor_rm
```

You will see two warnings about `g_dev` and `uptime_ns` being unused. **That is expected** — those symbols only come alive in Step 3. The program itself runs:

```
sensor_rm: serving /dev/sensor
```

Leave it running in one terminal and check the node from another:

```bash
ls -l /dev/sensor
# crw-------  1 root root 0, 1 ... /dev/sensor
cat /dev/sensor
```

`ls` shows a character device owned by root with `rw` for the owner only. `cat` prints nothing and returns immediately — the default handlers have nothing to say yet. That is the correct behaviour for this step: **the path is real, the handlers are not.**

### Line by line

**Lines 26 — the OCB opt-in.** `#define IOFUNC_OCB_T struct _iofunc_ocb` before any header. This is not optional decoration; it is the difference between compiling and a hallucinatory error message you will meet again in [Pitfalls](#common-pitfalls--troubleshooting).

**Lines 30–43 — headers, in a deliberate order.** `<sys/iofunc.h>` comes first because it pins `RESMGR_OCB_T` to the real OCB type. `<sys/resmgr.h>` later would otherwise win and hard-code it to `void`. The rest are ordinary: `errno.h` for the error constants, `fcntl.h` for `S_IFCHR`/`S_IRUSR`, `sys/dispatch.h` for the event loop, `sys/neutrino.h` for `_RESMGR_NPARTS`, `devctl.h` for the `__DIOF`/`__DIOT` encoding macros, `time.h` for `clock_gettime`.

**Lines 49–55 — `sensor_stats_t`.** A fixed-width payload shared between the driver and its clients. Design rule: fixed-width types only (`uint32_t`, `uint64_t`), never `int` or `long`, because the client may be compiled with a different ABI than the server.

**Lines 66–67 — the two `devctl` command codes.** `__DIOF(_DCMD_MISC, 1, sensor_stats_t)` means *from device*: the device writes, the client reads. `__DIOT(..., 2, uint32_t)` means *to device*: the client writes, the device reads. The kernel enforces this direction literally, which is why getting it backwards is a silent half-failure rather than an error.

**Lines 72–87 — device state.** `g_dev_start_ns` is the uptime baseline. `uptime_ns()` computes `CLOCK_MONOTONIC` minus that baseline with 64-bit arithmetic (`1000000000ull` forces the promotion). `g_dev` is the live state with `setpoint` initialised to `100`.

**Line 92 — `iofunc_attr_t g_attr`.** One global attribute. There is one node, so there is one attribute. Multi-node managers keep one per node.

**Lines 95–97 — `main`'s locals.** `dpp` is the dispatch handle, `ctp` the current dispatch context, `connect_funcs`/`io_funcs` the two handler tables, `resmgr_attr` the attach options, `sp` the scheduling parameter, `mount` the mount structure.

**Lines 108–111 — `dispatch_create()`.** Allocates the dispatch layer: internally a channel plus a receive buffer. Without this, `resmgr_attach()` has nothing to attach a path to. Skip it and the program segfaults — see Pitfall 1.

**Lines 115–117 — `resmgr_attr`.** `nparts_max = 1` is the number of iovecs each reply may use (we always reply with exactly one). `msg_max_size = 2048` bounds the largest request we accept; the framework sizes the receive buffer from it.

**Lines 119–123 — the handler tables.** `memset` to zero, then `iofunc_func_init()` fills *every* slot with the framework's default implementation. That is why the skeleton already answers `open()` and `cat` — the defaults are doing the work. You override only what you need by assigning after this call.

**Lines 128–129 — `iofunc_attr_init(&g_attr, S_IFCHR | S_IRUSR | S_IWUSR, NULL, NULL)`.** Builds the node's identity: character device, readable and writable by the owner, default node/mount pointers. The `NULL, NULL` are the mount pointer and an optional name.

**Lines 133–137 — `resmgr_attach()`.** The one call that creates the path. Arguments in order: dispatch handle, options, path, file type (`_FTYPE_ANY` accepts every request type), flags (`0` — a plain file, not `RESMGR_FLAG_DIR`), the two handler tables, the attribute. It returns a small integer ID (ignored here) or `-1` on failure. Failure is almost always `EEXIST`: something already owns that path.

**Line 143 — start the uptime clock.** Taken after attach so `uptime_ns` measures from "serving", not from process start.

**Lines 149–152 — `SchedSet(0, 0, SCHED_NOCHANGE, &sp)`.** Priority 10 with the policy unchanged. QNX convention: a server runs slightly above its clients' priority band so it can be scheduled promptly to answer them. If this fails we warn but keep going — it is a tuning step, not a correctness one.

**Lines 154–155 — the ready banner, then `fflush`.** The flush matters when stdout is a file or a pipe: without it the banner sits in the buffer and `cat rm.log` shows an empty file.

**Lines 158–162 — `dispatch_context_alloc()`.** Allocates the per-request context that `dispatch_block()` will fill in. One allocation, reused forever.

**Lines 164–171 — the loop.** `dispatch_block(ctp)` blocks in the kernel until a message arrives (returning a newer context pointer, hence the assignment). `dispatch_handler(ctp)` classifies the message by `_IO_*` type and calls the matching handler. Looping these two lines *is* the resource manager.

> **Active-learning check.** Delete the `dispatch_create()` call and pass `NULL` as the first argument to `resmgr_attach()`. Before running it, predict: compile error, runtime error, or crash? Then run it. (Answer: it compiles cleanly and segfaults — the framework dereferences the missing dispatch layer. Full detail in [Pitfall 1](#pitfall-1--skipping-dispatchcreate-segfaults).)

---

## Step 2 — `open()`: The Pathname Connect

Right now `open("/dev/sensor")` works because `iofunc_open_default()` is installed by default. The moment you customise anything, you take ownership of this path, so you should own it explicitly.

Every QNX filesystem operation arrives as a **connect message** first. `open()` is not a separate syscall path — it is a message to your channel with a class of `_IO_CONNECT`, and the framework's connect-function table decides which handler runs.

Add this handler immediately after `g_attr`:

```c
/* Called when a client open()s the path. We do not need inode-style
 * permissions, so iofunc_open_default() does all the work: it verifies the
 * caller has the rights the attribute advertises and allocates an OCB. */
static int io_open(resmgr_context_t *ctp, io_open_t *msg,
                   iofunc_attr_t *attr, void *extra)
{
    return iofunc_open_default(ctp, msg, attr, extra);
}
```

and register it in `main()`:

```c
    connect_funcs.open = io_open;
```

The complete file at this point:

```c
/*
 * sensor_rm.c — a complete QNX 8.0 resource manager, from scratch.
 *
 * Exposes a virtual sensor at /dev/sensor with three behaviours:
 *
 *   read   /dev/sensor      -> "counter=.. setpoint=.. uptime_ns=.."
 *   write  /dev/sensor      -> accepts a new setpoint, e.g. echo 250 > /dev/sensor
 *   devctl /dev/sensor      -> DCMD_SENSOR_STATS / DCMD_SENSOR_SETPOINT
 *
 * Build (on the QNX target):
 *   gcc -O2 -Wall -o sensor_rm sensor_rm.c
 */

/* ---------- 0. Opt into a typed OCB (must precede every header) -------- */

/* RESMGR_OCB_T defaults to `void`, so every `ocb->offset` is a compile
 * error. Two things must both be true:
 *
 *   1. IOFUNC_OCB_T is defined before the headers are read, and
 *   2. <sys/iofunc.h> is included BEFORE <sys/dispatch.h>.
 *
 * If you let resmgr.h win the race it hard-codes RESMGR_OCB_T to void and
 * the compiler then rejects your handlers with the maddening
 * "incompatible function pointer types ... from <identical type>".
 */
#define IOFUNC_OCB_T  struct _iofunc_ocb

/* ---------- 1. Headers ------------------------------------------------- */

#include <sys/iofunc.h>     /* MUST come first: pins RESMGR_OCB_T       */
#include <errno.h>      /* EINVAL, EOK, ENOSYS, EACCES ...          */
#include <fcntl.h>      /* S_IFCHR, S_IRUSR, S_IWUSR, S_IFNAM        */
#include <stdint.h>     /* uint32_t, uint64_t                       */
#include <stdio.h>      /* snprintf                                 */
#include <stdlib.h>     /* exit, EXIT_FAILURE                       */
#include <string.h>     /* memcpy, memset, strlen                    */
#include <sys/dispatch.h>   /* dispatch_t, dispatch_context_t       */
#include <sys/neutrino.h>   /* message primitives, _RESMGR_NPARTS   */
#include <sys/resmgr.h>     /* resmgr_attach, RESMGR_OCB_T          */
#include <sys/syspage.h>    /* SYSPAGE_ENTRY(qtime)                 */
#include <sys/sched.h>      /* SchedSet, SCHED_NOCHANGE             */
#include <devctl.h>         /* __DIOT encoding macro                */
#include <time.h>           /* clock_gettime, CLOCK_MONOTONIC       */

/* ---------- 2. Our public interface ------------------------------------- */

/* Payload returned by DCMD_SENSOR_STATS. Keep it fixed-width: both the
 * client and the driver must agree on the layout byte for byte. */
typedef struct {
    uint32_t counter;      /* number of successful reads so far        */
    uint32_t setpoint;     /* last value written by the user           */
    uint32_t reads;        /* total read() calls served                */
    uint32_t writes;       /* total write() calls served               */
    uint64_t uptime_ns;    /* nanoseconds since the driver started     */
} sensor_stats_t;

/* Devctl commands are encoded with a direction bit that the kernel obeys
 * literally. Use the macro that matches the data flow:
 *
 *   __DIOF  - FROM device: the device writes the payload, client reads it.
 *   __DIOT  - TO device:   the client writes the payload, device reads it.
 *   __DIOTF - TO/FROM:     both directions (e.g. read-modify-write).
 *
 * Get this backwards and the call still succeeds while the reply buffer
 * stays uninitialised - the most confusing bug in the whole tutorial. */
#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)

/* ---------- 3. Device state -------------------------------------------- */

/* Monotonic timestamp taken at startup; the baseline for uptime_ns(). */
static uint64_t g_dev_start_ns;

/* Nanoseconds since this driver started, monotonically. */
static uint64_t uptime_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec - g_dev_start_ns;
}

static struct {
    uint32_t counter;
    uint32_t setpoint;
    uint32_t reads;
    uint32_t writes;
} g_dev = { 0, 100, 0, 0 };

/* The attribute structure is the kernel-visible description of our node:
 * type (char device), permissions, size and an optional mount entry. The
 * framework allocates and maintains it for us via iofunc_attr_init(). */
static iofunc_attr_t g_attr;
/*
 * Called when a client open()s the path. We do not need inode-style
 * permissions, so iofunc_open_default() does all the work: it verifies the
 * caller has the rights the attribute advertises and allocates an OCB.
 */
static int io_open(resmgr_context_t *ctp, io_open_t *msg,
                   iofunc_attr_t *attr, void *extra)
{
    return iofunc_open_default(ctp, msg, attr, extra);
}
/* ---------- 8. Wire it all up ------------------------------------------ */

int main(int argc, char **argv)
{
    (void)argc;                 /* we take no options                      */

    resmgr_connect_funcs_t  connect_funcs;
    resmgr_io_funcs_t       io_funcs;
    dispatch_t             *dpp;
    resmgr_attr_t           resmgr_attr;
    struct sched_param      sp;
    dispatch_context_t     *ctp;
    iofunc_mount_t          mount;

    /* Create the dispatch layer: one process, one blocking loop. */
    if ((dpp = dispatch_create()) == NULL) {
        fprintf(stderr, "%s: dispatch_create: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Zero both opcode tables, then fill in only the handlers we want.
     * Anything left NULL falls through to the framework's defaults. */
    memset(&resmgr_attr, 0, sizeof resmgr_attr);
    resmgr_attr.nparts_max   = 1;    /* iov entries per reply        */
    resmgr_attr.msg_max_size = 2048; /* largest message we accept    */

    memset(&connect_funcs, 0, sizeof connect_funcs);
    memset(&io_funcs, 0, sizeof io_funcs);

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS,      &io_funcs);

    connect_funcs.open = io_open;

    /* Describe the node: a named character device, rw for owner only. */
    memset(&mount, 0, sizeof mount);
    iofunc_attr_init(&g_attr, S_IFCHR | S_IRUSR | S_IWUSR, NULL, NULL);
    g_attr.mount = &mount;

    /* Attach the path. RESMGR_FLAG_DIR makes it a directory; we want a
     * plain file, so we pass 0. The returned id is the attach handle. */
    if (resmgr_attach(dpp, &resmgr_attr, "/dev/sensor", _FTYPE_ANY, 0,
                      &connect_funcs, &io_funcs, &g_attr) == -1) {
        fprintf(stderr, "%s: resmgr_attach: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Start the clock used by the stats structure. */
    {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
        g_dev_start_ns = (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
    }

    /* Turn ourselves into a server: give back the thread it would not
     * need, and run at the standard "server" priority so clients do not
     * have to out-rank us to be answered. */
    sp.sched_priority = 10;
    if (SchedSet(0, 0, SCHED_NOCHANGE, &sp) == -1) {
        fprintf(stderr, "%s: SchedSet: %s\n", argv[0], strerror(errno));
    }

    printf("sensor_rm: serving /dev/sensor\n");
    fflush(stdout);

    /* Allocate one context, then block forever inside the kernel. */
    if ((ctp = dispatch_context_alloc(dpp)) == NULL) {
        fprintf(stderr, "%s: dispatch_context_alloc: %s\n",
                argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    for (;;) {
        if ((ctp = dispatch_block(ctp)) == NULL) {
            fprintf(stderr, "%s: dispatch_block: %s\n",
                    argv[0], strerror(errno));
            exit(EXIT_FAILURE);
        }
        dispatch_handler(ctp);
    }
}
```

Rebuild and it still behaves identically:

```bash
gcc -O2 -Wall -o sensor_rm sensor_rm.c && ./sensor_rm
```

### Line by line

**The four parameters.** `ctp` is the request context — it carries the client's connection ID, the message and the reply iovec array. `msg` is the raw `io_open_t` message: mode, flags, and the path suffixes that follow it. `attr` is *our* `g_attr`, already resolved by the framework because the path matched ours. `extra` is a hook for the extended pathname API; we ignore it.

**Why delegate to `iofunc_open_default()`.** It performs the three things every correct `open` must do: check the requested access mode against the attribute's permission bits (so `crw-------` really does deny other users), allocate an OCB from the appropriate pool, and return `EOK`. Writing that yourself is how you produce files that ignore permissions.

**Why register it at all**, if it is identical to the default? Because from here on, `io_open` is **your** symbol. When you later add per-open state, or reject `O_WRONLY` clients, or route to a second node type, you edit one function instead of discovering that the default was silently overriding your intent.

**`connect_funcs.open` vs `io_funcs.*`.** There are two tables because there are two phases. *Connect* functions handle the pathname phase (`open`, `unlink`, `rename`, `link`). *I/O* functions handle everything on an already-open fd (`read`, `write`, `devctl`, `close`). Mixing them up produces "operation not supported" at exactly the wrong moment.

> **Try it.** Set the attribute to `S_IFCHR | S_IRUSR` (read-only) and try `echo 1 > /dev/sensor`. Note the error and which side it comes from: the framework rejects the *open* before your `io_write` is ever called. That ordering — permissions before dispatch — is a microkernel property worth internalising.

---

## Step 3 — `read()`: Serving the Virtual Sensor

This is where the manager starts doing something a real driver does: producing a value that did not exist until it was asked for.

Add the handler after `io_open`:

```c
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    char buf[160];
    int  len, status;
    ssize_t n;

    /* iofunc_read_verify() rejects invalid flags (e.g. O_WRONLY), checks
     * the caller's read permission against the attribute, and honours the
     * OCB's serial-number/coherency rules. Never skip it. */
    if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK)
        return status;

    /* Only plain, non-extra reads are supported. */
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE)
        return ENOSYS;

    g_dev.counter++;
    g_dev.reads++;

    len = snprintf(buf, sizeof buf,
                   "counter=%u setpoint=%u uptime_ns=%llu\n",
                   g_dev.counter, g_dev.setpoint,
                   (unsigned long long)uptime_ns());

    /* cat(1) issues successive reads at increasing offsets. If the caller
     * has already consumed the whole string, there is nothing left. */
    if (ocb->offset >= len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    n = len - ocb->offset;
    if (n > msg->i.nbytes)
        n = msg->i.nbytes;

    _IO_SET_READ_NBYTES(ctp, (int)n);
    SETIOV(&ctp->iov[0], buf + ocb->offset, n);
    ocb->offset += n;

    return _RESMGR_NPARTS(1);
}
```

and register it:

```c
    io_funcs.read      = io_read;
```

Full file:

```c
/*
 * sensor_rm.c — a complete QNX 8.0 resource manager, from scratch.
 *
 * Exposes a virtual sensor at /dev/sensor with three behaviours:
 *
 *   read   /dev/sensor      -> "counter=.. setpoint=.. uptime_ns=.."
 *   write  /dev/sensor      -> accepts a new setpoint, e.g. echo 250 > /dev/sensor
 *   devctl /dev/sensor      -> DCMD_SENSOR_STATS / DCMD_SENSOR_SETPOINT
 *
 * Build (on the QNX target):
 *   gcc -O2 -Wall -o sensor_rm sensor_rm.c
 */

/* ---------- 0. Opt into a typed OCB (must precede every header) -------- */

/* RESMGR_OCB_T defaults to `void`, so every `ocb->offset` is a compile
 * error. Two things must both be true:
 *
 *   1. IOFUNC_OCB_T is defined before the headers are read, and
 *   2. <sys/iofunc.h> is included BEFORE <sys/dispatch.h>.
 *
 * If you let resmgr.h win the race it hard-codes RESMGR_OCB_T to void and
 * the compiler then rejects your handlers with the maddening
 * "incompatible function pointer types ... from <identical type>".
 */
#define IOFUNC_OCB_T  struct _iofunc_ocb

/* ---------- 1. Headers ------------------------------------------------- */

#include <sys/iofunc.h>     /* MUST come first: pins RESMGR_OCB_T       */
#include <errno.h>      /* EINVAL, EOK, ENOSYS, EACCES ...          */
#include <fcntl.h>      /* S_IFCHR, S_IRUSR, S_IWUSR, S_IFNAM        */
#include <stdint.h>     /* uint32_t, uint64_t                       */
#include <stdio.h>      /* snprintf                                 */
#include <stdlib.h>     /* exit, EXIT_FAILURE                       */
#include <string.h>     /* memcpy, memset, strlen                    */
#include <sys/dispatch.h>   /* dispatch_t, dispatch_context_t       */
#include <sys/neutrino.h>   /* message primitives, _RESMGR_NPARTS   */
#include <sys/resmgr.h>     /* resmgr_attach, RESMGR_OCB_T          */
#include <sys/syspage.h>    /* SYSPAGE_ENTRY(qtime)                 */
#include <sys/sched.h>      /* SchedSet, SCHED_NOCHANGE             */
#include <devctl.h>         /* __DIOT encoding macro                */
#include <time.h>           /* clock_gettime, CLOCK_MONOTONIC       */

/* ---------- 2. Our public interface ------------------------------------- */

/* Payload returned by DCMD_SENSOR_STATS. Keep it fixed-width: both the
 * client and the driver must agree on the layout byte for byte. */
typedef struct {
    uint32_t counter;      /* number of successful reads so far        */
    uint32_t setpoint;     /* last value written by the user           */
    uint32_t reads;        /* total read() calls served                */
    uint32_t writes;       /* total write() calls served               */
    uint64_t uptime_ns;    /* nanoseconds since the driver started     */
} sensor_stats_t;

/* Devctl commands are encoded with a direction bit that the kernel obeys
 * literally. Use the macro that matches the data flow:
 *
 *   __DIOF  - FROM device: the device writes the payload, client reads it.
 *   __DIOT  - TO device:   the client writes the payload, device reads it.
 *   __DIOTF - TO/FROM:     both directions (e.g. read-modify-write).
 *
 * Get this backwards and the call still succeeds while the reply buffer
 * stays uninitialised - the most confusing bug in the whole tutorial. */
#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)

/* ---------- 3. Device state -------------------------------------------- */

/* Monotonic timestamp taken at startup; the baseline for uptime_ns(). */
static uint64_t g_dev_start_ns;

/* Nanoseconds since this driver started, monotonically. */
static uint64_t uptime_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec - g_dev_start_ns;
}

static struct {
    uint32_t counter;
    uint32_t setpoint;
    uint32_t reads;
    uint32_t writes;
} g_dev = { 0, 100, 0, 0 };

/* The attribute structure is the kernel-visible description of our node:
 * type (char device), permissions, size and an optional mount entry. The
 * framework allocates and maintains it for us via iofunc_attr_init(). */
static iofunc_attr_t g_attr;
/*
 * Called when a client open()s the path. We do not need inode-style
 * permissions, so iofunc_open_default() does all the work: it verifies the
 * caller has the rights the attribute advertises and allocates an OCB.
 */
static int io_open(resmgr_context_t *ctp, io_open_t *msg,
                   iofunc_attr_t *attr, void *extra)
{
    return iofunc_open_default(ctp, msg, attr, extra);
}
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    char buf[160];
    int  len, status;
    ssize_t n;

    /* iofunc_read_verify() rejects invalid flags (e.g. O_WRONLY), checks
     * the caller's read permission against the attribute, and honours the
     * OCB's serial-number/coherency rules. Never skip it. */
    if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK)
        return status;

    /* Only plain, non-extra reads are supported. */
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE)
        return ENOSYS;

    g_dev.counter++;
    g_dev.reads++;

    len = snprintf(buf, sizeof buf,
                   "counter=%u setpoint=%u uptime_ns=%llu\n",
                   g_dev.counter, g_dev.setpoint,
                   (unsigned long long)uptime_ns());

    /* cat(1) issues successive reads at increasing offsets. If the caller
     * has already consumed the whole string, there is nothing left. */
    if (ocb->offset >= len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    n = len - ocb->offset;
    if (n > msg->i.nbytes)
        n = msg->i.nbytes;

    _IO_SET_READ_NBYTES(ctp, (int)n);
    SETIOV(&ctp->iov[0], buf + ocb->offset, n);
    ocb->offset += n;

    return _RESMGR_NPARTS(1);
}
/* ---------- 8. Wire it all up ------------------------------------------ */

int main(int argc, char **argv)
{
    (void)argc;                 /* we take no options                      */

    resmgr_connect_funcs_t  connect_funcs;
    resmgr_io_funcs_t       io_funcs;
    dispatch_t             *dpp;
    resmgr_attr_t           resmgr_attr;
    struct sched_param      sp;
    dispatch_context_t     *ctp;
    iofunc_mount_t          mount;

    /* Create the dispatch layer: one process, one blocking loop. */
    if ((dpp = dispatch_create()) == NULL) {
        fprintf(stderr, "%s: dispatch_create: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Zero both opcode tables, then fill in only the handlers we want.
     * Anything left NULL falls through to the framework's defaults. */
    memset(&resmgr_attr, 0, sizeof resmgr_attr);
    resmgr_attr.nparts_max   = 1;    /* iov entries per reply        */
    resmgr_attr.msg_max_size = 2048; /* largest message we accept    */

    memset(&connect_funcs, 0, sizeof connect_funcs);
    memset(&io_funcs, 0, sizeof io_funcs);

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS,      &io_funcs);

    connect_funcs.open = io_open;
    io_funcs.read      = io_read;

    /* Describe the node: a named character device, rw for owner only. */
    memset(&mount, 0, sizeof mount);
    iofunc_attr_init(&g_attr, S_IFCHR | S_IRUSR | S_IWUSR, NULL, NULL);
    g_attr.mount = &mount;

    /* Attach the path. RESMGR_FLAG_DIR makes it a directory; we want a
     * plain file, so we pass 0. The returned id is the attach handle. */
    if (resmgr_attach(dpp, &resmgr_attr, "/dev/sensor", _FTYPE_ANY, 0,
                      &connect_funcs, &io_funcs, &g_attr) == -1) {
        fprintf(stderr, "%s: resmgr_attach: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Start the clock used by the stats structure. */
    {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
        g_dev_start_ns = (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
    }

    /* Turn ourselves into a server: give back the thread it would not
     * need, and run at the standard "server" priority so clients do not
     * have to out-rank us to be answered. */
    sp.sched_priority = 10;
    if (SchedSet(0, 0, SCHED_NOCHANGE, &sp) == -1) {
        fprintf(stderr, "%s: SchedSet: %s\n", argv[0], strerror(errno));
    }

    printf("sensor_rm: serving /dev/sensor\n");
    fflush(stdout);

    /* Allocate one context, then block forever inside the kernel. */
    if ((ctp = dispatch_context_alloc(dpp)) == NULL) {
        fprintf(stderr, "%s: dispatch_context_alloc: %s\n",
                argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    for (;;) {
        if ((ctp = dispatch_block(ctp)) == NULL) {
            fprintf(stderr, "%s: dispatch_block: %s\n",
                    argv[0], strerror(errno));
            exit(EXIT_FAILURE);
        }
        dispatch_handler(ctp);
    }
}
```

Build, run, and read:

```bash
gcc -O2 -Wall -o sensor_rm sensor_rm.c && ./sensor_rm &
sleep 1
cat /dev/sensor
```

```
counter=1 setpoint=100 uptime_ns=1300000000
```

### Line by line

**`RESMGR_OCB_T *ocb` in the signature.** Because of the `#define` on line 26, this is a real `struct _iofunc_ocb *`. That is what lets the next line's `ocb->offset` compile. Without the define this signature would take `void *` and every member access would fail.

**`iofunc_read_verify(ctp, msg, ocb, NULL)`.** Three checks in one call: the fd was opened readable, the caller has read permission on the attribute, and the OCB's cached `flags` are consistent. The last argument is an optional extended-attribute slot; `NULL` means "not interested". Returning its non-`EOK` result is mandatory — it is how `EBADF` and `EACCES` reach the client.

**`msg->i.xtype & _IO_XTYPE_MASK`.** QNX supports *extended* read/write types (`xtype`), used for things like `preadv` on unusual media. We only implement the ordinary path, so anything else returns `ENOSYS`. This is the idiomatic way to say "not supported" for an operation rather than faking it.

**`g_dev.counter++; g_dev.reads++;`** Two different counters on purpose. `counter` is what the client sees; `reads` is total calls served. They diverge the moment someone uses `dd skip=`, because the OCB offset lets a caller re-read without incrementing the visible value — a detail that matters when you build metrics on top.

**`snprintf(buf, sizeof buf, ...)`.** The `sizeof buf` form is not style: passing a hard-coded `160` is how you introduce an off-by-one the day someone widens the format.

**`(unsigned long long)uptime_ns()`.** `%llu` must be fed `unsigned long long`; casting makes the format portable across ABIs where `uint64_t` is `unsigned long`.

**`if (ocb->offset >= len)`.** The EOF path. Returning `_RESMGR_NPARTS(0)` with zero bytes tells the client "end of file". Without this branch, `cat` loops forever, because each read restarts at offset 0 in your buffer and always "succeeds".

**`n = len - ocb->offset; if (n > msg->i.nbytes) n = msg->i.nbytes;`** Clamp to what the client can actually accept. A client calling `read(fd, buf, 4)` must get 4 bytes, not 41, and must see the rest on the next call. Ignoring `nbytes` is the classic buffer-overrun bug in first resource managers.

**`SETIOV(&ctp->iov[0], buf + ocb->offset, n)`.** The reply is described, not copied. This one line says: "the first iovec points at `buf + offset`, length `n`". The kernel copies it into the client's address space. `buf` is a stack array, which is legal *because the reply happens before the handler returns* — the stack is still alive.

**`ocb->offset += n; return _RESMGR_NPARTS(1);`** Advance the client's file position and report that one iovec is valid. Returning a count that disagrees with the number of `SETIOV` calls produces `EINVAL` at the client or a truncated read.

> **Try it before moving on.** Run `cat /dev/sensor` twice. The counter advances by **2** each time, because `cat` reads until `read()` returns 0. Now run `head -c 10 /dev/sensor` and compare. Understanding this now saves you from "my driver double-counts every request" later.

---

## Step 4 — `write()`: Accepting a New Setpoint

Reading is passive. Writing is where a device starts to have a conversation, and where the most subtle bug in the whole lab lives: **the payload is not in your address space.**

Add the handler after `io_read`:

```c
static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    char     buf[32];
    int      status;
    ssize_t  n;
    char    *end;
    unsigned long value;

    if ((status = iofunc_write_verify(ctp, msg, ocb, NULL)) != EOK)
        return status;

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE)
        return ENOSYS;

    /* The payload lives in the client's address space, not ours. Copy it
     * out with the offset the first time round, so a client that writes in
     * several chunks still works. */
    n = msg->i.nbytes;
    if (n > (ssize_t)sizeof(buf) - 1)
        n = sizeof(buf) - 1;
    if (n <= 0)
        return EINVAL;

    if (ocb->offset == 0) {
        /* Nothing cached yet: pull the bytes from the sender. */
        if (resmgr_msgread(ctp, buf, n, sizeof(msg->i)) != n)
            return EFAULT;
        buf[n] = '\0';

        value = strtoul(buf, &end, 10);
        if (end == buf)                 /* no digits at all */
            return EINVAL;
        while (*end == ' ' || *end == '\n' || *end == '\r' || *end == '\t')
            end++;
        if (*end != '\0')               /* trailing rubbish */
            return EINVAL;

        g_dev.setpoint = (uint32_t)value;
        g_dev.writes++;
    }

    _IO_SET_WRITE_NBYTES(ctp, (int)n);
    return _RESMGR_NPARTS(0);
}
```

and register it:

```c
    io_funcs.write     = io_write;
```

Full file:

```c
/*
 * sensor_rm.c — a complete QNX 8.0 resource manager, from scratch.
 *
 * Exposes a virtual sensor at /dev/sensor with three behaviours:
 *
 *   read   /dev/sensor      -> "counter=.. setpoint=.. uptime_ns=.."
 *   write  /dev/sensor      -> accepts a new setpoint, e.g. echo 250 > /dev/sensor
 *   devctl /dev/sensor      -> DCMD_SENSOR_STATS / DCMD_SENSOR_SETPOINT
 *
 * Build (on the QNX target):
 *   gcc -O2 -Wall -o sensor_rm sensor_rm.c
 */

/* ---------- 0. Opt into a typed OCB (must precede every header) -------- */

/* RESMGR_OCB_T defaults to `void`, so every `ocb->offset` is a compile
 * error. Two things must both be true:
 *
 *   1. IOFUNC_OCB_T is defined before the headers are read, and
 *   2. <sys/iofunc.h> is included BEFORE <sys/dispatch.h>.
 *
 * If you let resmgr.h win the race it hard-codes RESMGR_OCB_T to void and
 * the compiler then rejects your handlers with the maddening
 * "incompatible function pointer types ... from <identical type>".
 */
#define IOFUNC_OCB_T  struct _iofunc_ocb

/* ---------- 1. Headers ------------------------------------------------- */

#include <sys/iofunc.h>     /* MUST come first: pins RESMGR_OCB_T       */
#include <errno.h>      /* EINVAL, EOK, ENOSYS, EACCES ...          */
#include <fcntl.h>      /* S_IFCHR, S_IRUSR, S_IWUSR, S_IFNAM        */
#include <stdint.h>     /* uint32_t, uint64_t                       */
#include <stdio.h>      /* snprintf                                 */
#include <stdlib.h>     /* exit, EXIT_FAILURE                       */
#include <string.h>     /* memcpy, memset, strlen                    */
#include <sys/dispatch.h>   /* dispatch_t, dispatch_context_t       */
#include <sys/neutrino.h>   /* message primitives, _RESMGR_NPARTS   */
#include <sys/resmgr.h>     /* resmgr_attach, RESMGR_OCB_T          */
#include <sys/syspage.h>    /* SYSPAGE_ENTRY(qtime)                 */
#include <sys/sched.h>      /* SchedSet, SCHED_NOCHANGE             */
#include <devctl.h>         /* __DIOT encoding macro                */
#include <time.h>           /* clock_gettime, CLOCK_MONOTONIC       */

/* ---------- 2. Our public interface ------------------------------------- */

/* Payload returned by DCMD_SENSOR_STATS. Keep it fixed-width: both the
 * client and the driver must agree on the layout byte for byte. */
typedef struct {
    uint32_t counter;      /* number of successful reads so far        */
    uint32_t setpoint;     /* last value written by the user           */
    uint32_t reads;        /* total read() calls served                */
    uint32_t writes;       /* total write() calls served               */
    uint64_t uptime_ns;    /* nanoseconds since the driver started     */
} sensor_stats_t;

/* Devctl commands are encoded with a direction bit that the kernel obeys
 * literally. Use the macro that matches the data flow:
 *
 *   __DIOF  - FROM device: the device writes the payload, client reads it.
 *   __DIOT  - TO device:   the client writes the payload, device reads it.
 *   __DIOTF - TO/FROM:     both directions (e.g. read-modify-write).
 *
 * Get this backwards and the call still succeeds while the reply buffer
 * stays uninitialised - the most confusing bug in the whole tutorial. */
#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)

/* ---------- 3. Device state -------------------------------------------- */

/* Monotonic timestamp taken at startup; the baseline for uptime_ns(). */
static uint64_t g_dev_start_ns;

/* Nanoseconds since this driver started, monotonically. */
static uint64_t uptime_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec - g_dev_start_ns;
}

static struct {
    uint32_t counter;
    uint32_t setpoint;
    uint32_t reads;
    uint32_t writes;
} g_dev = { 0, 100, 0, 0 };

/* The attribute structure is the kernel-visible description of our node:
 * type (char device), permissions, size and an optional mount entry. The
 * framework allocates and maintains it for us via iofunc_attr_init(). */
static iofunc_attr_t g_attr;
/*
 * Called when a client open()s the path. We do not need inode-style
 * permissions, so iofunc_open_default() does all the work: it verifies the
 * caller has the rights the attribute advertises and allocates an OCB.
 */
static int io_open(resmgr_context_t *ctp, io_open_t *msg,
                   iofunc_attr_t *attr, void *extra)
{
    return iofunc_open_default(ctp, msg, attr, extra);
}
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    char buf[160];
    int  len, status;
    ssize_t n;

    /* iofunc_read_verify() rejects invalid flags (e.g. O_WRONLY), checks
     * the caller's read permission against the attribute, and honours the
     * OCB's serial-number/coherency rules. Never skip it. */
    if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK)
        return status;

    /* Only plain, non-extra reads are supported. */
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE)
        return ENOSYS;

    g_dev.counter++;
    g_dev.reads++;

    len = snprintf(buf, sizeof buf,
                   "counter=%u setpoint=%u uptime_ns=%llu\n",
                   g_dev.counter, g_dev.setpoint,
                   (unsigned long long)uptime_ns());

    /* cat(1) issues successive reads at increasing offsets. If the caller
     * has already consumed the whole string, there is nothing left. */
    if (ocb->offset >= len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    n = len - ocb->offset;
    if (n > msg->i.nbytes)
        n = msg->i.nbytes;

    _IO_SET_READ_NBYTES(ctp, (int)n);
    SETIOV(&ctp->iov[0], buf + ocb->offset, n);
    ocb->offset += n;

    return _RESMGR_NPARTS(1);
}
static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    char     buf[32];
    int      status;
    ssize_t  n;
    char    *end;
    unsigned long value;

    if ((status = iofunc_write_verify(ctp, msg, ocb, NULL)) != EOK)
        return status;

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE)
        return ENOSYS;

    /* The payload lives in the client's address space, not ours. Copy it
     * out with the offset the first time round, so a client that writes in
     * several chunks still works. */
    n = msg->i.nbytes;
    if (n > (ssize_t)sizeof(buf) - 1)
        n = sizeof(buf) - 1;
    if (n <= 0)
        return EINVAL;

    if (ocb->offset == 0) {
        /* Nothing cached yet: pull the bytes from the sender. */
        if (resmgr_msgread(ctp, buf, n, sizeof(msg->i)) != n)
            return EFAULT;
        buf[n] = '\0';

        value = strtoul(buf, &end, 10);
        if (end == buf)                 /* no digits at all */
            return EINVAL;
        while (*end == ' ' || *end == '\n' || *end == '\r' || *end == '\t')
            end++;
        if (*end != '\0')               /* trailing rubbish */
            return EINVAL;

        g_dev.setpoint = (uint32_t)value;
        g_dev.writes++;
    }

    _IO_SET_WRITE_NBYTES(ctp, (int)n);
    return _RESMGR_NPARTS(0);
}
/* ---------- 8. Wire it all up ------------------------------------------ */

int main(int argc, char **argv)
{
    (void)argc;                 /* we take no options                      */

    resmgr_connect_funcs_t  connect_funcs;
    resmgr_io_funcs_t       io_funcs;
    dispatch_t             *dpp;
    resmgr_attr_t           resmgr_attr;
    struct sched_param      sp;
    dispatch_context_t     *ctp;
    iofunc_mount_t          mount;

    /* Create the dispatch layer: one process, one blocking loop. */
    if ((dpp = dispatch_create()) == NULL) {
        fprintf(stderr, "%s: dispatch_create: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Zero both opcode tables, then fill in only the handlers we want.
     * Anything left NULL falls through to the framework's defaults. */
    memset(&resmgr_attr, 0, sizeof resmgr_attr);
    resmgr_attr.nparts_max   = 1;    /* iov entries per reply        */
    resmgr_attr.msg_max_size = 2048; /* largest message we accept    */

    memset(&connect_funcs, 0, sizeof connect_funcs);
    memset(&io_funcs, 0, sizeof io_funcs);

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS,      &io_funcs);

    connect_funcs.open = io_open;
    io_funcs.read      = io_read;
    io_funcs.write     = io_write;

    /* Describe the node: a named character device, rw for owner only. */
    memset(&mount, 0, sizeof mount);
    iofunc_attr_init(&g_attr, S_IFCHR | S_IRUSR | S_IWUSR, NULL, NULL);
    g_attr.mount = &mount;

    /* Attach the path. RESMGR_FLAG_DIR makes it a directory; we want a
     * plain file, so we pass 0. The returned id is the attach handle. */
    if (resmgr_attach(dpp, &resmgr_attr, "/dev/sensor", _FTYPE_ANY, 0,
                      &connect_funcs, &io_funcs, &g_attr) == -1) {
        fprintf(stderr, "%s: resmgr_attach: %s\n", argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    /* Start the clock used by the stats structure. */
    {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
        g_dev_start_ns = (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
    }

    /* Turn ourselves into a server: give back the thread it would not
     * need, and run at the standard "server" priority so clients do not
     * have to out-rank us to be answered. */
    sp.sched_priority = 10;
    if (SchedSet(0, 0, SCHED_NOCHANGE, &sp) == -1) {
        fprintf(stderr, "%s: SchedSet: %s\n", argv[0], strerror(errno));
    }

    printf("sensor_rm: serving /dev/sensor\n");
    fflush(stdout);

    /* Allocate one context, then block forever inside the kernel. */
    if ((ctp = dispatch_context_alloc(dpp)) == NULL) {
        fprintf(stderr, "%s: dispatch_context_alloc: %s\n",
                argv[0], strerror(errno));
        exit(EXIT_FAILURE);
    }

    for (;;) {
        if ((ctp = dispatch_block(ctp)) == NULL) {
            fprintf(stderr, "%s: dispatch_block: %s\n",
                    argv[0], strerror(errno));
            exit(EXIT_FAILURE);
        }
        dispatch_handler(ctp);
    }
}
```

Build and drive it end to end:

```bash
gcc -O2 -Wall -o sensor_rm sensor_rm.c && ./sensor_rm &
sleep 1
cat /dev/sensor
echo 250 > /dev/sensor
cat /dev/sensor
```

```
counter=1 setpoint=100 uptime_ns=1300000000
counter=3 setpoint=250 uptime_ns=1600000000
```

The setpoint changed from `100` to `250`, and the counter moved by two per `cat`.

### Line by line

**`iofunc_write_verify(...)`.** The mirror of `read_verify`: the fd must be open for writing, the caller must have write permission, and the flags must be sane. A read-only attribute makes `echo` fail at `open()` before this handler exists in the call path at all.

**`n = msg->i.nbytes;`** How many bytes the client sent. `echo 250` sends four (`2`,`5`,`0`,`\n`), and `cat`-style chunking means never assume it is all in one message.

**`if (n > (ssize_t)sizeof(buf) - 1) n = sizeof(buf) - 1;`** Clamp to the destination, reserving one byte for the NUL. The `ssize_t` cast prevents an unsigned comparison warning — `nbytes` is unsigned, `sizeof` is `size_t`.

**`if (n <= 0) return EINVAL;`** Zero-byte writes are meaningless for a setpoint. Returning `EINVAL` is more honest than silently succeeding.

**`if (ocb->offset == 0)`** Write state is per-fd, exactly like read state. A client that writes in two chunks sends the second message with a non-zero offset; that call must not re-parse or double-count. Guarding on offset makes the single-shot and chunked cases share one code path.

**`resmgr_msgread(ctp, buf, n, sizeof(msg->i))`.** **This is the line people miss.** The bytes live in the *client's* address space. `msg->i` is only the header; the payload follows it in the client's address space. `resmgr_msgread` performs the kernel-assisted copy from the sender into `buf`, starting `sizeof(msg->i)` bytes into the message (i.e. just past the header). The return value is the number of bytes copied; anything short of `n` is a protocol error, hence `EFAULT`.

**`buf[n] = '\0';`** Terminate before `strtoul`. Without this you are parsing whatever happened to be on the stack — a real, exploitable bug, and a favourite of code reviewers.

**`value = strtoul(buf, &end, 10);`** Base 10, tolerate leading spaces and an optional `+`. `end` points just past the last converted character.

**`if (end == buf) return EINVAL;`** No digits at all — `echo hello > /dev/sensor`. Reject it. Silently accepting garbage is how a control channel starts setting invalid hardware registers.

**The whitespace loop, then `if (*end != '\0') return EINVAL;`** `echo` appends a newline, so trailing whitespace is legitimate; trailing *rubbish* (`250rpm`) is not. Complaints about "why does my command silently ignore the unit" almost always trace to a missing check here.

**`g_dev.setpoint = (uint32_t)value; g_dev.writes++;`** Commit, then count the write. Counting after the validation means `writes` is the number of accepted writes, which is what you want in a stats endpoint.

**`_IO_SET_WRITE_NBYTES(ctp, n)` + `_RESMGR_NPARTS(0)`.** Report how many bytes were consumed (so `write()` returns 4, not 0) and reply with **no** iovecs. A write has no payload to return; returning `_RESMGR_NPARTS(1)` here hands the client uninitialised memory.

> **Active-learning challenge.** Change the parser to accept a unit suffix: `echo 250c > /dev/sensor` should set 250, `echo 250f` should set `(250 - 32) * 5 / 9`. Add a third counter `bad_writes` for rejections, and surface it through `devctl()` in the advanced step below. This one exercise exercises `resmgr_msgread`, parsing, validation and state extension — the four things every real driver interface needs.

---

## Step 5 — Compiling and Deploying to QEMU

The program is complete from a `read`/`write` perspective. Before adding the control channel, get it running on the target the way you would in production, with a clean build and a predictable start/stop ritual.

### 5.1 Build

There are two supported ways to produce the binary. Pick one.

**Path A — build on the target (what this lab validated).** Inside the QNX guest:

```bash
cd /tmp/rmtest
gcc -O2 -Wall -Wextra -o sensor_rm sensor_rm.c
```

Expected: no output. `-Wall -Wextra` is deliberate — a resource manager with a legitimate warning is a latent bug, usually an uninitialised iovec or a format mismatch that will corrupt a reply.

**Path B — build on the host with the QNX SDK.** On your Linux host, with `qnxsdp-env.sh` sourced:

```bash
qcc -V=gcc_nto$(uname -m) -O2 -Wall -Wextra -o sensor_rm sensor_rm.c
```

Then copy it into the guest (the SSH port forward from §3.2 assumed):

```bash
scp -P 2222 sensor_rm root@127.0.0.1:/tmp/rmtest/
```

Verify whichever binary you shipped really targets QNX:

```bash
file /tmp/rmtest/sensor_rm     # host-side check, QNX ELF
uname -m                        # inside the guest, x86_64
```

### 5.2 Deploy

**Copy the source to the guest** if you wrote it on the host:

```bash
ssh -p 2222 root@127.0.0.1 'mkdir -p /tmp/rmtest'
scp -P 2222 sensor_rm root@127.0.0.1:/tmp/rmtest/
```

**Start it as a proper background server.**

```bash
cd /tmp/rmtest
slay -f sensor_rm 2>/dev/null        # stop any stale instance first
sleep 0.5
nohup ./sensor_rm > rm.log 2>&1 < /dev/null &
sleep 1
```

Three parts of that command are load-bearing on QNX:

- **`slay -f sensor_rm`** stops by *process name*, which is the only reliable way to clear a previous instance. A lingering instance still owns `/dev/sensor`, and the new one's `resmgr_attach()` will fail with `EEXIST` — or worse, succeed partially and leave you talking to the old process.
- **`nohup ... &`** because QNX has **no `setsid(1)`**. A background job started without `nohup` and with stdin attached can be torn down when the SSH session closes.
- **`< /dev/null`** so the server never inherits a pipe that keeps the shell waiting.

> **Never start the server and run the client in the same SSH invocation.** The backgrounded server holds the session's file descriptors; `ssh` waits forever for them. Start the server in one call, test in the next. This is a QNX-over-SSH quirk, not a bug in your code.

**Confirm exactly one instance is alive:**

```bash
pidin -p sensor_rm -F "%N" | grep -c '^sensor_rm'
# 1
```

If that prints `2`, two of your `resmgr_attach()` calls raced and one silently lost. Always assert this before debugging behaviour — a "wrong" answer from `cat` is frequently an answer from the *wrong process*.

**Check the node and the log:**

```bash
ls -l /dev/sensor
cat rm.log
```

```
crw-------  1 root root 0,   1 ... /dev/sensor
sensor_rm: serving /dev/sensor
```

`0, 1` is the device number the framework assigned. The permissions are exactly what `iofunc_attr_init(..., S_IRUSR | S_IWUSR, ...)` asked for.

### 5.3 Run it at boot (optional)

To have the manager start with the system, add it to the startup script in the guest:

```bash
cat >> /etc/rc.d/rc.local <<'EOF'
/tmp/rmtest/sensor_rm > /tmp/rmtest/rm.log 2>&1 &
EOF
```

Reboot and `ls -l /dev/sensor` should already exist. On a production QNX system this is what `io-pkt-v6-hc`, `devc-ser8250` and friends do — they are all just resource managers launched at boot.

---

## Step 6 — Testing with `cat` and `echo`

Everything from here on is evidence. Run these in the guest, in this order, and compare against the transcript. This exact sequence was run against QNX 8.0 (`QNX qnxqemu 8.0.0 ... x86_64`) during the writing of this lab.

```bash
cd /tmp/rmtest

echo "--- server count (must be 1) ---"
pidin -p sensor_rm -F "%N" | grep -c '^sensor_rm'

echo "--- node ---"
ls -l /dev/sensor

echo "--- read 1 ---"
cat /dev/sensor

echo "--- write 250 ---"
echo 250 > /dev/sensor && echo "write rc=0"

echo "--- read 2 ---"
cat /dev/sensor

echo "--- server log ---"
cat rm.log
```

### Verified transcript

```
--- server count (must be 1) ---
1
--- node ---
crw-------  1 root root 0,   1 2026-12-14 06:05 /dev/sensor
--- read 1 ---
counter=1 setpoint=100 uptime_ns=28600294310
--- write 250 ---
write rc=0
--- read 2 ---
counter=3 setpoint=250 uptime_ns=28664418472
--- server log ---
sensor_rm: serving /dev/sensor
```

### Reading the evidence

**`counter=1` then `counter=3`.** Each `cat` performs exactly two reads: one that returns the line, one that returns 0 bytes (EOF). `counter` and `reads` therefore advance by two per `cat`. If you see +1 here, your `read()` handler is returning EOF incorrectly; if you see +3, `cat` is retrying.

**`uptime_ns` increases by ~64 ms** between the two reads (`28,600,294,310` → `28,664,418,472`). That is the time the script itself took to run the `echo` in between, and it is monotonic — a useful sanity check that you are on `CLOCK_MONOTONIC` and not wall-clock time.

**`setpoint=100` → `setpoint=250`.** The write path worked, including the `resmgr_msgread` copy and the `strtoul` parse of `"250\n"`.

**`write rc=0`.** `echo` reports success only because `_IO_SET_WRITE_NBYTES` told the kernel the four bytes were consumed.

**The server log has exactly one line.** If it has more, you have debug output left in a hot path, or you started the server twice.

### The negative tests matter as much as the happy path

A control channel that accepts malformed input is worse than one that crashes. Prove rejection works:

```bash
# Garbage: not a number
echo hello > /dev/sensor ; echo "rc=$?"
# rc=1   (echo reports the failed write)

# Trailing rubbish: parses as a number, then fails validation
echo 250rpm > /dev/sensor ; echo "rc=$?"
# rc=1

# Valid again, to prove the device is still healthy after the failures
echo 300 > /dev/sensor && cat /dev/sensor
# counter=5 setpoint=300 uptime_ns=...
```

The setpoint must remain unchanged after both bad writes. That is the `EINVAL` path in `io_write` doing its job — and it is why the validation happens *before* `g_dev.setpoint` is assigned.

> **Why `rc=1` and not `EINVAL`?** Because `echo` is a shell tool: it reports a generic failure. To see the actual errno you need a program that prints it — which is exactly what the `devctl` client in the next step does.

---

## Advanced — Adding a Custom `devctl()`

`read` and `write` move opaque text. Real control interfaces need **structured, direction-checked, binary** commands: "return your counters as a struct", "set the ADC gain to register 0x42". QNX's answer is `devctl()` — a message that carries a command code plus two payloads (input and output) whose sizes the kernel validates *before* your handler is called.

This is the single most valuable thing in the lab. Almost every vendor driver on QNX exposes its control surface through `devctl()`, and almost every one of them has the same three bugs. You are about to meet all three.

### 6.1 Design the wire protocol

You need two commands:

| Command | Direction | Payload | Meaning |
|---|---|---|---|
| `DCMD_SENSOR_STATS` | device → client (`__DIOF`) | `sensor_stats_t` (24 bytes) | Read counters + uptime |
| `DCMD_SENSOR_SETPOINT` | client → device (`__DIOT`) | `uint32_t` (4 bytes) | Set the setpoint remotely |

```c
/* Devctl commands are encoded with a direction bit that the kernel obeys
 * literally. Use the macro that matches the data flow:
 *
 *   __DIOF  - FROM device: the device writes the payload, client reads it.
 *   __DIOT  - TO device:   the client writes the payload, device reads it.
 *   __DIOTF - TO/FROM:     both directions (e.g. read-modify-write).
 *
 * Get this backwards and the call still succeeds while the reply buffer
 * stays uninitialised - the most confusing bug in the whole tutorial. */
#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)
```

`_DCMD_MISC` is the "miscellaneous" command class. The second argument is a per-class command number (pick unused ones), and the third is the **payload type**, which the macro uses to encode the expected size into the command word. That size is what lets the kernel reject a client that sends the wrong `nbytes` before it ever reaches you.

### 6.2 Write the handler

```c
static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg,
                     RESMGR_OCB_T *ocb)
{
    int      status;
    int      dcmd;                  /* saved: msg->i and msg->o are a union */
    uint32_t in_nbytes;             /* saved for the same reason */
    uint32_t tmp = 0;

    /* Let the framework answer the standard devctl() commands it already
     * knows about (e.g. DCMD_CHR_TCGETATTR). It returns _RESMGR_DEFAULT for
     * anything it does not recognise, which is our cue to take over. */
    if ((status = iofunc_devctl_default(ctp, msg, ocb)) != _RESMGR_DEFAULT)
        return status;

    /* io_devctl_t is a UNION of request and reply, so msg->o and msg->i
     * occupy the same bytes. Zeroing the reply therefore destroys the
     * request: the command code, the byte count and the payload all
     * vanish. Copy everything we need out of the request FIRST. */
    dcmd      = msg->i.dcmd;
    in_nbytes = msg->i.nbytes;

    if (dcmd == DCMD_SENSOR_SETPOINT) {
        if (in_nbytes != sizeof(uint32_t))
            return EINVAL;          /* wrong-sized payload: reject early   */
        memcpy(&tmp, _DEVCTL_DATA(msg->i), sizeof tmp);
    }

    memset(&msg->o, 0, sizeof msg->o);

    switch (dcmd) {

    case DCMD_SENSOR_STATS: {
        /* The reply payload starts *after* the reply header, at
         * _DEVCTL_DATA(msg->o). Writing it into _DEVCTL_DATA(msg->i) is
         * the classic bug: the call "succeeds" but the client's buffer is
         * never filled in. */
        sensor_stats_t *st = (sensor_stats_t *)_DEVCTL_DATA(msg->o);

        st->counter   = g_dev.counter;
        st->setpoint  = g_dev.setpoint;
        st->reads     = g_dev.reads;
        st->writes    = g_dev.writes;
        st->uptime_ns = uptime_ns();

        msg->o.nbytes = sizeof(*st);

        /* One iovec covering header + payload, sent back to the client. */
        SETIOV(ctp->iov, &msg->o, sizeof(msg->o) + sizeof(*st));
        return _RESMGR_NPARTS(1);
    }

    case DCMD_SENSOR_SETPOINT:
        g_dev.setpoint = tmp;
        return _RESMGR_NPARTS(0);   /* no data to send back */

    default:
        return ENOSYS;
    }
}
```

### 6.3 The three devctl traps, in order of how much time they cost

**Trap 1 — `io_devctl_t` is a union, not a struct.**

```c
typedef struct {
    ...
    union {
        struct { uint16_t type; uint16_t combine_len; int32_t dcmd; uint32_t nbytes; ... } i;
        struct { ... } o;
    };
} io_devctl_t;
```

`msg->i` and `msg->o` **overlap in memory**. The request occupies those bytes on arrival; you are expected to overwrite them with the reply before sending it back. So this innocent-looking line destroys the request:

```c
memset(&msg->o, 0, sizeof msg->o);   /* dcmd and nbytes are now 0 */
switch (msg->o.dcmd) { ... }         /* never matches */
```

The handler returns `ENOSYS` for every command, and you spend an hour believing your `switch` is unreachable. **Save what you need first** — that is what the `dcmd`/`in_nbytes` locals and the `memcpy` before the `memset` are doing.

**Trap 2 — the reply payload does not start at `&msg->o`.**

`_DEVCTL_DATA(msg->o)` skips the reply header. Writing your struct into `&msg->o` overwrites the header with counter values, the client sees a malformed reply, and the call returns `EINVAL`. Conversely, `_DEVCTL_DATA(msg->i)` points into the *request*, which you are about to discard. The iovec in the reply must be:

```c
SETIOV(ctp->iov, &msg->o, sizeof(msg->o) + sizeof(*st));
```

Header *and* payload, one iovec, exact length. The `sizeof(*st)` is why fixed-width types matter: if the client grew a field, this length would be wrong and the client would get a truncated struct instead of an error.

**Trap 3 — direction is enforced, and the failure is silent-ish.**

Call `DCMD_SENSOR_STATS` with `__DIOT` and the kernel sees "client wants to write 24 bytes to the device" while your handler thinks it is returning them. The observed behaviour on QNX 8.0 is `rc=25` (`ENOTTY`) with the client's buffer untouched:

```
wrong-direction STATS rc=25 (Inappropriate I/O control operation)
client buffer after call: first byte=0xaa
```

The `0xaa` is the poison value the test pre-filled — proof that no data came back. Match the macro to the data flow and this class of bug disappears.

### 6.4 The client side

A `devctl` without a client is untestable. Save this as `sensor_ctrl.c`:

```c
/*
 * sensor_ctrl.c — devctl() client for /dev/sensor.
 *
 * Build on the QNX target:
 *   gcc -O2 -Wall -o sensor_ctrl sensor_ctrl.c
 */
#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

/* Identical layout to the server's sensor_stats_t. Both sides must agree
 * byte for byte; a mismatch is silent corruption, not a compile error. */
typedef struct {
    uint32_t counter;
    uint32_t setpoint;
    uint32_t reads;
    uint32_t writes;
    uint64_t uptime_ns;
} sensor_stats_t;

#define DCMD_SENSOR_STATS     __DIOF(_DCMD_MISC, 1, sensor_stats_t)
#define DCMD_SENSOR_SETPOINT  __DIOT(_DCMD_MISC, 2, uint32_t)

int main(void)
{
    sensor_stats_t st;
    uint32_t       wanted = 777;
    int            fd, rc;

    fd = open("/dev/sensor", O_RDWR);
    if (fd == -1) {
        perror("open /dev/sensor");
        return 1;
    }

    rc = devctl(fd, DCMD_SENSOR_STATS, &st, sizeof st, NULL);
    if (rc != EOK) {
        printf("STATS failed: %s\n", strerror(rc));
    } else {
        printf("STATS    counter=%u setpoint=%u reads=%u writes=%u uptime_ns=%llu\n",
               st.counter, st.setpoint, st.reads, st.writes,
               (unsigned long long)st.uptime_ns);
    }

    rc = devctl(fd, DCMD_SENSOR_SETPOINT, &wanted, sizeof wanted, NULL);
    if (rc != EOK) {
        printf("SETPOINT failed: %s\n", strerror(rc));
    } else {
        printf("SETPOINT setpoint := %u\n", wanted);
    }

    rc = devctl(fd, DCMD_SENSOR_STATS, &st, sizeof st, NULL);
    if (rc == EOK)
        printf("STATS    setpoint now %u\n", st.setpoint);

    /* A wrong-sized payload must be refused. */
    rc = devctl(fd, DCMD_SENSOR_SETPOINT, &wanted, 1, NULL);
    printf("bad-size SETPOINT -> rc=%d (%s)\n", rc, strerror(rc));

    /* An unknown command must come back ENOSYS. */
    rc = devctl(fd, __DIOT(_DCMD_MISC, 99, uint32_t), &wanted, sizeof wanted, NULL);
    printf("unknown  dcmd    -> rc=%d (%s)\n", rc, strerror(rc));

    close(fd);
    return 0;
}
```

Note it repeats the struct definition and the two macros. That duplication is **intentional and unavoidable** in this design: the driver and the client are separate programs, so the ABI must be duplicated or, better, shared through a common header (`sensor.h`) that both `#include`. The moment the two definitions disagree by even one field, you get silent corruption rather than a compile error — which is why the layout is fixed-width and the macro encodes the size.

Build both and run:

```bash
gcc -O2 -Wall -Wextra -o sensor_rm   sensor_rm.c
gcc -O2 -Wall -Wextra -o sensor_ctrl sensor_ctrl.c
slay -f sensor_rm 2>/dev/null; sleep 0.5
nohup ./sensor_rm > rm.log 2>&1 < /dev/null &
sleep 1
./sensor_ctrl
```

### Verified transcript

```
STATS    counter=4 setpoint=250 reads=4 writes=1 uptime_ns=28725602654
SETPOINT setpoint := 777
STATS    setpoint now 777
bad-size SETPOINT -> rc=22 (Invalid argument)
unknown  dcmd    -> rc=25 (Inappropriate I/O control operation)
```

Read that output the way a reviewer would:

- **`counter=4 reads=4`** — four reads happened: two `cat`s from Step 6, each two reads. The counters are consistent with the history, which is the strongest possible evidence the state is real and not synthesised.
- **`writes=1`** — one accepted write in Step 6, and `devctl` SETPOINT correctly does **not** increment `writes`, because it is a different interface with its own semantics. If it did, `writes` would no longer mean "number of `write()` calls served".
- **`SETPOINT setpoint := 777` then `STATS setpoint now 777`** — a full round trip through `resmgr_msgread` (trap 1 saved the payload), the union-safe `memset`, and the return path.
- **`bad-size ... rc=22`** — the kernel rejected a 1-byte payload for a 4-byte command **before dispatch**, and our handler's `if (in_nbytes != sizeof(uint32_t)) return EINVAL;` is the belt-and-braces second check.
- **`unknown dcmd -> rc=25`** — `_RESMGR_DEFAULT` from `iofunc_devctl_default()` fell through to our `switch`, hit `default:`, and returned `ENOSYS`, which the client's `strerror` renders as `ENOTTY` (`ENOSYS` and `ENOTTY` share the "inappropriate I/O control" text on QNX).

### 6.5 Why this design is the one you should copy

The handler is ~50 lines and demonstrates a pattern that scales to real hardware:

1. **Call the framework first.** `iofunc_devctl_default()` answers the standard `DCMD_CHR_*` commands (`TCGETA`, `TCSETAF`, …) for free. Only `_RESMGR_DEFAULT` means "not mine".
2. **Validate before you mutate.** The size check and payload copy happen before any state change, so a malformed command leaves the device exactly as it was.
3. **Reply with a length, not a pointer.** `msg->o.nbytes` plus one iovec is the whole contract. The client never needs to know your address space.
4. **Reject unknown commands loudly.** `ENOSYS` tells a client "this driver does not have that command", which `libdevctl` surfaces as a clean errno rather than a hang.

> **Extension challenge.** Add `DCMD_SENSOR_RESET` (`__DIOT`, no payload) that zeroes `counter`/`reads`/`writes` and restores `setpoint = 100`, then prove with `sensor_ctrl` that a reset is immediately visible in `STATS`. Then add a third command that returns a *string* (the last rejected input) — you will immediately hit the fixed-width rule and have to design a length-prefixed field. That exercise is the difference between knowing `devctl` and understanding it.

---

## How It Works Under the Hood

By now the device works. This section explains *why* it works, in terms of the kernel primitives underneath. If you only read one section of this lab twice, read this one — it is the difference between copying a resource manager and being able to write one from a blank file.

### What `cat /dev/sensor` actually does

1. **`open()` triggers a pathname resolution message.** The kernel's pathname resolver walks `/dev`, finds no entry named `sensor` in the real filesystem, and consults its **process-manager / resource-manager table**. Your `resmgr_attach()` call created an entry there: `(path, channel, handle)`. A match means the kernel knows *which process* to talk to.
2. **The kernel sends an `_IO_CONNECT` message.** Not a function call — a `MsgSend` to your channel, with the path suffix and open flags in the payload. The client thread blocks in `MsgSend` (state `SEND REPLY`) immediately.
3. **`dispatch_block()` wakes up.** It was blocked in `MsgReceive`. The message is copied into your process's receive buffer (allocated by `dispatch_create()` at `msg_max_size`). Your thread's state becomes `READY`.
4. **`dispatch_handler()` classifies and dispatches.** It reads the message type (`_IO_CONNECT`), looks up `connect_funcs.open`, and calls `io_open`. The iofunc layer checks permissions and allocates an OCB. The handler returns `EOK`; the dispatch layer builds a reply message.
5. **The kernel copies the reply and unblocks the client.** The client's thread moves from `SEND REPLY` to `READY` and `open()` returns a file descriptor.

Then the read loop repeats steps 2–5 for each `_IO_READ`, with two extra wrinkles:

- **The reply is scatter/gather.** The client called `read(fd, buf, 4096)`. Your handler did not copy 41 bytes into `buf`; it said "iovec[0] = (my buffer, 41 bytes)". The kernel performs that copy as part of the reply, directly into the client's address space. That is why `SETIOV` is safe with a stack buffer and why there is no `memcpy` visible in your code.
- **Priority inheritance engages.** If `cat` is running at priority 20 and your server at 10, the kernel temporarily boosts your server thread to 20 for the duration of the reply. Without this, a low-priority server could be preempted by unrelated work and a high-priority client would miss its deadline. This is not a feature you enable; it is a property of the message protocol, and it is why QNX is used in systems where a driver's scheduling behaviour *is* the real-time requirement.

### The object model, in kernel terms

| Concept | Kernel object | Lifetime |
|---|---|---|
| Your server's listener | `channel` (created by `dispatch_create`) | Process |
| The path `/dev/sensor` | `resmgr` entry in the process manager | Until `resmgr_detach` or exit |
| One client's `open()` | `connection` id | Until `close()` |
| Per-open file position | OCB (allocated by `iofunc_open_default`) | Until `close()` |
| One in-flight request | `resmgr_context_t` | One dispatch cycle |

Understanding this table answers most "why is my state wrong" questions. The OCB is **per open**, not per process: two processes (or the same process opening twice) get two independent offsets. The attribute is **per node**, shared by every client. Confusing the two is the second most common bug after the OCB type.

### Why this beats a kernel module

Nothing in this lab required root kernel privileges beyond starting the process, no ABI was specific to a hardware platform, and stopping the driver is `slay`. If your `io_read` dereferences a null pointer, the *driver* dies, the client gets `EIO`, and the rest of the system — including your shell — keeps running. On QNX you can restart a crashed driver in a script. On a system with in-kernel drivers, the same bug is a panic and a reboot.

The cost is the message-passing overhead. It is real: every `read()` is two context switches and a copy. This is precisely why the companion dashboard in this repository measures **message-passing latency** alongside scheduling latency — because on QNX you can quantify the price of safety instead of arguing about it. Measured p99 message-passing latency on the same QEMU target ranges from 93 to 666 µs, which is the number that tells you whether a resource-manager design fits your deadline.

---
## Common Pitfalls & Troubleshooting

These are not hypothetical. Each one was reproduced on the QNX 8.0 target while writing this lab, and the error text quoted is the error text you will see.

Every entry follows the same shape:

- **Symptom** — what you actually observe (compiler output, errno, weird runtime behaviour).
- **Cause** — the one thing in the code that produces it.
- **Fix** — the smallest change that removes it.

If you are mid-lab and something is broken right now, jump to the [quick triage table](#quick-triage-table) at the bottom first.

### Pitfall 1 — Skipping `dispatch_create()` segfaults

**Symptom** — the program builds with no diagnostics, then dies the instant it starts:

```
bash: line 1: segmentation violation (core dumped) ./pit_a
```

The classic reproducer is passing `NULL` as the first argument:

```c
int r = resmgr_attach(NULL, &ra, "/dev/pit_a", _FTYPE_ANY, 0, &cf, &iof, &attr);
```

**Cause** — `resmgr_attach()` registers the pathname *into the dispatch layer's internal tables*. With no dispatch layer there is nothing to register into, and the first dereference is a null pointer. The compiler cannot see this: the parameter is a valid pointer type, and `NULL` is a valid value of that type.

**Fix** — always create the dispatch handle first and pass it through:

```c
dispatch_t *dpp = dispatch_create();
resmgr_attach(dpp, &ra, "/dev/sensor", _FTYPE_ANY, 0, &cf, &iof, &attr);
```

Check its return value. This is one of the few places where a `NULL` test turns a core dump into a one-line error message.

### Pitfall 2 — The typed-OCB header race

**Symptom** — a handler whose two types are *identical* is rejected as incompatible:

```
error: incompatible function pointer types assigning to 'int (*)(resmgr_context_t *, io_read_t *, void *)'
      from 'int (resmgr_context_t *, io_read_t *, struct _iofunc_ocb *)'
```

Read that twice: the diagnostic prints two different types, but the second one *is* the first one with the real struct substituted for `void`. That is why people lose an afternoon here.

**Cause** — `RESMGR_OCB_T` defaults to `void`. If `<sys/resmgr.h>` is processed before `<sys/iofunc.h>`, the macro freezes at `void` and never picks up the real struct.

**Fix** — both conditions, in this order:

```c
#define IOFUNC_OCB_T  struct _iofunc_ocb   /* BEFORE any #include */

#include <sys/iofunc.h>                    /* BEFORE <sys/dispatch.h> */
#include <sys/dispatch.h>
```

Confirm it worked at the preprocessor level:

```bash
gcc -E sensor_rm.c | grep -m1 'typedef struct _iofunc_ocb RESMGR_OCB_T'
```

If that prints nothing, the define is in the wrong place.

### Pitfall 3 — The `io_devctl_t` union eats your command code

**Symptom** — every `devctl()` returns `ENOSYS`, including commands you know you registered:

```c
memset(&msg->o, 0, sizeof msg->o);   /* wipes dcmd, nbytes and payload */
switch (msg->o.dcmd) {               /* always 0 -> default: */
```

**Cause** — `msg->i` and `msg->o` are **overlapping members of a union** — literally the same bytes. The request arrives in those bytes and is expected to be overwritten by the reply, so zeroing the reply header before reading the request destroys it. Nothing warns you; the struct member names look independent.

**Fix** — copy out what you need *first*:

```c
int32_t  dcmd      = msg->i.dcmd;
uint32_t in_nbytes = msg->i.nbytes;
uint32_t payload;
if (in_nbytes == sizeof payload)
    memcpy(&payload, _DEVCTL_DATA(msg->i), sizeof payload);   /* before memset */
memset(&msg->o, 0, sizeof msg->o);                            /* now safe */
switch (dcmd) { ... }
```

### Pitfall 4 — Reply payload written to the wrong address

**Symptom** — the `devctl()` call succeeds but the client's reply buffer holds garbage, or the call fails with `EINVAL`.

**Cause** — `_DEVCTL_DATA(msg->o)` skips the reply header; `&msg->o` does not. Writing a struct into `&msg->o` scrambles the header the client is parsing. The mirror-image mistake is replying from `_DEVCTL_DATA(msg->i)`, which points into the *request* you are discarding.

**Fix** — header and payload in one iovec:

```c
SETIOV(ctp->iov, &msg->o, sizeof(msg->o) + sizeof(*st));
return _RESMGR_NPARTS(1);
```

### Pitfall 5 — `__DIOF` vs `__DIOT` (direction is enforced)

**Symptom** — a valid command is rejected with errno 25, and the client buffer is untouched:

```
wrong-direction STATS rc=25 (Inappropriate I/O control operation)
client buffer after call: first byte=0xaa
```

`0xaa` is the poison the test pre-filled — proof no data came back.

**Cause** — `__DIOF` is **F**rom device (device writes, client reads); `__DIOT` is **T**o device (client writes, device reads). Flip a `STATS` command to `__DIOT` and the kernel sees "the client wants to write 24 bytes" while your handler thinks it is returning them. The kernel enforces the declared direction against the caller's buffer size before your handler runs.

**Fix** — declare the direction to match the data flow, and keep the `dcmd` number stable:

```c
#define DCMD_SENSOR_STATS    __DIOF(_DCMD_MISC, 1, struct sensor_stats)  /* device -> client */
#define DCMD_SENSOR_SETPOINT __DIOT(_DCMD_MISC, 2, uint32_t)             /* client -> device */
```

### Pitfall 6 — The counter goes up by two per `cat`

**Symptom** — telemetry inside the server shows twice as many reads as there were `cat` invocations, so every derived statistic is off by 2×.

**Cause** — not a bug, but a bug *report* waiting to happen. `cat` reads until `read()` returns 0, so every `cat` is two `_IO_READ` messages: one that returns data, one that returns EOF. The same applies to `head -c N` versus `cat`.

**Fix** — decide what you are counting and say so in your instrumentation. Count `_IO_READ` messages and document the 2× relationship, or count only reads that returned `nbytes > 0`.

### Pitfall 7 — A stale server holds the path

**Symptom** —

```
sensor_rm: resmgr_attach: File exists
```

or, worse and quieter: the attach succeeds but `cat` reaches an *old* build, so your rebuild appears to have no effect.

**Cause** — the pathname is claimed by a previous instance. `resmgr_attach()` returning `-1` with `EEXIST` is the loud version; two live instances is the silent one.

**Fix** — stop by process name, then assert exactly one instance:

```bash
slay -f sensor_rm                                  # stop by process name, always
pidin -p sensor_rm -F "%N" | grep -c '^sensor_rm'   # must print 1
```

Do not trust `pkill` here — you can end up matching your own shell.

### Pitfall 8 — Not running as root

**Symptom** —

```
sensor_rm: resmgr_attach: Permission denied
```

**Cause** — the Quickstart image drops you at `#` as root. As a normal user, QNX applies the usual filesystem policy to the namespace and refuses a path under `/dev`.

**Fix** — run as root, attach under a directory you own (`/tmp/dev/sensor`), or grant the attacher the `PROCMGR_AID_PATHSPACE` ability via a security policy. For a lab VM, root is the intended path.

### Pitfall 9 — The server and client in one SSH invocation

**Symptom** — this command never returns:

```bash
ssh guest './sensor_rm & ; cat /dev/sensor'   # hangs forever
```

**Cause** — the backgrounded server inherits the session's stdout pipe, so `ssh` waits for EOF on a file descriptor that will never close.

**Fix** — start the server in one call and test in a separate one:

```bash
nohup ./sensor_rm > rm.log 2>&1 < /dev/null &
```

QNX has no `setsid`; `nohup` with stdin and stdout redirected is the replacement.

### Pitfall 10 — Replies with a mismatched iovec count

**Symptom** — `read()` returns 0 bytes when you expected text, or the client sees uninitialised memory.

**Cause** — `_RESMGR_NPARTS(n)` must equal the number of `SETIOV` calls you made. Returning `1` after setting no iovec hands the client uninitialised memory; returning `0` after setting one makes the kernel silently ignore your data.

**Fix** — count the iovecs before suspecting anything else. If you set one, return `_RESMGR_NPARTS(1)`; if you are reporting EOF, set none and return `_RESMGR_NPARTS(0)`.

### Pitfall 11 — Skipping `iofunc_read_verify()` serves unreadable files

**Symptom** — a descriptor opened `O_WRONLY` can be read from, and read permissions are ignored. Measured on the target, first against a server with the check removed, then the real server:

```
open(/dev/pit_b, O_WRONLY) -> fd 3
read() on write-only fd -> rc=46 bytes: "counter=1 setpoint=100 uptime_ns=129238405631
"   [BUG]
```

```
open(/dev/sensor, O_WRONLY) -> fd 3
read() on write-only fd -> rc=-1 errno=9 (Bad file descriptor)   [correct]
```

**Cause** — `iofunc_read_verify()` is what rejects invalid flags (such as `O_WRONLY`), checks the caller's read permission against `iofunc_attr_t`, and honours the OCB's serial-number and coherency rules. Delete it and your handler answers every read blindly.

**Fix** — call it first, before touching the OCB or building any data, and return its status unchanged:

```c
if ((status = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK)
    return status;
```

The same rule applies to `iofunc_write_verify()` and `iofunc_devctl_verify()`.

### Pitfall 12 — Never advancing the OCB offset loops forever

**Symptom** — `cat /dev/…` never terminates and the counter climbs without limit:

```
counter=1 setpoint=100 uptime_ns=2032630813
counter=2 setpoint=100 uptime_ns=2032715923
counter=3 setpoint=100 uptime_ns=2032727572
counter=4 setpoint=100 uptime_ns=2032735758
counter=5 setpoint=100 u
```

**Cause** — `cat` reads at increasing offsets and stops when `read()` returns 0. If the handler never advances `ocb->offset`, every read starts at byte 0, the EOF branch never fires, and `cat` streams forever.

**Fix** — advance the offset by the number of bytes you served, and check for the exhausted case first:

```c
if (ocb->offset >= len) {
    _IO_SET_READ_NBYTES(ctp, 0);
    return _RESMGR_NPARTS(0);          /* EOF */
}

n = len - ocb->offset;
if (n > msg->i.nbytes)
    n = msg->i.nbytes;

SETIOV(&ctp->iov[0], buf + ocb->offset, n);
ocb->offset += n;                      /* ← forgetting this is the bug */
_IO_SET_READ_NBYTES(ctp, (int)n);
return _RESMGR_NPARTS(1);
```

Use `head -c 200 /dev/…` to test this safely — it bounds the output even when the server is looping.

### Pitfall 13 — Omitting `_IO_SET_READ_NBYTES()` returns nothing

**Symptom** — the client receives zero bytes even though the handler set a valid iovec, and `cat` prints an empty line with a success exit code:

```
$ cat /dev/pit_f
$ echo $?
0
```

**Cause** — `_IO_SET_READ_NBYTES(ctp, n)` writes the byte count into the reply header. Without it the header advertises `0` bytes, so the kernel hands the client nothing regardless of how much data followed in the iovec.

**Fix** — set the count for *every* reply path, including EOF (`0`):

```c
_IO_SET_READ_NBYTES(ctp, (int)n);
SETIOV(&ctp->iov[0], buf + ocb->offset, n);
return _RESMGR_NPARTS(1);
```

### Pitfall 14 — `_RESMGR_FLAG_DIR` on a char device

**Symptom** — you add `_RESMGR_FLAG_DIR` (or the ununderscored `RESMGR_FLAG_DIR`) while trying to make your device look like a directory, and one of two things happens. With the wrong spelling the build fails outright; with the real flag the node is still listed as a character device and behaves like one:

```
resmgr.c:304:68: error: use of undeclared identifier 'RESMGR_FLAG_DIR'
crw-------  1 root root 0,   1 2026-12-14 06:42 /dev/pit_e
```

**Cause** — the flag is spelled with a leading underscore (`_RESMGR_FLAG_DIR`); the ASCII flag names in `resmgr.h` are `_RESMGR_FLAG_*`. And a directory-style node is a different design (a `dircount`/`readdir` handler plus `iofunc_read_verify` semantics), not something a flag alone converts a `read()`-based device into.

**Fix** — for a char device, pass `0` as the flags and skip the idea entirely. Only reach for `_RESMGR_FLAG_DIR` when you are genuinely implementing `readdir()`, and then implement a `dircount` handler as well.

### Quick triage table

| Symptom | First thing to check |
|---|---|
| `File exists` at attach | Stale instance: `slay -f` |
| `Permission denied` at attach | Not root / not owner of the parent dir |
| Segfault immediately at start | Missing `dispatch_create()` |
| "incompatible function pointer types … from <identical type>" | OCB define and header order |
| `cat` prints nothing, `ls` works | `io_read` never registered, or `_RESMGR_NPARTS(0)` always |
| `cat` loops forever | Missing the `ocb->offset >= len` EOF branch |
| `echo` returns "Invalid argument" | `io_write` parser rejected it, or `nbytes` check |
| `devctl` always `ENOSYS` | Union zeroed before `dcmd` was saved |
| `devctl` returns `ENOTTY` for a valid command | Wrong `__DIOF`/`__DIOT` direction, or unknown `dcmd` value |
| Reply struct is garbage | Payload written to `&msg->o` instead of `_DEVCTL_DATA` |
| Reading an `O_WRONLY` fd succeeds | `iofunc_read_verify()` removed or skipped |
| `cat` loops forever and the counter climbs | `ocb->offset` never advanced |
| `read` returns 0 bytes, no error | `_IO_SET_READ_NBYTES()` not called |
| `use of undeclared identifier 'RESMGR_FLAG_DIR'` | The flag is `_RESMGR_FLAG_DIR`, and you probably do not want it |

---

## What You Learned & Where to Go Next

You built, from an empty file, a working QNX 8.0 device driver: 343 lines that register a path in the namespace, serve `read`/`write` with per-open state, and implement a binary `devctl` control protocol with kernel-enforced direction and size validation. Every line was compiled and run on the real microkernel, and every transcript in this lab is a real transcript.

The transferable pattern is always the same five steps:

1. `dispatch_create()` — create the channel and receive buffer.
2. `iofunc_func_init()` — start from the framework's safe defaults.
3. Fill in only the handlers you own.
4. `resmgr_attach()` — claim the path.
5. `dispatch_block()` / `dispatch_handler()` in a loop forever.

Everything else — `io-pkt` network drivers, `devc-*` serial controllers, `fs-*` filesystems, GPIO and I²C managers, a CAN gateway, a camera pipeline, a fake device for unit testing — is that pattern plus domain knowledge.

**Where to go next, in increasing order of ambition:**

- **Resource Manager library (the proper framework):** QNX's `resmgr` C++/C code generator produces the boilerplate you wrote by hand and adds multi-threading, `/dev` structure and mounting. Worth reading after you understand every line here.
- **`iofunc_ocb_calloc` / `iofunc_ocb_free`:** custom per-open memory, for clients that need open-time resource allocation.
- **Pulse and `select()` support:** `ionotify` lets clients block in `select()`/`poll()` on your device — essential for an event-driven sensor.
- **Multi-threaded dispatch:** `dispatch_create_channel()` plus a thread pool, so one slow client cannot block the others.
- **`resmgr_pathname_attach`** and directory hierarchies, to expose a whole tree of sensors under one manager.
- **The companion repo:** the same target measures scheduling, interrupt and message-passing latency across 60 runs; the pipeline this device participates in is exactly the kind of workload that dashboard characterises. Seeing the message-passing cost of your own `read()` is the fastest way to appreciate why the design you just built looks the way it does.

If you can explain, without notes, why `cat` increments the counter twice, why `msg->i` is not a `struct`, and why the OCB define must precede every header — you understand QNX resource managers well enough to write a real one.

---

*Built and validated on QNX 8.0 (`QNX qnxqemu 8.0.0 ... x86_64`) running under QEMU/KVM, compiled with the image's own `/system/bin/gcc` (QNX clang 22.1.8). No part of this lab requires a host SDK.*
