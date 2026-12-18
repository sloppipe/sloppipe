// Tuning points for the shmup starter. All times are in game frames (one bn::core::update each).
// Change a number, rebuild, rerun `./gametime test`; replays wait on events (`until`), not wall time.
#ifndef TUNING_H
#define TUNING_H

#include "bn_fixed.h"

namespace tuning
{
    // player
    constexpr bn::fixed player_speed = 1.5;     // px per frame, 8-way
    constexpr int start_lives = 3;
    constexpr int fire_interval = 8;            // frames between shots while A is held
    constexpr int max_player_shots = 6;
    constexpr bn::fixed shot_speed = 4;
    constexpr int roll_frames = 24;             // B: barrel roll, immune while rolling
    constexpr int roll_cooldown = 60;           // frames after a roll ends before the next one
    constexpr int invuln_frames = 120;          // after a hit; the ship blinks
    constexpr int dying_frames = 90;            // explosion before GAME OVER

    // enemies
    constexpr bn::fixed dart_speed = 1.25;      // px per frame, scaled by the loop multiplier
    constexpr bn::fixed dart_wobble = 18;       // px of sine wobble
    constexpr bn::fixed pod_speed = 1;
    constexpr int pod_hp = 3;
    constexpr int pod_fire_interval = 90;
    constexpr int pod_stay_frames = 420;
    constexpr bn::fixed enemy_shot_speed = 1.25;
    constexpr int max_enemy_shots = 16;

    // scoring and flow
    constexpr int dart_points = 100;
    constexpr int pod_points = 250;
    constexpr int dodge_points = 50;            // rolling through a threat
    constexpr int wave_clear_bonus = 500;       // only when every enemy of the wave was destroyed
    constexpr int banner_frames = 90;           // "WAVE n CLEAR" between waves
    constexpr int gameover_min_frames = 60;     // START is ignored this long on GAME OVER

    // scrolling (px per frame)
    constexpr bn::fixed stars_scroll = 0.25;
    constexpr bn::fixed ridge_scroll = 1;
}

#endif
