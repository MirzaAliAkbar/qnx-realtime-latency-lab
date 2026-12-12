# Step 1: Prerequisites & Setup

## Installing QNX SDP 8.0

### Option 1: QNX Everywhere Free Tier (Recommended)

1. Go to [qnx.com/everywhere](https://www.qnx.com/products/qnx-everywhere/)
2. Click **"Get Started Free"**
3. Create a QNX account (or sign in)
4. Download: **QNX Software Development Platform 8.0 for Linux x86_64** (ISO)
5. Save as `~/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso`

### Option 2: Direct Install (If you have credentials)

```bash
# Set your download URL and token
export QNX_DOWNLOAD_URL="https://download.qnx.com/.../qnxsdp-8.0-linux-x86_64.iso"
export QNX_DOWNLOAD_TOKEN="your-token"

# Download
wget --header="Authorization: Bearer $QNX_DOWNLOAD_TOKEN" \
     -O ~/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso \
     "$QNX_DOWNLOAD_URL"
```

## Installing QNX SDP 8.0

```bash
# Mount the ISO
sudo mkdir -p /mnt/qnx_iso
sudo mount -o loop,ro ~/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso /mnt/qnx_iso

# Find and run installer
ls /mnt/qnx_iso/
# Look for: qnxsdp-8.0-linux-x86_64.run or similar

sudo /mnt/qnx_iso/qnxsdp-8.0-linux-x86_64.run \
  --prefix /opt/qnx/8.0 \
  --accept-license

# Unmount
sudo umount /mnt/qnx_iso
```

## Verify Installation

```bash
# Source the environment
source /opt/qnx/8.0/qnxsdp-env.sh

# Verify compiler
qcc -V
# Should output: gcc_ntox86_64 (GCC) 11.2.1 ...

# Check target
echo $QNX_TARGET
# Should be: /opt/qnx/8.0/target/qnx8

echo $QNX_HOST
# Should be: /opt/qnx/8.0/host/linux/x86_64
```

## Install QEMU

```bash
# Ubuntu/Debian
sudo apt-get install qemu-system-x86 qemu-utils

# Arch Linux
sudo pacman -S qemu-full

# Fedora
sudo dnf install qemu-system-x86

# Verify
qemu-system-x86_64 --version
# Should be 7.0+
```

## Create QNX VM Image

```bash
# Create disk image
qemu-img create -f qcow2 qnx8.qcow2 8G

# Download QNX 8.0 bootable ISO (from QNX Everywhere)
# Or use the SDP ISO if it's bootable

# Launch VM for installation
qemu-system-x86_64 \
  -m 4G \
  -smp 4 \
  -drive file=qnx8.qcow2,format=qcow2 \
  -cdrom ~/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso \
  -boot d \
  -nographic \
  -serial mon:stdio
```

Follow the QNX installer prompts. Default options work fine.

## Post-Install Configuration

Once QNX is installed on the VM:

```bash
# In QNX, enable APS and create partitions
# Add to /etc/system/config/procnto:
#   -Paps -Paps_max_partitions=32

# Create a startup script for our latency agents
cat > /etc/rc.d/rc.local << 'EOF'
#!/bin/sh
# Auto-start latency resource manager
/opt/qnx/8.0/target/qnx8/x86_64/bin/latency_resmgr &
EOF
chmod +x /etc/rc.d/rc.local
```

## Host Machine Setup

```bash
# Install Node.js for dashboard
# Using nvm, fnm, or package manager
# Node 18+ required

# Install dashboard dependencies
cd dashboard
npm install

# Install WebSocket proxy dependencies
cd ../host
npm install
```

## Verify Everything Works

```bash
# 1. Source QNX environment
source /opt/qnx/8.0/qnxsdp-env.sh

# 2. Build the project
make CONFIG=release

# 3. Check binaries
ls -la build/release/
# Should see: latency_resmgr, latency_producer, latency_consumer, aps_stresser, msgpass_bench

# 4. Test QEMU boots
./scripts/launch_qemu.sh &
sleep 30
# Should reach login prompt

# 5. In QEMU, test resource manager
# cat /dev/latency
# Should output JSON with latency stats
```

---

## Troubleshooting

### QNX SDP Download Fails
- Ensure you're logged into QNX account
- Check email for verification link
- Try different browser or `wget` with cookies

### QEMU Won't Boot QNX
- Ensure ISO is bootable (not just installer)
- Try `-boot d -cdrom` with SDP ISO
- Check QNX Everywhere for "VM Image" download

### qcc Not Found
- Must source `/opt/qnx/8.0/qnxsdp-env.sh`
- Add to `~/.bashrc` for persistence

### Permission Denied on /dev/latency
- Resource manager must run as root
- Or adjust permissions in `iofunc_attr_init()`

---

## Next Step

→ [Step 2: Hello Resource Manager](02_hello_resmgr/README.md)