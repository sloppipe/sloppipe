# Recipe: rhythm

A short lane rhythm game: notes scroll toward a hit line in time with a song; press the lane as
each note arrives. One song of 30-45 s, instant retry, a calibration screen for audio latency.

## Core loop
1. Title: start, or calibrate first.
2. A count-in, then the song plays; notes reach the hit line on the beat.
3. Each press is judged by how far it is from the note's time: PERFECT, GOOD or MISS. A note
   nobody presses becomes a MISS once its window has passed. Hits build combo and score; misses
   reset combo and drain health.
4. Health at zero: the song stops, grade F. Song end: results with counts, accuracy, max combo
   and grade. Retry is one key or tap.

## Input map
| Action | Keyboard | Touch | Pad (if the kit has one) |
|---|---|---|---|
| Lanes 1-4 | D F J K, or the four arrows | four pads under the highway | face buttons / D-pad |
| Start / confirm | Enter, Space | tap the game | Start |
| Pause / resume | P, Esc | pause button | Start |
| Retry | R | retry button | Select |
| Calibrate | C (from the title) | calibrate button | - |
| Offset -5 / +5 ms | [ or -, ] or = | buttons on the calibration screen | - |
| Quit to title | Q | menu button | - |

Judge a press at the moment it happened, not when the game loop next runs: use the input
event's own timestamp (`event.timeStamp`), map it onto the audio clock, and judge that.

## Timing (the part that makes it fair)
- **The song clock is the audio clock.** Song time = audible context time − song start. Audible
  context time comes from `AudioContext.getOutputTimestamp()` (maps a `performance.now()`
  moment to what the speaker is playing); fall back to `currentTime − outputLatency` when the
  stamp is missing or stale (> 250 ms). Frames never advance song time, so frame drops and
  lag spikes do not move notes or windows.
- **Pausing suspends the context**, so the clock freezes and resumes exactly where it was.
- **Notes are drawn at audible song time**, so what you see matches what you hear.
- **Calibration offset** (positive = the player presses late) is subtracted from every press
  before judging. It covers what the clock cannot see: Bluetooth and TV latency, display lag,
  and the player's habit. The calibration screen plays a click at 100 BPM; after 4+ taps it
  suggests the median delta (rounded to 5 ms, clamped ±250). ±5 ms nudges are always available.
  The offset is stored per browser.

| Tuning point | Pulse Relay value | What it does |
|---|---|---|
| PERFECT window | ±45 ms (inclusive) | tight but reachable on phones |
| GOOD window | ±100 ms | |
| MISS window | ±150 ms | a press this close to a note is that note's MISS; farther is a stray (no penalty) |
| Score | PERFECT 300, GOOD 100, × (1 + 0.25 × min(⌊combo/10⌋, 4)) | combo matters but caps at ×2 |
| Health | start 50 / max 100; +3 PERFECT, +1 GOOD, −12 MISS | 5 straight misses from the start fail |
| Grades | S ≥ 95 %, A ≥ 85 %, B ≥ 70 %, C ≥ 50 %, else D; F on fail | accuracy = (P + 0.5 G) / notes |
| Scroll | 0.6 px/ms | ~1.3 s of look-ahead on the highway |

Latency assumptions: the browser's `outputLatency` covers the audio output path it knows about;
input events carry their own timestamps; anything else is the player's offset. Default offset 0.

## Constraints
- 4 lanes; one note per lane per row; same-lane notes ≥ 200 ms apart (no machine-gun streams).
- BPM 60-220; rows per beat (division) 1, 2 or 4; songs ≤ 120 s; at least 8 notes.
- The music is scheduled ahead on the audio clock (lookahead ≈ 0.3 s) and never relies on
  timers for beat accuracy.

## Content format
Charts are text, validated at build time (every problem listed; a bad chart fails the build):

```
; title: Pulse Relay        ; bpm: 128        ; division: 2   (rows per beat)
x...        one row per division step; 4 columns = 4 lanes; x = note, . = empty
--          ends a bar; every bar has beatsPerBar x division rows (4 x 2 = 8 here)
;  comment line
```

The song itself is synthesized from code (chords per bar, sections), so editing a chart changes
the notes but not the music; keep notes on the music's beats.

## Test scenario
Logic (no renderer): every window at its exact boundary and just past it (45 / 45.5,
100 / 100.5, 150 / 150.5 ms, early and late); press picks the nearest unplayed note in the lane; strays; expiry exactly at
note + 150 ms; combo multiplier steps; closed-form all-PERFECT score; five misses fail; clear
time; grade thresholds; same presses give the same results (hash); calibration suggestion;
offset shifts judging; clock mapping (output stamp, stale fallback); chart parsing and every
validation error.

Playtest (the real build, headless Chromium): title frame → start → real key events stamped
with the moment the game's song clock reaches each note (an automated host delivers input late
and unevenly, so stamp the event like a hardware keypress and send it early enough to arrive
before the note expires) → at least one PERFECT, a deliberately skipped note judged MISS → full
clear with a grade → retry. Silence fails the song with F. Pause freezes song time. Calibration:
taps produce a suggestion equal to their median, it applies, and persists after reload. Phone
(390×844, touch): tap the pads, every lane hit, clear. Song render: no clipping, no dead air
over 0.5 s. Capture title, gameplay and results.

## Implementations
| Kit | Path | Kind | Evidence |
|---|---|---|---|
| phaser (web) | `platforms/phaser/starters/rhythm/` (Pulse Relay) | playable template | `platforms/phaser/status.json` (`./gametime selftest --kit phaser`) |

On other kits this file is guidance: the clock rule (judge against the audio output clock, not
frames) applies everywhere; consoles without a queryable audio clock should count samples or
frames of the music driver instead and keep the windows in frames.
