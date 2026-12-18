#include "input.h"

u16 inp_cur, inp_press;
static u16 inp_prev, lock_mask;
/* The pad is also sampled every VBlank interrupt, so a quick tap is never lost when a busy frame
   runs long: anything seen down since the last poll counts as pressed. */
static volatile u16 vint_seen;

static void vint_pad(void)
{
    JOY_update();
    vint_seen |= JOY_readJoypad(JOY_1);
}

void inp_lock(void) { lock_mask = inp_prev | JOY_readJoypad(JOY_1); inp_press = 0; inp_cur = 0; }

void input_init(void)
{
    SYS_setVIntCallback(vint_pad);
    inp_lock();
}

void inp_update(void)
{
    u16 cur = JOY_readJoypad(JOY_1);
    u16 seen;
    SYS_disableInts();
    seen = vint_seen;
    vint_seen = 0;
    SYS_enableInts();
    lock_mask &= cur;
    inp_press = (cur | seen) & ~inp_prev & ~lock_mask;
    inp_prev = cur;
    inp_cur = cur & ~lock_mask;
}
