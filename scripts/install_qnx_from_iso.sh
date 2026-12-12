#!/bin/bash
# Install QNX SDP 8.0 from downloaded ISO

set -e

ISO_PATH="$HOME/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso"
INSTALL_DIR="/opt/qnx/8.0"
MOUNT_POINT="/mnt/qnx_iso"

if [ ! -f "$ISO_PATH" ]; then
    echo "ERROR: ISO not found at $ISO_PATH"
    echo "Please download QNX SDP 8.0 ISO first (see qnx_sdp/MANUAL_DOWNLOAD.md)"
    exit 1
fi

echo "=== Installing QNX SDP 8.0 from ISO ==="
echo "ISO: $ISO_PATH"
echo "Target: $INSTALL_DIR"

# Create mount point
sudo mkdir -p "$MOUNT_POINT"

# Mount ISO
echo "Mounting ISO..."
sudo mount -o loop,ro "$ISO_PATH" "$MOUNT_POINT"

# Run installer (typically a .run file or setup script inside)
echo "Exploring ISO contents..."
ls -la "$MOUNT_POINT"

# Find and run installer
INSTALLER=$(find "$MOUNT_POINT" -name "*.run" -o -name "install*" -o -name "setup*" | head -1)
if [ -z "$INSTALLER" ]; then
    echo "No installer found. Checking for RPM/deb packages..."
    find "$MOUNT_POINT" -name "*.rpm" -o -name "*.deb" | head -20
    echo "Manual installation may be required."
else
    echo "Found installer: $INSTALLER"
    echo "Running installer (this may take several minutes)..."
    sudo "$INSTALLER" --prefix "$INSTALL_DIR" --accept-license 2>&1 | tee "$HOME/qnx-hackathon/qnx_sdp/install.log"
fi

# Unmount
sudo umount "$MOUNT_POINT"

# Verify
if [ -f "$INSTALL_DIR/qnxsdp-env.sh" ]; then
    echo "=== Installation successful ==="
    source "$INSTALL_DIR/qnxsdp-env.sh"
    echo "QNX_HOST: $QNX_HOST"
    echo "QNX_TARGET: $QNX_TARGET"
    qcc -V
else
    echo "=== Installation may have issues ==="
    echo "Check $HOME/qnx-hackathon/qnx_sdp/install.log"
    echo "Expected: $INSTALL_DIR/qnxsdp-env.sh"
fi