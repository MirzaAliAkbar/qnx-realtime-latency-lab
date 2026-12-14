# QNX SDP 8.0 Installation Status

## Current Status (as of Dec 12, 2026)

> RESOLVED: QNX 8.0 (non-commercial) now boots for real in QEMU with KVM and measurements run on the live target (see README.md). The blocker notes below are historical.

### ✅ Completed
- **QNX SDP 8.0 (non-commercial)**: booted for real in QEMU with KVM
- **Kernel banner**: `Welcome to QNX 8.0 Non-Commercial!`
- **`uname -a`**: `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64`
- **Measurement binary**: `/tmp/qnx_latency_measure` (27,808 bytes) compiles and runs on the target
- **Live data**: streams JSON frames over WebSocket to the React dashboard
- **Dataset**: 60 real frames, `source:"qnx-real"`, on 4 cores
- **YouTube OAuth**: Found at `~/.config/rbx-kit/youtube.json` (client_id, client_secret, refresh_token)
- **QNX Software Center 2.0.4**: Installed at `/home/ali/qnx/qnxsoftwarecenter`
- **myQNX Account**: Logged in as `AliAkbar_tutamail_com`
- **Repository Mirroring**: Successfully mirrored SDP 8.0 repositories
- **Local Repository Cache**: Populated at `~/.qnx/swupdate/server-cache/`

### ✅ Installation Resolved
Earlier attempts via the QNX Software Center CLI hit missing child packages in the `com.qnx.qnx800` baseline metadata at the time. QNX 8.0 (non-commercial) was subsequently booted successfully in QEMU using the official QSTI image (`output/ifs.bin` + `output/disk-qemu.vmdk`) with KVM, and the target now runs the measurement program.

### Measured on the Live Target
| Latency type | Mean |
|--------------|------|
| Scheduling | 4.2 – 12.3 µs |
| Message passing | 11.3 – 38.4 µs |

### Project Ready for Submission
The project is **code-complete and measured on the live target**:
- QNX target code written and running (`src/`)
- Dashboard and proxy working (`dashboard/`, `host/`)
- Automation scripts ready (`scripts/`)
- Documentation complete (`README.md`, `ARCHITECTURE.md`, etc.)
- Codelab published as GitHub Gist
- Demo video created
- GitHub repo public with MIT license

## Submission
- **Category**: **Low-level Software** (Primary)
- **Bonus**: also qualifies for the "Best use of QNX-specific Technologies" bonus (uses MsgPass, priority inheritance, and Adaptive Partitioning)

## Next Steps
1. Add the public YouTube URL for `demo.mp4` before the deadline
2. Complete the Devpost submission
