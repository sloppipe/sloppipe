/* New Genesis game (from platforms/genesis/template): boot, then a scene loop.
   Each scene runs its own frame loop and returns the next scene. Replace the scenes with the game. */
#include <genesis.h>
#include "resources.h"
#include "audio.h"
#include "debug.h"
#include "input.h"

enum { SCN_BOOT = 0, SCN_TITLE, SCN_PLAY };

static u16 g_frame;

/* End of every game frame: debug block, audio, vblank, input. Game logic counts these frames. */
static void frame_end(void)
{
    g_frame++;
    DBG_set(DBG_FRAME, g_frame);
    DBG_set(DBG_PAD, inp_cur);
    DBG_set(DBG_SONG, audio_current_song());
    audio_update();
    SYS_doVBlankProcess();
    inp_update();
}

static void scene_enter(u8 scene)
{
    VDP_clearPlane(BG_A, TRUE);
    VDP_clearPlane(BG_B, TRUE);
    DBG_set(DBG_SCENE, scene);
    inp_lock();   /* a button still held from the last scene must not act here */
}

static u8 scene_title(void)
{
    scene_enter(SCN_TITLE);
    VDP_drawImageEx(BG_B, &img_title, TILE_ATTR_FULL(PAL0, FALSE, FALSE, FALSE, TILE_USER_INDEX), 0, 0, TRUE, DMA);
    VDP_drawText("PRESS START", 14, 22);
    while (TRUE)
    {
        if (inp_press & BUTTON_START) { audio_sfx(SFX_CONFIRM); return SCN_PLAY; }
        frame_end();
    }
}

static u8 scene_play(void)
{
    u16 presses = 0;
    char buf[24];
    scene_enter(SCN_PLAY);
    DBG_set(DBG_PRESSES, 0);
    VDP_drawText("A: CHIRP   START: TITLE", 8, 10);
    VDP_drawText("PRESSES 0", 8, 13);
    while (TRUE)
    {
        if (inp_press & BUTTON_A)
        {
            presses++;
            audio_sfx(SFX_CHIRP);
            DBG_set(DBG_PRESSES, presses);
            sprintf(buf, "PRESSES %u", presses);
            VDP_drawText(buf, 8, 13);
        }
        if (inp_press & BTN_DIR) audio_sfx(SFX_MOVE);
        if (inp_press & BUTTON_START) { audio_sfx(SFX_CONFIRM); return SCN_TITLE; }
        frame_end();
    }
}

int main(bool hardReset)
{
    u8 scene = SCN_TITLE;
    (void)hardReset;
    DBG_init();
    audio_init();   /* before any other audio call; no SGDK Z80 driver alongside it */
    VDP_setScreenWidth320();
    VDP_setScreenHeight224();
    input_init();
    audio_play_song(SONG_DEMO);
    while (TRUE)
    {
        switch (scene)
        {
            case SCN_TITLE: scene = scene_title(); break;
            default:        scene = scene_play();  break;
        }
    }
    return 0;
}
