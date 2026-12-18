// Shmup starter for the gametime GBA kit (Butano). Original game: fly right over an alien ridge,
// shoot the waves, barrel-roll through danger, survive. Title -> play -> game over -> title.
//
// Controls: d-pad move, A fire (hold), B barrel roll (immune while rolling), START start/restart.
// Tuning: include/tuning.h. Waves: the tables below. Art/audio sources: assets/ (see README.md).

#include "bn_core.h"
#include "bn_keypad.h"
#include "bn_math.h"
#include "bn_music.h"
#include "bn_string.h"
#include "bn_vector.h"
#include "bn_span.h"
#include "bn_optional.h"
#include "bn_sprite_ptr.h"
#include "bn_sprite_double_size_mode.h"
#include "bn_regular_bg_ptr.h"
#include "bn_bg_palettes.h"
#include "bn_sprite_font.h"
#include "bn_sprite_text_generator.h"

#include "bn_sprite_items_ship.h"
#include "bn_sprite_items_dart.h"
#include "bn_sprite_items_pod.h"
#include "bn_sprite_items_shot.h"
#include "bn_sprite_items_eshot.h"
#include "bn_sprite_items_boom.h"
#include "bn_sprite_items_life.h"
#include "bn_sprite_items_font.h"
#include "bn_sprite_items_font_hi.h"
#include "bn_regular_bg_items_stars.h"
#include "bn_regular_bg_items_ridge.h"
#include "bn_music_items.h"
#include "bn_sound_items.h"

#include "game_title.h"
#include "gt_debug.h"
#include "tuning.h"

// The debug block lives in IWRAM (.data); see include/gt_debug.h.
__attribute__((used)) volatile gt::debug_block gt::dbg = { { 'G', 'T', 'G', 'B', 'A', 'D', 'B', 'G' }, {} };

namespace
{
    constexpr bn::sprite_font font(bn::sprite_items::font);

    // Every sprite sits in front of both backgrounds (stars priority 3, ridge 2).
    constexpr int sprite_bg_priority = 1;

    bn::sprite_ptr make(const bn::sprite_item& item, bn::fixed x, bn::fixed y)
    {
        bn::sprite_ptr result = item.create_sprite(x, y);
        result.set_bg_priority(sprite_bg_priority);
        return result;
    }

    bn::sprite_text_generator make_text(bool highlight)
    {
        bn::sprite_text_generator result(font);
        result.set_bg_priority(sprite_bg_priority);
        if(highlight)
        {
            result.set_palette_item(bn::sprite_items::font_hi.palette_item());
        }
        return result;
    }

    // ------------------------------------------------------------------ waves
    enum enemy_type : uint8_t { DART, POD };

    struct spawn
    {
        int16_t at;       // frame within the wave
        enemy_type type;
        int8_t y;         // screen y (-80 top .. 80 bottom)
    };

    constexpr spawn wave1[] = {
        { 0, DART, -40 }, { 20, DART, -20 }, { 40, DART, 0 }, { 60, DART, 20 }, { 80, DART, 40 }, { 110, DART, 0 }
    };
    constexpr spawn wave2[] = {
        { 0, POD, -44 }, { 30, POD, 44 }, { 60, POD, 0 },
        { 150, DART, -20 }, { 170, DART, 20 }, { 190, DART, -40 }, { 210, DART, 40 }
    };
    constexpr spawn wave3[] = {
        { 0, DART, -48 }, { 0, DART, 48 }, { 24, DART, -24 }, { 24, DART, 24 }, { 48, DART, 0 },
        { 80, POD, -30 }, { 80, POD, 30 }, { 140, DART, -10 }, { 160, DART, 10 }
    };
    constexpr bn::span<const spawn> waves[] = { wave1, wave2, wave3 };
    constexpr int wave_count = 3;

    // ------------------------------------------------------------------ shared state
    struct session
    {
        int hiscore = 0;
        int games_started = 0;
    };

    struct world
    {
        bn::regular_bg_ptr stars = bn::regular_bg_items::stars.create_bg(0, 0);
        bn::regular_bg_ptr ridge = bn::regular_bg_items::ridge.create_bg(0, 0);

        world()
        {
            stars.set_priority(3);
            ridge.set_priority(2);
        }

        void scroll(bn::fixed mult = 1)
        {
            stars.set_x(stars.x() - tuning::stars_scroll * mult);
            ridge.set_x(ridge.x() - tuning::ridge_scroll * mult);
        }
    };

    void publish_common(gt::scene_id scene, int frame, const session& s)
    {
        gt::set(gt::SCENE, scene);
        gt::set(gt::FRAME, frame & 0xFFFF);
        gt::set(gt::GAMES_STARTED, s.games_started);
        gt::set(gt::HISCORE, s.hiscore);
    }

    // Transient play fields go to 0 outside play; final stats stay readable on GAME OVER.
    void clear_play_fields(bool keep_stats)
    {
        for(int i = gt::WAVE; i < gt::FIELD_COUNT; ++i)
        {
            bool stat = i == gt::WAVE || i == gt::WAVE_CLEARS || i == gt::LIVES || i == gt::SCORE ||
                        i == gt::SHOTS_FIRED || i == gt::KILLS || i == gt::HITS_TAKEN || i == gt::DODGES;
            if(i != gt::GAMES_STARTED && i != gt::HISCORE && ! (keep_stats && stat))
            {
                gt::set(gt::field(i), 0);
            }
        }
    }

    bn::string<16> padded(int value, int digits)
    {
        bn::string<16> digits_text = bn::to_string<16>(value);
        bn::string<16> result;
        for(int i = digits_text.size(); i < digits; ++i)
        {
            result.push_back('0');
        }
        result.append(digits_text);
        return result;
    }

    bn::string<24> label(const char* prefix, const bn::istring& value)
    {
        bn::string<24> result(prefix);
        result.append(value);
        return result;
    }

    // ------------------------------------------------------------------ title
    gt::scene_id title_scene(world& w, session& s)
    {
        bn::sprite_text_generator text = make_text(false);
        bn::sprite_text_generator hi_text = make_text(true);
        text.set_center_alignment();
        hi_text.set_center_alignment();

        bn::vector<bn::sprite_ptr, 24> fixed_sprites;
        bn::vector<bn::sprite_ptr, 8> blink_sprites;
        hi_text.generate(0, -48, game_title::text, fixed_sprites);
        text.generate(0, 44, label("HI ", padded(s.hiscore, 6)), fixed_sprites);
        text.generate(0, 56, "A FIRE  B ROLL", fixed_sprites);

        clear_play_fields(false);
        bn::sprite_ptr ship = make(bn::sprite_items::ship, 0, -6);
        ship.set_double_size_mode(bn::sprite_double_size_mode::ENABLED);
        ship.set_scale(2);

        if(! bn::music::playing())
        {
            bn::music_items::theme.play(0.5);
        }

        for(int frame = 0; ; ++frame)
        {
            w.scroll(2);
            ship.set_y(-6 + bn::degrees_lut_sin((frame * 3) % 360) * 4);

            if(frame % 60 == 0)
            {
                text.generate(0, 26, "PRESS START", blink_sprites);
            }
            else if(frame % 60 == 40)
            {
                blink_sprites.clear();
            }

            publish_common(gt::SCENE_TITLE, frame, s);
            bn::core::update();

            if(frame > 20 && bn::keypad::start_pressed())
            {
                bn::sound_items::start.play(0.6);
                return gt::SCENE_PLAY;
            }
        }
    }

    // ------------------------------------------------------------------ play
    struct shot
    {
        bn::sprite_ptr spr;
        bn::fixed x, y, vx, vy;
        bool grazed = false;
    };

    struct enemy
    {
        bn::sprite_ptr spr;
        enemy_type type;
        bn::fixed x, y, y0, stop_x;
        int t = 0;
        int hp = 1;
        int fire = 0;
        int flash = 0;
        bool grazed = false;
    };

    struct boom
    {
        bn::sprite_ptr spr;
        int t = 0;
    };

    bool overlap(bn::fixed ax, bn::fixed ay, bn::fixed ahw, bn::fixed ahh,
                 bn::fixed bx, bn::fixed by, bn::fixed bhw, bn::fixed bhh)
    {
        return bn::abs(ax - bx) < ahw + bhw && bn::abs(ay - by) < ahh + bhh;
    }

    struct play_state
    {
        world& w;
        session& s;
        bn::sprite_text_generator text;
        bn::sprite_text_generator hi_text;

        bn::sprite_ptr ship = make(bn::sprite_items::ship, -90, 0);
        bn::fixed px = -90, py = 0;
        int lives = tuning::start_lives;
        int score = 0;
        int invuln = 0;
        int rolling = 0;
        int roll_cd = 0;
        int fire_cd = 0;
        int dying = 0;

        int wave = 1;
        int wave_t = 0;
        int next_spawn = 0;
        int wave_clears = 0;
        int wave_kills = 0;
        int banner = 0;

        int shots_fired = 0;
        int kills = 0;
        int hits_taken = 0;
        int dodges = 0;
        int near = 0;

        bn::vector<shot, tuning::max_player_shots> shots;
        bn::vector<shot, tuning::max_enemy_shots> eshots;
        bn::vector<enemy, 12> enemies;
        bn::vector<boom, 8> booms;

        bn::vector<bn::sprite_ptr, 6> score_sprites;
        bn::vector<bn::sprite_ptr, 4> wave_sprites;
        bn::vector<bn::sprite_ptr, 8> banner_sprites;
        bn::vector<bn::sprite_ptr, 6> life_sprites;
        int shown_score = -1;
        int shown_lives = -1;
        int shown_wave = -1;

        play_state(world& world_ref, session& session_ref) :
            w(world_ref), s(session_ref), text(make_text(false)), hi_text(make_text(true))
        {
            hi_text.set_center_alignment();
            ship.set_z_order(1);
        }

        [[nodiscard]] bn::fixed loop_mult() const
        {
            return bn::fixed(1) + bn::fixed((wave - 1) / wave_count) / 4;
        }

        void add_score(int points)
        {
            score += points;
            if(score > s.hiscore)
            {
                s.hiscore = score;
            }
        }

        void explode(bn::fixed x, bn::fixed y)
        {
            if(booms.full())
            {
                booms.erase(booms.begin());
            }
            booms.push_back(boom{ make(bn::sprite_items::boom, x, y), 0 });
        }

        void update_player()
        {
            if(dying)
            {
                return;
            }

            bn::fixed dx, dy;
            if(bn::keypad::left_held()) { dx -= tuning::player_speed; }
            if(bn::keypad::right_held()) { dx += tuning::player_speed; }
            if(bn::keypad::up_held()) { dy -= tuning::player_speed; }
            if(bn::keypad::down_held()) { dy += tuning::player_speed; }
            px = bn::clamp(px + dx, bn::fixed(-112), bn::fixed(112));
            py = bn::clamp(py + dy, bn::fixed(-64), bn::fixed(72));
            ship.set_position(px, py);

            if(fire_cd)
            {
                --fire_cd;
            }
            if(bn::keypad::a_held() && ! fire_cd && ! shots.full())
            {
                shots.push_back(shot{ make(bn::sprite_items::shot, px + 10, py), px + 10, py,
                                      tuning::shot_speed, 0 });
                fire_cd = tuning::fire_interval;
                ++shots_fired;
                bn::sound_items::shot.play(0.35);
            }

            if(rolling)
            {
                --rolling;
                if(! rolling)
                {
                    roll_cd = tuning::roll_cooldown;
                }
            }
            else if(roll_cd)
            {
                --roll_cd;
            }
            else if(bn::keypad::b_pressed())
            {
                rolling = tuning::roll_frames;
                bn::sound_items::roll.play(0.5);
            }

            if(invuln)
            {
                --invuln;
            }
            ship.set_tiles(bn::sprite_items::ship.tiles_item(), rolling ? 1 + (rolling / 4) % 2 : 0);
            ship.set_visible(invuln == 0 || (invuln / 4) % 2 == 0);
        }

        void hurt()
        {
            ++hits_taken;
            --lives;
            explode(px, py);
            if(lives <= 0)
            {
                lives = 0;
                dying = tuning::dying_frames;
                ship.set_visible(false);
                bn::sound_items::boom.play(0.8);
            }
            else
            {
                invuln = tuning::invuln_frames;
                bn::sound_items::hit.play(0.7);
            }
        }

        // Player is hittable when not rolling, not blinking, not already dead.
        [[nodiscard]] bool vulnerable() const
        {
            return ! dying && ! rolling && ! invuln;
        }

        void spawn_enemies()
        {
            if(banner)
            {
                return;
            }
            const bn::span<const spawn>& table = waves[(wave - 1) % wave_count];
            while(next_spawn < table.size() && table[next_spawn].at <= wave_t)
            {
                const spawn& sp = table[next_spawn];
                bn::fixed y = sp.y;
                enemy e{ sp.type == DART ? make(bn::sprite_items::dart, 136, y)
                                         : make(bn::sprite_items::pod, 136, y),
                         sp.type, 136, y, y, bn::fixed(70 - (next_spawn % 3) * 16) };
                e.hp = sp.type == POD ? tuning::pod_hp : 1;
                e.fire = 40;
                enemies.push_back(bn::move(e));
                ++next_spawn;
            }
            ++wave_t;
        }

        void update_enemies()
        {
            bn::fixed mult = loop_mult();
            for(auto it = enemies.begin(); it != enemies.end();)
            {
                enemy& e = *it;
                ++e.t;
                if(e.type == DART)
                {
                    e.x -= tuning::dart_speed * mult;
                    e.y = e.y0 + bn::degrees_lut_sin((e.t * 4) % 360) * tuning::dart_wobble;
                    e.spr.set_tiles(bn::sprite_items::dart.tiles_item(), (e.t / 8) % 2);
                }
                else
                {
                    if(e.t > tuning::pod_stay_frames)
                    {
                        e.x -= tuning::pod_speed * 2;
                    }
                    else if(e.x > e.stop_x)
                    {
                        e.x -= tuning::pod_speed;
                    }
                    if(--e.fire <= 0 && e.x < 120 && ! dying && ! eshots.full())
                    {
                        e.fire = tuning::pod_fire_interval;
                        bn::fixed dx = px - e.x, dy = py - e.y;
                        bn::fixed ax = bn::abs(dx), ay = bn::abs(dy);
                        bn::fixed len = ax > ay ? ax + ay * 3 / 8 : ay + ax * 3 / 8;   // cheap |v|
                        if(len < 1) { len = 1; }
                        bn::fixed sp = tuning::enemy_shot_speed * mult;
                        eshots.push_back(shot{ make(bn::sprite_items::eshot, e.x - 6, e.y),
                                               e.x - 6, e.y, dx * sp / len, dy * sp / len });
                    }
                    int frame = e.flash ? 2 : ((e.t / 24) % 4 == 3 ? 1 : 0);
                    e.spr.set_tiles(bn::sprite_items::pod.tiles_item(), frame);
                }
                if(e.flash)
                {
                    --e.flash;
                }
                e.spr.set_position(e.x, e.y);

                bool dead = false;
                for(auto sit = shots.begin(); sit != shots.end() && ! dead;)
                {
                    if(overlap(sit->x, sit->y, 4, 2, e.x, e.y, 7, 6))
                    {
                        sit = shots.erase(sit);
                        e.flash = 4;
                        if(--e.hp <= 0)
                        {
                            dead = true;
                        }
                    }
                    else
                    {
                        ++sit;
                    }
                }

                if(! dead && ! dying && overlap(px, py, 5, 3, e.x, e.y, 6, 5))
                {
                    if(rolling)
                    {
                        if(! e.grazed)
                        {
                            e.grazed = true;
                            ++dodges;
                            add_score(tuning::dodge_points);
                        }
                    }
                    else if(vulnerable())
                    {
                        hurt();          // rammed: the enemy is destroyed too (no points)
                        explode(e.x, e.y);
                        it = enemies.erase(it);
                        continue;
                    }
                }

                if(dead)
                {
                    ++kills;
                    ++wave_kills;
                    add_score(e.type == DART ? tuning::dart_points : tuning::pod_points);
                    explode(e.x, e.y);
                    bn::sound_items::boom.play(0.5);
                    it = enemies.erase(it);
                }
                else if(e.x < -136)
                {
                    it = enemies.erase(it);
                }
                else
                {
                    ++it;
                }
            }
        }

        void update_shots()
        {
            for(auto it = shots.begin(); it != shots.end();)
            {
                it->x += it->vx;
                it->spr.set_x(it->x);
                if(it->x > 128) { it = shots.erase(it); } else { ++it; }
            }

            // near: a threat is just ahead of the ship on its line (read-only aid for replays and
            // for tuning; the game itself does not use it).
            near = 0;
            for(auto it = eshots.begin(); it != eshots.end();)
            {
                it->x += it->vx;
                it->y += it->vy;
                it->spr.set_position(it->x, it->y);
                bool gone = it->x < -128 || it->x > 128 || it->y < -88 || it->y > 88;
                if(! gone && ! dying && overlap(px, py, 5, 3, it->x, it->y, 3, 3))
                {
                    if(rolling)
                    {
                        if(! it->grazed)
                        {
                            it->grazed = true;
                            ++dodges;
                            add_score(tuning::dodge_points);
                        }
                    }
                    else if(vulnerable())
                    {
                        hurt();
                        gone = true;
                    }
                }
                if(! gone && it->x > px - 8 && it->x < px + 24 && bn::abs(it->y - py) < 10)
                {
                    near = 1;
                }
                if(gone) { it = eshots.erase(it); } else { ++it; }
            }
            for(const enemy& e : enemies)
            {
                if(e.x > px - 8 && e.x < px + 24 && bn::abs(e.y - py) < 10)
                {
                    near = 1;
                }
            }
        }

        void update_booms()
        {
            for(auto it = booms.begin(); it != booms.end();)
            {
                ++it->t;
                if(it->t >= 18) { it = booms.erase(it); continue; }
                it->spr.set_tiles(bn::sprite_items::boom.tiles_item(), it->t / 6);
                ++it;
            }
        }

        void update_wave()
        {
            if(banner)
            {
                if(--banner == 0)
                {
                    banner_sprites.clear();
                    ++wave;
                    wave_t = 0;
                    next_spawn = 0;
                    wave_kills = 0;
                }
                return;
            }
            const bn::span<const spawn>& table = waves[(wave - 1) % wave_count];
            if(next_spawn >= table.size() && enemies.empty() && ! dying)
            {
                // Survived the wave. Destroying every enemy in it is PERFECT and earns the bonus.
                bool perfect = wave_kills == table.size();
                ++wave_clears;
                banner = tuning::banner_frames;
                if(perfect)
                {
                    add_score(tuning::wave_clear_bonus);
                }
                eshots.clear();
                hi_text.generate(0, -8, label(label("WAVE ", bn::to_string<4>(wave)).c_str(),
                                              bn::string<8>(perfect ? " PERFECT" : " CLEAR")), banner_sprites);
                bn::sound_items::clear.play(0.7);
            }
        }

        void update_hud()
        {
            if(score != shown_score)
            {
                shown_score = score;
                score_sprites.clear();
                text.generate(-116, -72, padded(score, 6), score_sprites);
            }
            if(wave != shown_wave)
            {
                shown_wave = wave;
                wave_sprites.clear();
                text.generate(-20, -72, label("WAVE ", bn::to_string<4>(wave)), wave_sprites);
            }
            if(lives != shown_lives)
            {
                shown_lives = lives;
                life_sprites.clear();
                for(int i = 0; i < lives && i < 5; ++i)
                {
                    life_sprites.push_back(make(bn::sprite_items::life, 112 - i * 10, -72));
                }
            }
        }

        void publish(int frame)
        {
            publish_common(gt::SCENE_PLAY, frame, s);
            gt::set(gt::WAVE, wave);
            gt::set(gt::WAVE_CLEARS, wave_clears);
            gt::set(gt::LIVES, lives);
            gt::set(gt::SCORE, score);
            gt::set(gt::PLAYER_X, (px + 120).round_integer());
            gt::set(gt::PLAYER_Y, (py + 80).round_integer());
            gt::set(gt::INVULN, invuln);
            gt::set(gt::ROLLING, rolling);
            gt::set(gt::SHOTS_FIRED, shots_fired);
            gt::set(gt::KILLS, kills);
            gt::set(gt::HITS_TAKEN, hits_taken);
            gt::set(gt::DODGES, dodges);
            gt::set(gt::ENEMIES_ALIVE, enemies.size());
            gt::set(gt::ENEMY_SHOTS, eshots.size());
            gt::set(gt::NEAR, near);
            gt::set(gt::DYING, dying);
            gt::set(gt::BANNER, banner);
        }
    };

    gt::scene_id play_scene(world& w, session& s, int& final_score)
    {
        ++s.games_started;
        play_state p(w, s);
        if(! bn::music::playing())
        {
            bn::music_items::theme.play(0.5);
        }

        for(int frame = 0; ; ++frame)
        {
            w.scroll(p.loop_mult());
            p.update_player();
            p.spawn_enemies();
            p.update_enemies();
            p.update_shots();
            p.update_booms();
            p.update_wave();
            p.update_hud();

            if(p.dying && --p.dying == 0)
            {
                p.publish(frame);
                final_score = p.score;
                return gt::SCENE_GAMEOVER;
            }
            p.publish(frame);
            bn::core::update();
        }
    }

    // ------------------------------------------------------------------ game over
    gt::scene_id gameover_scene(world& w, session& s, int final_score)
    {
        bn::music::stop();
        bn::sound_items::over.play(0.7);
        clear_play_fields(true);

        bn::sprite_text_generator text = make_text(false);
        bn::sprite_text_generator hi_text = make_text(true);
        text.set_center_alignment();
        hi_text.set_center_alignment();
        bn::vector<bn::sprite_ptr, 24> sprites;
        bn::vector<bn::sprite_ptr, 8> blink_sprites;
        hi_text.generate(0, -30, "GAME OVER", sprites);
        text.generate(0, -8, label("SCORE ", padded(final_score, 6)), sprites);
        text.generate(0, 6, label("BEST  ", padded(s.hiscore, 6)), sprites);

        for(int frame = 0; ; ++frame)
        {
            w.scroll(bn::fixed(0.5));
            if(frame >= tuning::gameover_min_frames)
            {
                if(frame % 60 == 0) { text.generate(0, 40, "PRESS START", blink_sprites); }
                else if(frame % 60 == 40) { blink_sprites.clear(); }
            }
            publish_common(gt::SCENE_GAMEOVER, frame, s);
            bn::core::update();
            if(frame >= tuning::gameover_min_frames && bn::keypad::start_pressed())
            {
                return gt::SCENE_TITLE;
            }
        }
    }
}

int main()
{
    bn::core::init();
    bn::bg_palettes::set_transparent_color(bn::color(2, 2, 7));

    world w;
    session s;
    gt::scene_id scene = gt::SCENE_TITLE;
    int final_score = 0;

    while(true)
    {
        switch(scene)
        {
        case gt::SCENE_PLAY:
            scene = play_scene(w, s, final_score);
            break;

        case gt::SCENE_GAMEOVER:
            scene = gameover_scene(w, s, final_score);
            break;

        default:
            scene = title_scene(w, s);
            break;
        }
    }
}
