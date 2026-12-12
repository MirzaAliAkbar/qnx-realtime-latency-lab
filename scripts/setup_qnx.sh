#!/bin/bash
# QNX SDP 8.0 Setup Script
# This script helps download and install QNX SDP 8.0

set -e

QNX_BASE_DIR="$HOME/qnx-hackathon/qnx_sdp"
QNX_VERSION="8.0"
INSTALL_DIR="/opt/qnx/$QNX_VERSION"

echo "=== QNX SDP 8.0 Setup ==="
echo "Base directory: $QNX_BASE_DIR"
echo "Target install: $INSTALL_DIR"

# Check if already installed
if [ -d "$INSTALL_DIR" ] && [ -f "$INSTALL_DIR/qnxsdp-env.sh" ]; then
    echo "QNX SDP 8.0 already installed at $INSTALL_DIR"
    source "$INSTALL_DIR/qnxsdp-env.sh"
    echo "QNX_HOST: $QNX_HOST"
    echo "QNX_TARGET: $QNX_TARGET"
    exit 0
fi

echo ""
echo "QNX SDP 8.0 requires a QNX account (free tier available at qnx.com/everywhere)"
echo "You need to:"
echo "1. Sign up at https://www.qnx.com/products/qnx-everywhere/"
echo "2. Download the SDP 8.0 ISO for Linux x86_64"
echo "3. Place the ISO at: $QNX_BASE_DIR/qnxsdp-8.0-linux-x86_64.iso"
echo ""
echo "Alternatively, if you have a download URL with credentials, set:"
echo "  export QNX_DOWNLOAD_URL=\"https://...\""
echo "  export QNX_DOWNLOAD_TOKEN=\"...\""
echo ""
echo "For now, creating directory structure and documenting manual steps..."

mkdir -p "$QNX_BASE_DIR"
mkdir -p "$INSTALL_DIR"

# Create a marker file with instructions
cat > "$QNX_BASE_DIR/MANUAL_DOWNLOAD.md" << 'MANUAL_EOF'
# Manual QNX SDP 8.0 Download Instructions

## Option 1: QNX Everywhere Free Tier (Recommended)
1. Go to https://www.qnx.com/products/qnx-everywhere/
2. Click "Get Started Free" or "Download"
3. Create/sign in to your QNX account
4. Download: **QNX Software Development Platform 8.0 for Linux x86_64** (ISO)
5. Save as: `~/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso`

## Option 2: Direct Download (if you have credentials)
If you have a direct download link with token:
```bash
export QNX_DOWNLOAD_URL="https://download.qnx.com/.../qnxsdp-8.0-linux-x86_64.iso"
export QNX_DOWNLOAD_TOKEN="your-token"
wget --header="Authorization: Bearer $QNX_DOWNLOAD_TOKEN" -O ~/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso "$QNX_DOWNLOAD_URL"
```

## After Download - Run Installation
```bash
cd ~/qnx-hackathon
./scripts/install_qnx_from_iso.sh
```

## Verify Installation
```bash
source /opt/qnx/8.0/qnxsdp-env.sh
qcc -V
# Should show: gcc_ntox86_64 (GCC) 11.2.1 ...
```
MANUAL_EOF

echo "Created $QNX_BASE_DIR/MANUAL_DOWNLOAD.md with instructions"
echo ""
echo "=== NEXT STEPS ==="
echo "1. Download QNX SDP 8.0 ISO per instructions above"
echo "2. Run: ./scripts/install_qnx_from_iso.sh"
echo "3. Then: source /opt/qnx/8.0/qnxsdp-env.sh"
