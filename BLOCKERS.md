# BLOCKERS.md - Active Blockers Log

## Blocker 1: QNX SDP 8.0 Download
- **Detected**: 2026-12-12T00:35:00Z
- **Type**: External dependency (account signup + email verification + captcha)
- **Severity**: HIGH - Blocks target testing
- **Status**: RESOLVED - QNX 8.0 (non-commercial) now boots in QEMU with KVM and measurements run on the live target (see README.md)
- **Workaround**: Develop all code offline; test on target when available
- **Category Impact**: Submit as "Low-level Software" (real QNX 8.0 target code and measurements)

## Blocker 2: YouTube OAuth
- **Detected**: 2026-12-12T00:35:00Z
- **Type**: External API authentication
- **Severity**: MEDIUM - Blocks auto-upload only
- **Status**: PENDING - Documented in PENDING_SETUP.md
- **Workaround**: Manual upload at submission; produce upload.sh

## Blocker 3: Python Playwright Disk Quota
- **Detected**: 2026-12-12T00:10:00Z
- **Type**: System resource limit
- **Severity**: LOW - Node.js Playwright works perfectly
- **Status**: RESOLVED - Use Node.js for all browser automation
- **Workaround**: `npx playwright` / Node.js scripts

---

## Blocker Resolution Log
*Entries added as blockers are resolved*

- **Blocker 1 RESOLVED** — QNX 8.0 (non-commercial) boots in QEMU with KVM; `/tmp/qnx_latency_measure` (27,808 bytes) runs on the target and streams 60 real frames (`source:"qnx-real"`) on 4 cores to the dashboard.

---