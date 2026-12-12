#!/bin/bash
# launch_qemu.sh - Launch QNX 8.0 in QEMU for Latency Lab
# 
# Usage: ./launch_qemu.sh [options]
# Options:
#   --install       Run QNX installer (first time only)
#   --cores N       Number of vCPUs (default: 4)
#   --memory N      Memory in GB (default: 4)
#   --serial PORT   Serial console port (default: 1234)
#   --ssh PORT      SSH port forward (default: 2222)
#   --no-graphics   Run without graphics (default)
#   --graphics      Run with VGA display
#   --help          Show this help

set -e

# Configuration
QNX_IMAGE="$HOME/qnx8.qcow2"
QNX_ISO="$HOME/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso"
VCPUS=4
MEMORY_GB=4
SERIAL_PORT=1234
SSH_PORT=2222
GRAPHICS=false
INSTALL_MODE=false
KVM_ENABLED=true

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --install) INSTALL_MODE=true; shift ;;
        --cores) VCPUS="$2"; shift 2 ;;
        --memory) MEMORY_GB="$2"; shift 2 ;;
        --serial) SERIAL_PORT="$2"; shift 2 ;;
        --ssh) SSH_PORT="$2"; shift 2 ;;
        --graphics) GRAPHICS=true; shift ;;
        --no-graphics) GRAPHICS=false; shift ;;
        --no-kvm) KVM_ENABLED=false; shift ;;
        --help)
            grep '^#' "$0" | cut -c4-
            exit 0
            ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

# Check for KVM
if $KVM_ENABLED && [ ! -e /dev/kvm ]; then
    echo "WARNING: /dev/kvm not found, falling back to TCG (slow)"
    KVM_ENABLED=false
fi

# Create disk image if needed
if [ ! -f "$QNX_IMAGE" ]; then
    echo "Creating QNX disk image: $QNX_IMAGE (${MEMORY_GB}G)"
    qemu-img create -f qcow2 "$QNX_IMAGE" "${MEMORY_GB}G"
fi

# Check ISO exists
if [ ! -f "$QNX_ISO" ] && $INSTALL_MODE; then
    echo "ERROR: QNX ISO not found at $QNX_ISO"
    echo "Download from https://www.qnx.com/products/qnx-everywhere/"
    exit 1
fi

# Build QEMU command
QEMU_CMD=(
    qemu-system-x86_64
    -name "QNX 8.0 Latency Lab"
    -m "${MEMORY_GB}G"
    -smp "$VCPUS"
    -drive file="$QNX_IMAGE",format=qcow2,if=virtio,cache=writeback
)

# KVM acceleration
if $KVM_ENABLED; then
    QEMU_CMD+=(-enable-kvm -cpu host,+invtsc)
else
    QEMU_CMD+=(-accel tcg -cpu qemu64)
fi

# Networking
QEMU_CMD+=(
    -netdev user,id=net0,hostfwd=tcp::${SSH_PORT}-:22
    -device virtio-net-pci,netdev=net0
)

# Serial console (Unix socket)
QEMU_CMD+=(
    -chardev socket,id=char0,path=/tmp/qnx-serial,server=on,wait=off
    -device isa-serial,chardev=char0
)

# VirtIO-FS for host file sharing
QEMU_CMD+=(
    -fsdev local,id=fsdev0,path=$(pwd),security_model=none,mount_tag=host_share
    -device virtio-9p-pci,fsdev=fsdev0,mount_tag=host_share
)

# Graphics
if $GRAPHICS; then
    QEMU_CMD+=(-vga std -display gtk,gl=on)
else
    QEMU_CMD+=(-nographic)
fi

# Boot from ISO if installing
if $INSTALL_MODE; then
    QEMU_CMD+=(-cdrom "$QNX_ISO" -boot d)
fi

echo "=== Launching QNX 8.0 in QEMU ==="
echo "Image: $QNX_IMAGE"
echo "vCPUs: $VCPUS, Memory: ${MEMORY_GB}GB"
echo "Serial: nc -U /tmp/qnx-serial"
echo "SSH: ssh -p $SSH_PORT root@localhost"
echo "Host share: mount -t 9p host_share /mnt/host (in QNX)"
echo ""

if $INSTALL_MODE; then
    echo "Running QNX INSTALLER - follow on-screen prompts"
    echo "After installation, reboot and run without --install"
fi

# Execute
exec "${QEMU_CMD[@]}"