# PENDING_SETUP.md - Blockers Requiring Manual Intervention

## Blocker 1: QNX SDP 8.0 Download Requires Account Signup

**Status**: BLOCKED - Requires manual QNX account creation and email verification
**Impact**: Cannot build/test on QNX target until resolved
**Workaround**: Develop all host-side code, dashboard, codelab, docs, and QNX target code (which can be compiled later). The project can still enter as a "host tool" category if target remains blocked.

### Exact Blocker
QNX SDP 8.0 download from https://www.qnx.com/products/qnx-everywhere/ requires:
1. Creating a QNX account (free tier)
2. Email verification (captcha + email link)
3. Accepting license agreement
4. Downloading ~4-8 GB ISO file

This cannot be automated due to anti-bot measures and license acceptance.

### One-Click Fix Script (Run After Manual Download)
```bash
#!/bin/bash
# fix_qnx_download.sh - Run AFTER manually downloading the ISO
# Place the downloaded ISO at: ~/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso
# Then run this script:

set -e
ISO_PATH="$HOME/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso"
if [ ! -f "$ISO_PATH" ]; then
    echo "ERROR: ISO not found at $ISO_PATH"
    echo "Please download from https://www.qnx.com/products/qnx-everywhere/"
    exit 1
fi
cd ~/qnx-hackathon
./scripts/install_qnx_from_iso.sh
source /opt/qnx/8.0/qnxsdp-env.sh
qcc -V
echo "QNX SDP 8.0 ready!"
```

### 5-Line Manual Fallback
```bash
# 1. Go to https://www.qnx.com/products/qnx-everywhere/ in browser
# 2. Sign up / log in → Download "QNX SDP 8.0 for Linux x86_64 (ISO)"
# 3. Save as ~/qnx-hackathon/qnx_sdp/qnxsdp-8.0-linux-x86_64.iso
# 4. Run: cd ~/qnx-hackathon && ./scripts/install_qnx_from_iso.sh
# 5. Run: source /opt/qnx/8.0/qnxsdp-env.sh && qcc -V
```

### Retry Plan
- Check for ISO every 30 minutes during development
- Once downloaded, run fix script immediately
- If ISO download fails repeatedly, consider: pre-built QEMU image from QNX community, or pivot fully to host-tool category

---

## Blocker 2: YouTube Upload Requires OAuth

**Status**: BLOCKED - Requires manual Google Cloud project setup
**Impact**: Cannot auto-upload demo video
**Workaround**: Produce `demo.mp4` and `upload.sh` script; manual upload at submission time

### Fix Script (Run After OAuth Setup)
```bash
#!/bin/bash
# fix_youtube_upload.sh - Requires: Google Cloud project + OAuth credentials
# 1. Create project at https://console.cloud.google.com/
# 2. Enable YouTube Data API v3
# 3. Create OAuth 2.0 credentials (Desktop app)
# 4. Download credentials.json to ~/qnx-hackathon/youtube_credentials.json
# 5. Run this script:

cd ~/qnx-hackathon
pip3 install --break-system-packages google-auth google-auth-oauthlib google-auth-httplib2 google-api-python-client
python3 -c "
import os, pickle, google.auth.transport.requests
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

SCOPES = ['https://www.googleapis.com/auth/youtube.upload']
flow = InstalledAppFlow.from_client_secrets_file('youtube_credentials.json', SCOPES)
creds = flow.run_local_server(port=0)
with open('youtube_token.pickle', 'wb') as f: pickle.dump(creds, f)
print('Token saved. Now you can upload with upload.sh')
"
```

### Manual Fallback
```bash
# 1. Create demo.mp4 (already done by build)
# 2. Go to https://studio.youtube.com/ → Upload video manually
# 3. Copy video URL to SUBMISSION.md
```

---

## Blocker 3: Python Playwright Install (Disk Quota)

**Status**: PARTIAL - Node.js Playwright works, Python version blocked
**Impact**: Low - Use Node.js Playwright for all browser automation
**Resolution**: Use `npx playwright` or Node.js scripts instead of Python

---

## Current Pivot Strategy (DO NOT HALT)

While QNX download is pending, proceed with ALL unblocked work:

| Priority | Work Stream | Status | Files to Create |
|----------|-------------|--------|-----------------|
| 1 | **QNX Target Code** (compilable now, testable later) | 🟡 Ready to write | `src/resmgr/`, `src/agents/`, `src/common/`, `Makefile` |
| 2 | **Host Dashboard** (React + TypeScript) | 🟡 Ready to write | `dashboard/` (full React app) |
| 3 | **WebSocket Proxy** (Node.js) | 🟡 Ready to write | `host/ws_proxy.js` |
| 4 | **Codelab** (Markdown + code) | 🟡 Ready to write | `codelab/CODELAB.md` + 7 steps |
| 5 | **Documentation** (README, LICENSE, TESTING, etc.) | 🟡 Ready to write | Root docs |
| 6 | **Demo Script** (for video) | 🟡 Ready to write | `DEMO_SCRIPT.md` |
| 7 | **Measurement Harness** (bash + analysis) | 🟡 Ready to write | `scripts/measure_latency.sh` |
| 8 | **QEMU Launch Script** (template) | 🟡 Ready to write | `scripts/launch_qemu.sh` |

**Next Action**: Start writing QNX target code (resource manager + agents) - this is the core differentiator and can be developed without a running target.