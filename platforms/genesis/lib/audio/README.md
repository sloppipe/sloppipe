# Audio engine

68000-side YM2612 + PSG sequencer. `audio.c` and `audio.h` are the canonical copies that
`new_game.sh` vendors into a game's `src/`; `compile.py` turns a game's `music/` text into its
`src/audio_data.c`. API, text format, invariants and CPU cost: `../../docs/AUDIO.md`.

Every game's `audio.c` should equal this one; check with
`diff platforms/genesis/lib/audio/audio.c games/<game>/src/audio.c`.
