# Step 2: Hello Resource Manager

## What is a Resource Manager?

In QNX, **everything is a file** — devices, IPC channels, system info, and custom services all appear in the pathname space (`/dev/`, `/proc/`, etc.). A **Resource Manager** is a userspace process that registers a pathname and handles `open()`, `read()`, `write()`, `devctl()`, etc.

This is the QNX equivalent of a Linux kernel module + device file, but **runs in userspace** with full memory protection.

## Minimal Resource Manager

Let's build the simplest possible resource manager: `/dev/hello` that returns "Hello QNX!\n" when read.

### hello.c

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <sys/iofunc.h>
#include <sys/dispatch.h>
#include <sys/resmgr.h>

/* Our device content */
static const char *hello_msg = "Hello QNX!\n";
static const size_t hello_len = 11;

/* Read handler */
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    int nbytes;
    
    /* Verify read access */
    if ((nbytes = iofunc_read_verify(ctp, msg, ocb, NULL)) != EOK) {
        return nbytes;
    }
    
    /* Check if we've already sent all data */
    if (ocb->offset >= hello_len) {
        return _RESMGR_NPARTS(0);  /* EOF */
    }
    
    /* Calculate how much to send */
    nbytes = hello_len - ocb->offset;
    if (nbytes > msg->i.nbytes) {
        nbytes = msg->i.nbytes;
    }
    
    /* Set up IOV for response */
    SETIOV(ctp->iov, hello_msg + ocb->offset, nbytes);
    ocb->offset += nbytes;
    
    return _RESMGR_NPARTS(1);
}

/* Open handler (optional - default works) */
static int io_open(resmgr_context_t *ctp, io_open_t *msg, RESMGR_HANDLE_T *handle, void *extra) {
    return iofunc_open_default(ctp, msg, handle, extra);
}

int main(int argc, char *argv[]) {
    printf("Starting Hello Resource Manager...\n");
    
    /* Create dispatch interface */
    dispatch_t *dpp = dispatch_create();
    if (!dpp) {
        perror("dispatch_create");
        return EXIT_FAILURE;
    }
    
    /* Initialize connect/io functions */
    resmgr_connect_funcs_t connect_funcs;
    resmgr_io_funcs_t io_funcs;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS, &io_funcs);
    
    io_funcs.read = io_read;
    connect_funcs.open = io_open;
    
    /* Initialize attributes */
    iofunc_attr_t attr;
    iofunc_attr_init(&attr, S_IFCHR | 0666, NULL, NULL);
    
    /* Attach to pathname space */
    resmgr_attach_t attach = {
        .path = "/dev/hello",
        .flags = _RESMGR_FLAG_BEFORE,
        .connect_funcs = &connect_funcs,
        .io_funcs = &io_funcs,
        .attr = &attr
    };
    
    if (resmgr_attach(dpp, &attach, NULL, NULL) == -1) {
        perror("resmgr_attach");
        return EXIT_FAILURE;
    }
    
    printf("Registered /dev/hello\n");
    
    /* Create thread pool */
    thread_pool_attr_t pool_attr = {
        .handle = dpp,
        .context_alloc = dispatch_context_alloc,
        .block_func = dispatch_block,
        .handler_func = dispatch_handler,
        .context_free = dispatch_context_free,
        .lo_water = 1,
        .hi_water = 2,
        .maximum = 4,
        .increment = 1
    };
    
    thread_pool_t *tpp = thread_pool_create(&pool_attr, POOL_FLAG_EXIT_SELF);
    if (!tpp) {
        perror("thread_pool_create");
        return EXIT_FAILURE;
    }
    
    /* Run event loop (blocks forever) */
    thread_pool_start(tpp);
    
    return EXIT_SUCCESS;
}
```

## Building

```bash
# Source QNX environment
source /opt/qnx/8.0/qnxsdp-env.sh

# Compile
qcc -Vgcc_ntox86_64 -o hello hello.c

# Or use Makefile
cat > Makefile << 'EOF'
CC = qcc
CFLAGS = -Vgcc_ntox86_64 -Wall -Wextra -O2
TARGET = hello

all: $(TARGET)

hello: hello.c
	$(CC) $(CFLAGS) -o $@ $<

clean:
	rm -f $(TARGET)
EOF

make
```

## Testing on QNX

```bash
# Copy to QNX target (via QEMU virtio-fs, scp, or USB)
scp hello root@qnx-target:/tmp/

# On QNX target:
# 1. Run resource manager
/tmp/hello &

# 2. Test it
cat /dev/hello
# Output: Hello QNX!

# 3. Check it's in pathname space
ls -l /dev/hello
# crw-rw-rw-  1 root  root  0, 0  Jan 1 00:00 /dev/hello

# 4. Multiple reads work
cat /dev/hello
cat /dev/hello
```

## How It Works

| Component | Purpose |
|-----------|---------|
| `dispatch_create()` | Creates dispatch interface for message handling |
| `iofunc_func_init()` | Initializes default POSIX filesystem handlers |
| `iofunc_attr_init()` | Sets file attributes (type, permissions) |
| `resmgr_attach()` | Registers pathname in process manager |
| `thread_pool_start()` | Starts multi-threaded message loop |

## Key Data Structures

```c
/* Connect functions (open, unlink, rename, etc.) */
typedef struct _resmgr_connect_funcs {
    unsigned nfuncs;
    int (*open)(resmgr_context_t *ctp, io_open_t *msg, RESMGR_HANDLE_T *handle, void *extra);
    int (*unlink)(...);
    // ...
} resmgr_connect_funcs_t;

/* I/O functions (read, write, devctl, stat, etc.) */
typedef struct _resmgr_io_funcs {
    unsigned nfuncs;
    int (*read)(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb);
    int (*write)(...);
    int (*devctl)(...);
    // ...
} resmgr_io_funcs_t;

/* Open Control Block - per-open state */
typedef struct _iofunc_ocb {
    iofunc_attr_t *attr;    // Pointer to attributes
    int32_t flags;          // Open flags (O_RDONLY, etc.)
    off64_t offset;         // Current read/write offset
    // ...
} iofunc_ocb_t;
```

## Extending: Adding Write Support

```c
static char write_buffer[256];
static size_t write_len = 0;

static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb) {
    int nbytes = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (nbytes != EOK) return nbytes;
    
    /* Read data from client */
    char *buf = malloc(msg->i.nbytes + 1);
    resmgr_msgread(ctp, buf, msg->i.nbytes, sizeof(*msg));
    buf[msg->i.nbytes] = '\0';
    
    /* Store it */
    write_len = msg->i.nbytes;
    memcpy(write_buffer, buf, write_len);
    write_buffer[write_len] = '\0';
    free(buf);
    
    /* Update offset */
    ocb->offset += msg->i.nbytes;
    
    _IO_SET_WRITE_NBYTES(ctp, msg->i.nbytes);
    return _RESMGR_NPARTS(0);
}

/* Update read to return write_buffer */
static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    if (write_len > 0) {
        if (ocb->offset >= write_len) return _RESMGR_NPARTS(0);
        int nbytes = write_len - ocb->offset;
        if (nbytes > msg->i.nbytes) nbytes = msg->i.nbytes;
        SETIOV(ctp->iov, write_buffer + ocb->offset, nbytes);
        ocb->offset += nbytes;
        return _RESMGR_NPARTS(1);
    }
    return _RESMGR_NPARTS(0);
}
```

## Common Pitfalls

| Issue | Solution |
|-------|----------|
| `resmgr_attach` fails with EEXIST | Another process owns `/dev/hello` - use `_RESMGR_FLAG_BEFORE` or `_RESMGR_FLAG_AFTER` |
| Read returns garbage | Ensure `SETIOV` points to valid memory; use `iofunc_read_verify` |
| Thread pool exits immediately | Use `POOL_FLAG_EXIT_SELF` flag |
| Permissions denied | Check `iofunc_attr_init` mode (0666 for world-readable) |

## Next Step

→ [Step 3: High-Resolution Timing with ClockCycles()](03_timing/README.md)