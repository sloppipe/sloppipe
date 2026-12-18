#include "debug.h"

volatile DebugBlock g_dbg;

void DBG_init(void)
{
    const char *m = DBG_MAGIC;
    u16 i;
    /* Written at runtime so the magic lives in RAM (not only in ROM .rodata). */
    for (i = 0; i < 8; i++) g_dbg.magic[i] = m[i];
    for (i = 0; i < DBG_NFIELDS; i++) g_dbg.fields[i] = 0;
}
