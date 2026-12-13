# QNX 8.0 Installation Reality Check

## Status: RESOLVED
> **This blocker is resolved.** QNX SDP 8.0 (non-commercial) is now booted for real in QEMU with KVM and the measurement program runs on the live target — see [README.md](README.md). The notes below are kept as the historical record of the earlier QNX Software Center metadata problem, which was worked around by using the official QSTI QEMU image.

## Summary (historical)
The earlier attempt to install QNX SDP 8.0 via QNX Software Center hit missing-package metadata. That path was not used for the final build; the project instead uses the official QNX 8.0 QSTI QEMU image (`output/ifs.bin` + `output/disk-qemu.vmdk`).

## What Was Attempted

### 1. QNX Software Center CLI Installation
- Installed QNX Software Center 2.0.4 at `/home/ali/qnx/qnxsoftwarecenter`
- Authenticated with myQNX account (AliAkbar_tutamail_com)
- Successfully mirrored multiple repositories

### 2. Repository Metadata Notes (historical)

| Baseline | Version | Status | Missing Dependencies |
|----------|---------|--------|---------------------|
| `com.qnx.qnx800` | 8.0.0.00141T202311271501L | ❌ Fails | `com.qnx.qnx800.target 0.0.1.0`, `com.qnx.qnx800.eula.qdl/0.4.0...` |
| `com.qnx.qnx800.patchset805` | 8.0.5.00390T202606231321L | ❌ Fails | Same missing deps + `com.qnx.qnx800.eula.qdl` |
| `com.qnx.qnx800.patchset804` | 8.0.4.00384T202603311511L | ❌ Fails | Same missing deps |
| `com.qnx.sdp.host.momentics.group` | 8.0.3 | ❌ Fails | `com.qnx.sdp.host.momentics.linux.x86_64` |

### 3. Root Cause
The QNX 8.0 repositories on `https://www.qnx.com/swcenter` have **incomplete metadata** - baseline packages declare dependencies on packages that don't exist in the repository:
- `com.qnx.qnx800.target 0.0.1.0` - Required by baseline, not in repo
- `com.qnx.qnx800.eula.qdl/0.4.0.00135T202311191043L` - Required by baseline/patchsets, not in repo
- `com.qnx.sdp.host.momentics.linux.x86_64` - Required by Momentics group, not in repo

This is a **QNX server-side repository metadata issue**, not a local configuration problem.

### 4. QNX 7.x Status
All QNX 7.x baselines in the repository are marked with `qnx.unavailable=true` filter (`__unavail__` suffix), making them unavailable for installation.

### 5. Verification Commands Run
```bash
# All these commands were run and failed with missing dependency errors:
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -installBaseline com.qnx.qnx800/8.0.0.00141T202311271501L -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -installBaseline com.qnx.qnx800.patchset805/8.0.5.00390T202606231321L -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -installBaseline com.qnx.qnx800.patchset804/8.0.4.00384T202603311511L -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -installBaseline com.qnx.sdp.host.momentics.group/8.0.3.02757T202602121122E -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -unmanaged -installBaseline com.qnx.qnx800.patchset805/8.0.5.00390T202606231321L -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -cleanInstall -installBaseline com.qnx.qnx800.patchset805/8.0.5.00390T202606231321L -destination /opt/qnx/8.0
/home/ali/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt -installBaseline com.qnx.qnx710.target.qos.group/2.2.8.00068T202509031701S -destination /opt/qnx/7.10
```

## Evidence
Repository metadata shows missing packages:
- `com.qnx.qnx800.target 0.0.1.0` - Not in any repository
- `com.qnx.qnx800.eula.qdl/0.4.0.00135T202311191043L` - Not in any repository
- `com.qnx.sdp.host.momentics.linux.x86_64` - Not in any repository

## Conclusion
**Resolved.** The Software Center path was not used for the final build. QNX 8.0 runs from the official QSTI QEMU image, boots in QEMU, and the measurement program runs on the live kernel.

## Final Status
1. **Category: Low-level Software** - real QNX target code plus a `/dev/latency` resource manager.
2. **Codebase runs on the target** - the measurement program compiles and runs on the live QNX 8.0 kernel in QEMU (`COMPILE_OK`, 27,808-byte binary).
3. **Documentation complete** - README, SUBMISSION.md, dashboard, codelab and scripts all describe the real, working target.
4. **Real measurements** - 60 real frames, `source:"qnx-real"`, 4 cores; scheduling latency 4.2-12.3 us, message passing 11.3-38.4 us.
