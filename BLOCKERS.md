# BLOCKERS.md - Active Blockers Log

## Blocker 1: QNX SDP 8.0 Download
- **Detected**: 2026-12-12T00:35:00Z
- **Type**: External dependency (account signup + email verification + captcha)
- **Severity**: HIGH - Blocks target testing
- **Status**: PENDING - Documented in PENDING_SETUP.md with fix script
- **Workaround**: Develop all code offline; test on target when available
- **Category Impact**: If unresolved, submit as "Developer Tooling & Host Tools" category (host tool that builds/tests/analyzes QNX software)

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

---