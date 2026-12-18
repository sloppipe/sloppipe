#include "debug.h"

volatile dbg_t dbg;

void dbg_init(void)
{
    const char *m = DBG_MAGIC;
    uint8_t i;
    for (i = 0; i < 8; i++) dbg.magic[i] = m[i];
}
