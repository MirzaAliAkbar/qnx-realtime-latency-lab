# Makefile for QNX Real-Time Latency Lab
# 
# Builds QNX target components using qcc (QNX GCC toolchain)
# Usage: make [TARGET=qnx] [CONFIG=release|debug]

# ========================================================================
# Configuration
# ========================================================================

# QNX SDP 8.0 toolchain (set by sourcing qnxsdp-env.sh)
QCC ?= qcc
QCC_FLAGS ?= -Vgcc_ntox86_64

# Build configuration
CONFIG ?= release
BUILD_DIR := build/$(CONFIG)

# Compiler flags
CFLAGS_COMMON := -std=c11 -Wall -Wextra -Wpedantic \
                 -D_POSIX_C_SOURCE=200809L \
                 -D_QNX_SOURCE \
                 -I./src/common \
                 -I./src/resmgr \
                 -I./src/agents

ifeq ($(CONFIG),debug)
    CFLAGS_OPT := -O0 -g3 -DDEBUG
else
    CFLAGS_OPT := -O2 -g -DNDEBUG
endif

CFLAGS := $(CFLAGS_COMMON) $(CFLAGS_OPT) $(QCC_FLAGS)
LDFLAGS := $(QCC_FLAGS)

# ========================================================================
# Source Files
# ========================================================================

COMMON_SRCS := \
    src/common/latency_names.c \
    src/common/qnx_helpers.h \
    src/common/ringbuffer.h \
    src/common/latency_types.h

RES_MGR_SRCS := \
    src/resmgr/latency_resmgr.c

AGENT_SRCS := \
    src/agents/latency_producer.c \
    src/agents/latency_consumer.c \
    src/agents/aps_stresser.c \
    src/agents/msgpass_bench.c

ALL_SRCS := $(RES_MGR_SRCS) $(AGENT_SRCS)

# Object files
RES_MGR_OBJS := $(RES_MGR_SRCS:src/resmgr/%.c=$(BUILD_DIR)/resmgr/%.o)
AGENT_OBJS := $(AGENT_SRCS:src/agents/%.c=$(BUILD_DIR)/agents/%.o)
ALL_OBJS := $(RES_MGR_OBJS) $(AGENT_OBJS)

# ========================================================================
# Targets
# ========================================================================

# Main targets
TARGETS := \
    $(BUILD_DIR)/latency_resmgr \
    $(BUILD_DIR)/latency_producer \
    $(BUILD_DIR)/latency_consumer \
    $(BUILD_DIR)/aps_stresser \
    $(BUILD_DIR)/msgpass_bench

.PHONY: all clean install test help

all: $(TARGETS)

# Individual targets
$(BUILD_DIR)/latency_resmgr: $(BUILD_DIR)/resmgr/latency_resmgr.o
	@echo "  LD    $@"
	@$(QCC) $(LDFLAGS) -o $@ $^

$(BUILD_DIR)/latency_producer: $(BUILD_DIR)/agents/latency_producer.o
	@echo "  LD    $@"
	@$(QCC) $(LDFLAGS) -o $@ $^

$(BUILD_DIR)/latency_consumer: $(BUILD_DIR)/agents/latency_consumer.o
	@echo "  LD    $@"
	@$(QCC) $(LDFLAGS) -o $@ $^

$(BUILD_DIR)/aps_stresser: $(BUILD_DIR)/agents/aps_stresser.o
	@echo "  LD    $@"
	@$(QCC) $(LDFLAGS) -o $@ $^

$(BUILD_DIR)/msgpass_bench: $(BUILD_DIR)/agents/msgpass_bench.o
	@echo "  LD    $@"
	@$(QCC) $(LDFLAGS) -o $@ $^

# Compile rules
$(BUILD_DIR)/resmgr/%.o: src/resmgr/%.c $(COMMON_SRCS)
	@mkdir -p $(dir $@)
	@echo "  CC    $<"
	@$(QCC) $(CFLAGS) -c $< -o $@

$(BUILD_DIR)/agents/%.o: src/agents/%.c $(COMMON_SRCS)
	@mkdir -p $(dir $@)
	@echo "  CC    $<"
	@$(QCC) $(CFLAGS) -c $< -o $@

# ========================================================================
# Installation (for QEMU target)
# ========================================================================

# Default QEMU mount point (virtio-fs)
QEMU_MOUNT ?= /mnt/host

install: all
	@echo "Installing to $(QEMU_MOUNT)/bin/"
	@mkdir -p $(QEMU_MOUNT)/bin
	@cp $(TARGETS) $(QEMU_MOUNT)/bin/
	@echo "Installation complete"

# Install to custom path
install-path: all
	@if [ -z "$(DESTDIR)" ]; then echo "Usage: make install-path DESTDIR=/path"; exit 1; fi
	@mkdir -p $(DESTDIR)/bin
	@cp $(TARGETS) $(DESTDIR)/bin/
	@echo "Installed to $(DESTDIR)/bin/"

# ========================================================================
# Testing
# ========================================================================

# Run unit tests (requires QNX target)
test: all
	@echo "Running tests on QNX target..."
	@$(QEMU_MOUNT)/bin/latency_resmgr &
	@sleep 2
	@cat $(QEMU_MOUNT)/dev/latency
	@pkill latency_resmgr

# ========================================================================
# Cleanup
# ========================================================================

clean:
	@rm -rf build/
	@echo "Clean complete"

distclean: clean
	@rm -rf results/
	@echo "Distclean complete"

# ========================================================================
# Help
# ========================================================================

help:
	@echo "QNX Real-Time Latency Lab - Build System"
	@echo ""
	@echo "Targets:"
	@echo "  all           - Build all QNX binaries (default)"
	@echo "  clean         - Remove build artifacts"
	@echo "  distclean     - Remove build artifacts and results"
	@echo "  install       - Copy binaries to QEMU mount point (/mnt/host/bin)"
	@echo "  install-path  - Copy binaries to custom DESTDIR"
	@echo "  test          - Run basic test on QNX target"
	@echo "  help          - Show this help"
	@echo ""
	@echo "Variables:"
	@echo "  CONFIG=release|debug  - Build configuration (default: release)"
	@echo "  QCC=qcc               - QNX compiler (set by qnxsdp-env.sh)"
	@echo "  QEMU_MOUNT=/mnt/host  - QEMU virtio-fs mount point"
	@echo ""
	@echo "Prerequisites:"
	@echo "  source /opt/qnx/8.0/qnxsdp-env.sh"
	@echo "  which qcc"