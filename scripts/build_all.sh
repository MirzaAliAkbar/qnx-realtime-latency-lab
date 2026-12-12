#!/bin/bash
# build_all.sh - Build everything for QNX Latency Lab
# 
# Builds:
#   1. QNX target binaries (using qcc)
#   2. Host dashboard (npm)
#   3. WebSocket proxy (npm)

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

echo "=== QNX Latency Lab - Full Build ==="
echo "Project root: $PROJECT_ROOT"
echo ""

# Check QNX environment
if [ -z "$QNX_HOST" ] || [ -z "$QNX_TARGET" ]; then
    echo "WARNING: QNX environment not sourced!"
    echo "Run: source /opt/qnx/8.0/qnxsdp-env.sh"
    echo "Attempting to source automatically..."
    if [ -f /opt/qnx/8.0/qnxsdp-env.sh ]; then
        source /opt/qnx/8.0/qnxsdp-env.sh
        echo "Sourced QNX environment"
    else
        echo "ERROR: QNX SDP 8.0 not found at /opt/qnx/8.0"
        exit 1
    fi
fi

echo "QNX_HOST: $QNX_HOST"
echo "QNX_TARGET: $QNX_TARGET"
echo "QCC: $(which qcc)"
qcc -V | head -1
echo ""

# 1. Build QNX target
echo "=== 1. Building QNX Target Binaries ==="
cd "$PROJECT_ROOT"
make clean
make CONFIG=release

echo "Built binaries:"
ls -la build/release/
echo ""

# 2. Build Dashboard
echo "=== 2. Building Dashboard ==="
cd "$PROJECT_ROOT/dashboard"
if [ ! -d node_modules ]; then
    echo "Installing dashboard dependencies..."
    npm install
fi
npm run build

echo "Dashboard built to dashboard/dist/"
echo ""

# 3. Build WebSocket Proxy
echo "=== 3. Building WebSocket Proxy ==="
cd "$PROJECT_ROOT/host"
if [ ! -d node_modules ]; then
    echo "Installing proxy dependencies..."
    npm install
fi

echo "Proxy ready (no build step needed)"
echo ""

# 4. Verify
echo "=== 4. Verification ==="
echo "QNX Target Binaries:"
for bin in latency_resmgr latency_producer latency_consumer aps_stresser msgpass_bench; do
    if [ -f "$PROJECT_ROOT/build/release/$bin" ]; then
        echo "  ✓ $bin"
        "$PROJECT_ROOT/build/release/$bin" --help 2>&1 | head -1 || true
    else
        echo "  ✗ $bin (MISSING)"
    fi
done

echo ""
echo "Dashboard: $([ -d "$PROJECT_ROOT/dashboard/dist" ] && echo "✓ Built" || echo "✗ Missing")"
echo "Proxy: $([ -f "$PROJECT_ROOT/host/ws_proxy.js" ] && echo "✓ Ready" || echo "✗ Missing")"
echo ""

echo "=== Build Complete ==="
echo ""
echo "Next steps:"
echo "  1. Copy binaries to QNX target: make install"
echo "  2. Launch QEMU: ./scripts/launch_qemu.sh"
echo "  3. Start proxy: cd host && node ws_proxy.js"
echo "  4. Start dashboard: cd dashboard && npm run dev"
echo "  5. Run measurement: ./scripts/measure_latency.sh"