# Audio engine (Genesis kit)

A small 68000-side sequencer plays music on the YM2612 FM chip and effects on the PSG. No Z80
driver, samples or external tools run at runtime. Songs, FM patches and effects are plain text that
`compile.py` turns into a C table.

| File | Where |
|---|---|
| `audio.c` | `platforms/genesis/lib/audio/audio.c`, vendored unchanged into each game's `src/` |
| `audio.h` | kit copy has a demo GAME SECTION; each game's `src/audio.h` differs only in that section (its `SONG_*`/`SFX_*` enums; the engine needs `SFX_CHIRP`) |
| `compile.py` | `platforms/genesis/lib/audio/compile.py`, run against a game dir; writes `src/audio_data.c` |
| Music text | `<game>/music/instruments.txt`, `sfx.txt`, `songs/NN_name.txt` |

Why vendored and not linked from the kit: SGDK's makefile only compiles the mounted game's `src/`,
and object order (its `wildcard` order) decides the ROM layout. A copy in `src/` keeps each game a
self-contained SGDK project, keeps its ROM byte-reproducible, and means an engine change reaches a
game only when that game takes it and reruns its release gate (replays are frame-timed, and LTO can
shift timing). To update: copy the kit's `audio.c` over the game's, merge `audio.h` outside the GAME
SECTION, rebuild, run the gate.

Example songs and effects:
the template's `music/` (one short demo song).

## API (`audio.h`)

| Call | What it does |
|---|---|
| `audio_init()` | Call once at boot. It resets the YM2612 and the PSG. Call it before anything else. |
| `audio_update()` | Call exactly once per frame from the vblank-paced main loop. Never call it from an interrupt. |
| `audio_play_song(SONG_x)` | Starts the song from the top. Looping songs loop forever. Stings play once and then fall silent. The patches load over the next 1 to 3 frames, then the song starts. |
| `audio_queue_song(SONG_x)` | Starts the song after the current one-shot song (a sting) ends. If nothing is playing or the current song loops, it starts at once. |
| `audio_stop_song()` | Keys off every FM channel with a fast release and silences the music hats. |
| `audio_set_layers(mask)` | Sets the `AUDIO_LAYER_*` bits (BASE is always on). Changes take effect at each part's next note, so there is no restart and no hanging note. |
| `audio_get_layers()`, `audio_current_song()`, `audio_song_playing()` | Read back the state. `audio_current_song()` returns `SONG_NONE` when nothing is playing. |
| `audio_sfx(SFX_x)` | Plays an effect on the PSG. Effects never cut the music. |
| `audio_heat(level)` | Continuous "heat" tone: 0 is off, 1 to 255 gives a rising tone with a soft hiss (for example a soldering iron). Call it every frame while active and pass 0 to stop. |
| `audio_pause(bool)` | `TRUE` freezes the music, keys everything off and mutes the heat tone. `FALSE` resumes at the next note of each part. SFX still play while paused, so a menu blip works. |
| `audio_vu(side)` | Returns 0 to 15 per side (0 = left, 1 = right). It jumps on music note-ons and decays every 2 frames. Handy for VU meters or music-synced visuals. |

### Layers
`AUDIO_LAYER_BASE` (always on), `AUDIO_LAYER_BASS`, `AUDIO_LAYER_SPARKLE`, `AUDIO_LAYER_HATS`. A song
track with `need=`/`skip=` plays only when those layers are on/off, so a game can thicken a groove as
the player progresses without restarting it. Songs without optional parts ignore the bits.

## Channel allocation

| Chip channel | Owner |
|---|---|
| YM2612 FM1 to FM6 | Music. Each song file says which part plays on which channel; FM6 is the drum kit in every song with drums. FM6 runs in normal mode with the DAC off. |
| PSG tone 0 and 1 | SFX tone voices. A busy channel goes to the higher priority effect, then to the newest. |
| PSG tone 2 | Heat tone, 165 Hz rising to 587 Hz with a slow ±1.5% warble, at attenuation 8 to 6. |
| PSG noise | Priority order: SFX noise, then heat hiss, then music hi-hats. |

Mix: FM carriers get an extra 6 dB of attenuation (`FM_MASTER`) so the PSG effects stay audible over
the band.

## Invariants (do not break)
- **No SGDK Z80 sound driver.** SGDK's NULL driver stays loaded. Don't call `XGM_*`, `XGM2_*`,
  `SND_*` or `Z80_loadDriver`: any of them would fight this engine for the YM2612.
- `audio_update()` and the API are called from the main loop only, never from a vint/hint callback.
  `audio_update` takes the Z80 bus while it writes the YM2612 and releases it before it returns.
- `audio_init()` runs before any other audio call.
- Stopping, pausing and a song that ends all key off every voice they own. Test evidence shows
  digital silence after stop, during pause and after the last SFX.

## CPU cost
Measured in the test ROM under Genesis Plus GX:
- **Usual frames:** 8 to 15 scanlines (3 to 6% of a frame).
- **Busy downbeats:** 45 to 55 lines.
- **Song start:** about 40 lines for 1 to 3 frames.
- **Title fanfare-to-loop switch:** about 75 lines for one frame.

Each YM2612 write costs about 0.5 lines because of the busy wait. The engine keeps a register shadow
and allows two full patch loads per frame. A note-on beyond that budget waits one frame.

## Editing music

The sources are plain text in the game's `music/`. The generated `src/audio_data.c` is committed.
After an edit, run (GAME defaults to the current directory):
```
python3 -I platforms/genesis/lib/audio/compile.py --game GAME --stats   # regenerate src/audio_data.c, print lengths
python3 -I platforms/genesis/lib/audio/compile.py --game GAME --check   # exits 1 if src/audio_data.c is stale
```

- `instruments.txt`: FM patches. Each has one `patch NAME alg= fb= [vib=delay,depth]` line and four
  `op mul dt tl ar d1r d2r sl rr [rs]` lines. The file also holds the FM drums (patch, start pitch,
  per-frame sweep) and the PSG noise hats (mode, start attenuation, fade frames).
- `sfx.txt`: `sfx NAME prio=N`, then up to two `tone` or `noise` lines of `frames freq[>freq2]
  att[>att2]` steps separated by `;`. A frequency is in Hz or a note name; `-` is silent and `chirp`
  is the continuity pitch. Attenuation runs from 0 (loudest) to 15 (silent).
- `songs/NN_name.txt`: one song per file.
  - `song SONG_ENUM [loop]` names the song.
  - `grid F8 [S]` gives the frames per 8th and of the first 16th. `grid 14 8` is the swung bench
    groove; `grid 10` is straight with 5-frame 16ths.
  - `bar N` gives the 16ths per bar.
  - `def name = tokens` defines a macro.
  - `track fm1..fm6|noise [drums] inst= vol= pan=L|R|C gate= need=bass+... skip=...` starts a part.
    Two tracks may share a channel only when their `need`/`skip` layers exclude each other.
- Tokens:
  - Notes: `C#4:4` (duration in 16ths, sticky; C4 = middle C), `r:2` (rest), `~:4` (tie).
  - Drum or hat names: `k s t lt rim` and `h ho sh`.
  - Settings: `@patch`, `v12` (attenuation, 0.75 dB steps), `pL pR pC`, `g2` (gate frames).
  - Structure: `[ ... ]3` repeats, `$macro` or `$macro^+5` (transposed) uses a macro, `|` checks the
    bar line, and `@loop` marks the loop point (default: loop to the start).
- The compiler checks bar lines, note ranges, equal lengths and loop points across the tracks of a
  looping song (so loops are seamless), channel sharing, and that every `SONG_*` and `SFX_*` enum in
  `audio.h` has a definition. Enum order in `audio.h` is the table order.
- Layer names in `need=`/`skip=` are fixed: `base`, `bass`, `sparkle`, `hats` (the `AUDIO_LAYER_*` bits).

## Testing
A game with a real soundtrack can have an audio test ROM that links its own `src/audio.c` and
`src/audio_data.c` through `#include` wrappers (a `tests/audiotest/` folder with a build script and a
Python driver); build one when the music grows past a demo.

Controls in the test ROM:
- LEFT/RIGHT picks a song and A plays it.
- B fires the next SFX.
- Hold C for the heat tone.
- UP cycles the layer mask, DOWN stops the song and START toggles pause.

The test ROM's debug block has its own fields (`tests/audiotest/dbgfields.txt`, which includes the
`cpu_max` scanlines); `audiotest.py` passes it to the harness with `--fields`.

`audiotest.py` records each case with the harness `--wav` option into the repo-root
`.cache/audiotest/<case>/` and prints the checks. numpy lives in a venv under `.cache/`; create it with
`uv venv .cache/audiovenv && uv pip install --python .cache/audiovenv/bin/python numpy`. The checks:
- peak and clipped samples;
- per-second RMS;
- silence after stop, during pause and after the last SFX;
- L/R alternation in the stereo sting;
- each SFX's dominant frequency;
- heat tone pitch and level against the music.
