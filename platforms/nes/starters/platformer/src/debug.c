#include "debug.h"

dbg_t dbg;

void dbg_init(void)
{
    static const char m[] = DBG_MAGIC;
    unsigned char i;
    for (i = 0; i < 8; ++i) dbg.magic[i] = m[i];
}
