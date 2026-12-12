# Step 6: Running on QEMU

## QEMU Command Line for QNX 8.0

```bash
#!/bin/bash
# launch_qemu.sh - Launch QNX 8.0 in QEMU with our latency agents

QNX_IMAGE="$HOME/qnx8.qcow2"
QNX_ISO="$HOME/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso"

# Check if image exists
if [ ! -f "$QNX_IMAGE" ]; then
    echo "Creating QNX disk image..."
    qemu-img create -f qcow2 "$QNX_IMAGE" 8G
    
    echo "Installing QNX... (follow installer prompts)"
    qemu-system-x86_64 \
        -m 4G -smp 4 \
        -drive file="$QNX_IMAGE",format=qcow2 \
        -cdrom "$QNX_ISO" -boot d \
        -nographic -serial mon:stdio
    exit 0
fi

# Launch with our configuration
exec qemu-system-x86_64 \
    -m 4G \
    -smp 4 \
    -drive file="$QNX_IMAGE",format=qcow2,if=virtio \
    -netdev user,id=net0,hostfwd=tcp::2222-:22 \
    -device virtio-net-pci,netdev=net0 \
    -chardev socket,id=char0,path=/tmp/qnx-serial,server=on,wait=off \
    -device isa-serial,chardev=char0 \
    -fsdev local,id=fsdev0,path=$(pwd),security_model=none \
    -device virtio-9p-pci,fsdev=fsdev0,mount_tag=host_share \
    -nographic \
    -serial mon:stdio \
    -name "QNX 8.0 Latency Lab"
```

## QEMU Options Explained

| Option | Purpose |
|--------|---------|
| `-m 4G` | 4GB RAM |
| `-smp 4` | 4 vCPUs (enables SMP testing) |
| `-drive if=virtio` | VirtIO block device (fast) |
| `-netdev user` | User-mode networking with port forwarding |
| `-chardev socket` | Unix socket for serial console |
| `-fsdev local` | VirtIO-FS for host file sharing |
| `-nographic` | No graphical window (serial only) |

## Connecting to QNX

```bash
# Serial console (in another terminal)
nc -U /tmp/qnx-serial

# SSH (port 2222 forwarded)
ssh -p 2222 root@localhost

# File sharing (in QNX)
mount -t 9p host_share /mnt/host
cp /mnt/host/build/release/* /tmp/
```

## Auto-Start Resource Manager

Add to QNX `/etc/rc.d/rc.local`:

```bash
#!/bin/sh
# Start latency resource manager on boot

# Mount host share
mount -t 9p host_share /mnt/host

# Copy binaries
cp /mnt/host/build/release/latency_resmgr /tmp/
cp /mnt/host/build/release/latency_producer /tmp/
# ... etc

# Start resource manager
cd /tmp
./latency_resmgr &

echo "Latency Lab started on /dev/latency"
```

## Running the Measurement Harness

```bash
# On host, run measurement
./scripts/measure_latency.sh

# Or manually:
# 1. Start QEMU
./scripts/launch_qemu.sh &

# 2. Wait for boot (30-60s)
sleep 45

# 3. Connect via SSH
ssh -p 2222 root@localhost

# 4. In QNX, start measurement
devctl /dev/latency start

# 5. Wait for samples
sleep 10

# 6. Read results
cat /dev/latency > results.json

# 7. Stop
devctl /dev/latency stop
```

## Dashboard Connection

```bash
# On host, start WebSocket proxy
cd host
npm install
node ws_proxy.js --port 9000 --target-host localhost --target-port 2222

# In another terminal, start dashboard
cd dashboard
npm install
npm run dev

# Open http://localhost:3000
```

## Troubleshooting QEMU

| Issue | Fix |
|-------|-----|
| "KVM not available" | Enable virtualization in BIOS; use `-accel tcg` (slow) |
| Boot hangs at "Starting QNX" | Try `-cpu host` or `-cpu qemu64` |
| No network | Check `-netdev user` and port forwarding |
| VirtIO-FS not working | Ensure QEMU 7+ and `virtiofsd` on host |
| Serial console garbled | Use `nc -U /tmp/qnx-serial` not `screen` |

## Performance Tuning

```bash
# Pin QEMU threads to physical cores
taskset -c 0-3 qemu-system-x86_64 ...

# Disable mitigations for lower latency (benchmarking only)
qemu-system-x86_64 -cpu host,+invtsc,-spec-ctrl ...

# Huge pages for better memory performance
echo 1024 > /proc/sys/vm/nr_hugepages
qemu-system-x86_64 -mem-path /dev/hugepages ...
```

## Next Step

→ [Step 7: Extending - Interrupt Latency, IPC, APS](07_extend/README.md)