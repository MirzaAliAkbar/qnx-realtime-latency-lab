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
