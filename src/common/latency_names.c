/*
 * latency_names.c - Human-readable names for latency types
 */

#include "latency_types.h"

const char* latency_type_names[LATENCY_TYPE_MAX] = {
    "scheduling",
    "interrupt",
    "message_passing",
    "priority_inheritance",
    "cross_core",
    "aps_switch"
};