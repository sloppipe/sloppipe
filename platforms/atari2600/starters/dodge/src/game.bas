 rem HAILSTORM HOLLOW: the atari2600 kit's `dodge` starter (batari Basic 1.8, 4K, NTSC).
 rem Keep the gardener under the umbrella out of the hail. Fire or RESET starts,
 rem SELECT on the title picks the storm (1-3); lose all lives (startlives, up to 4 shown) and it is over.
 rem Every tuning number is a `const` below. tests/dbgfields.txt names the RAM the
 rem kit harness reads (read-only) through the DASM symbol file; keep it in step.

 set romsize 4k
 set kernel_options player1colors playercolors pfcolors
 set smartbranching on
 const pfscore = 1

 rem ---- tuning ----
 const walkspeed = 2
 const xmin = 16
 const xmax = 136
 const groundy = 80
 const hailtop = 6
 const pausehit = 45
 const invframes = 60
 const overwait = 40
 const survivetick = 60
 const levelstep = 6
 const startlives = 3

 rem ---- RAM map: a-z are the only user bytes ($D4-$ED); see tests/dbgfields.txt ----
 dim state = a
 dim hp = b
 dim fc = c
 dim hits = d
 dim dodged = e
 dim level = f
 dim sfx0 = g
 dim sfx1 = h
 dim lastsfx = i
 dim games = j
 dim inv = k
 dim timer = l
 dim storm = m
 dim held = n
 dim hspd = o
 dim bspd = p
 dim walk = q
 dim ticks = r
 dim cluster = s
 dim face = t
 dim sfxid0 = u
 dim sfxid1 = v
 dim hailx = w
 dim lvcount = x
 dim boot = z

 rem ---- one-time power-on init (RAM is already cleared by the bB startup) ----
 storm = 1
 rem The startup seeds rand from the RIOT timer (random in emulators); a fixed seed
 rem makes a run depend only on the player's input timing.
 rem The first drawscreen waits for the RIOT timer, whose power-on value is random too (up to
 rem ~13 frames). Start it near zero so the first frame comes at the same moment every time.
 asm
 lda #$A7
 sta rand
 lda #1
 sta TIM64T
end
 gosub title_init
 boot = $A5

mainloop
 fc = fc + 1
 if !switchreset then held = held & %11111011
 if switchreset && !(held & 4) then held = held | 4 : gosub start_game : goto frame_end
 on state goto do_title do_play do_hit do_over

do_title
 rem attract mode: the storm drifts, nothing can be hit
 player1y = player1y + 1
 if player1y > groundy then gosub spawn_hail
 bally = bally + 2
 if bally > groundy then gosub spawn_ball
 if !switchselect then held = held & %11111101
 if switchselect && !(held & 2) then held = held | 2 : storm = storm + 1 : sfxid1 = 4 : gosub sfx_b
 if storm > 3 then storm = 1
 if !joy0fire then held = held & %11111110
 if joy0fire && !(held & 1) then held = held | 1 : gosub start_game
 goto frame_end

do_play
 if joy0left && player0x > xmin then player0x = player0x - walkspeed : face = 8 : walk = walk + 1
 if joy0right && player0x < xmax then player0x = player0x + walkspeed : face = 0 : walk = walk + 1
 player1y = player1y + hspd
 if player1y > groundy then gosub landed_hail
 bally = bally + bspd
 if bally > groundy then gosub landed_ball
 rem score over time: one point every survivetick frames
 ticks = ticks + 1
 if ticks >= survivetick then ticks = 0 : score = score + 1
 if inv > 0 then inv = inv - 1 : goto frame_end
 if collision(player0,player1) then goto got_hit
 if collision(player0,ball) then goto got_hit
 goto frame_end

got_hit
 hits = hits + 1
 hp = hp - 1
 timer = pausehit
 state = 2
 sfxid0 = 2 : gosub sfx_a
 if hp = 0 then state = 3 : timer = 0 : sfxid0 = 3 : gosub sfx_a : gosub pf_over
 goto frame_end

do_hit
 rem the storm freezes while the hit flash plays, then the sky clears and play resumes
 timer = timer - 1
 if timer > 0 then goto frame_end
 gosub spawn_hail
 gosub spawn_ball
 inv = invframes
 state = 1
 goto frame_end

do_over
 if timer < 255 then timer = timer + 1
 player1y = 0 : bally = 0
 if !joy0fire then held = held & %11111110
 if timer >= overwait && joy0fire && !(held & 1) then held = held | 1 : gosub start_game : goto frame_end
 if !switchselect then held = held & %11111101
 if switchselect && !(held & 2) then held = held | 2 : gosub title_init
 goto frame_end

landed_hail
 if dodged < 255 then dodged = dodged + 1
 lvcount = lvcount + 1
 score = score + 1
 sfxid1 = 1 : gosub sfx_b
 gosub spawn_hail
 return

landed_ball
 if dodged < 255 then dodged = dodged + 1
 lvcount = lvcount + 1
 score = score + 1
 gosub spawn_ball
 return

spawn_hail
 rem difficulty: one stone, then a pair, a wide pair, then three in a row (NUSIZ1 copies)
 if state = 1 && lvcount >= levelstep && level < 4 then lvcount = 0 : level = level + 1 : sfxid1 = 3 : gosub sfx_b
 temp1 = rand & 3
 if temp1 >= level then temp1 = level - 1
 temp2 = rand & 127
 if temp1 = 0 then cluster = 0 : if temp2 > 120 then temp2 = temp2 - 64
 if temp1 = 1 then cluster = 2 : if temp2 > 95 then temp2 = temp2 - 64
 if temp1 = 2 then cluster = 4 : temp2 = temp2 & 63
 if temp1 = 3 then cluster = 6 : temp2 = temp2 & 63
 player1x = temp2 + xmin
 hailx = player1x
 player1y = hailtop
 hspd = 1
 if storm >= 2 && level >= 2 then hspd = 2
 if storm = 3 && level >= 3 then hspd = 3
 return

spawn_ball
 temp2 = rand & 127
 if temp2 > 120 then temp2 = temp2 - 64
 ballx = temp2 + xmin + 4
 bally = hailtop
 bspd = storm + 1
 return

title_init
 state = 0
 gosub pf_title
 timer = 0
 level = 1
 player0x = 76
 player0y = groundy
 face = 0
 gosub spawn_hail
 gosub spawn_ball
 return

start_game
 state = 1
 gosub pf_play
 hp = startlives
 hits = 0
 dodged = 0
 lvcount = 0
 level = 1
 timer = 0
 ticks = 0
 inv = invframes
 score = 0
 games = games + 1
 player0x = 76
 face = 0
 gosub spawn_hail
 gosub spawn_ball
 sfxid0 = 1 : gosub sfx_a
 return

 rem ---- playfields: 32 x 11 blocks; title and game over spell a word in the sky ----
pf_title
 playfield:
 ..XXXX.....XXXXXX.......XXXX..X.
 XXXXXXX..XXXXXXXXXX...XXXXXXXXXX
 ................................
 .XX..XX....XX....XXXXXX..XX.....
 .XX..XX..XX..XX....XX....XX.....
 .XXXXXX..XXXXXX....XX....XX.....
 .XX..XX..XX..XX....XX....XX.....
 .XX..XX..XX..XX..XXXXXX..XXXXXX.
 ..........XXXX.........XXXXX....
 XX.XX.XXXXXXXXXX.XX.XXXXXXXXXX.X
 XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
end
 return

pf_over
 playfield:
 ..XXXX.....XXXXXX.......XXXX..X.
 XXXXXXX..XXXXXXXXXX...XXXXXXXXXX
 ................................
 .XXXXXX..XX..XX..XXXXXX..XXXX...
 .XX..XX..XX..XX..XX......XX..XX.
 .XX..XX..XX..XX..XXXX....XXXX...
 .XX..XX..XX..XX..XX......XX..XX.
 .XXXXXX....XX....XXXXXX..XX..XX.
 ..........XXXX.........XXXXX....
 XX.XX.XXXXXXXXXX.XX.XXXXXXXXXX.X
 XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
end
 return

pf_play
 playfield:
 ..XXXX.....XXXXXX.......XXXX..X.
 XXXXXXX..XXXXXXXXXX...XXXXXXXXXX
 .XXXX......XXXX.........XXXX....
 ................................
 ................................
 ................................
 ................................
 ................................
 ..........XXXX.........XXXXX....
 XX.XX.XXXXXXXXXX.XX.XXXXXXXXXX.X
 XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
end
 return

 rem ---- sound: two TIA channels, each a little per-frame envelope ----
 rem channel 0: 1 start jingle, 2 hit crunch, 3 game over; channel 1: 1 tick, 3 level up, 4 select
sfx_a
 lastsfx = sfxid0
 sfx0 = 30
 if sfxid0 = 2 then sfx0 = 24
 if sfxid0 = 3 then sfx0 = 60
 return

sfx_b
 lastsfx = sfxid1 + 10
 sfx1 = 6
 if sfxid1 = 3 then sfx1 = 24
 if sfxid1 = 4 then sfx1 = 8
 return

frame_end
 rem ---- sound envelopes ----
 if sfx0 = 0 then AUDV0 = 0 : goto snd1
 sfx0 = sfx0 - 1
 temp1 = sfx0 / 2
 if temp1 > 12 then temp1 = 12
 AUDV0 = temp1
 if sfxid0 = 1 then AUDC0 = 4 : AUDF0 = 12 - sfx0 / 4
 if sfxid0 = 2 then AUDC0 = 8 : AUDF0 = 6 + sfx0 / 4
 if sfxid0 = 3 then AUDC0 = 12 : AUDF0 = 20 + sfx0 / 8
snd1
 if sfx1 = 0 then AUDV1 = 0 : goto draw
 sfx1 = sfx1 - 1
 AUDV1 = 6
 if sfxid1 = 1 then AUDC1 = 4 : AUDF1 = 8
 if sfxid1 = 3 then AUDC1 = 4 : AUDF1 = sfx1 / 2 + 4
 if sfxid1 = 4 then AUDC1 = 12 : AUDF1 = 10

draw
 rem ---- colours and shapes for this frame ----
 COLUBK = $80 + level * 2
 if state = 2 && fc & 4 then COLUBK = $44
 if state = 3 then COLUBK = $40
 scorecolor = $0E
 pfscorecolor = $36
 pfscore1 = 0
 if hp >= 1 then pfscore1 = %10000000
 if hp >= 2 then pfscore1 = %10100000
 if hp >= 3 then pfscore1 = %10101000
 if hp >= 4 then pfscore1 = %10101010
 pfscore2 = %00000001
 if storm >= 2 then pfscore2 = %00000101
 if storm >= 3 then pfscore2 = %00010101
 NUSIZ1 = cluster
 REFP0 = face
 CTRLPF = $21
 ballheight = 3
 if state = 3 then player1y = 0 : bally = 0
 if inv > 0 && fc & 2 then player0y = 0 else player0y = groundy
 if walk & 4 then goto pose_b
 player0:
 %01100110
 %00100100
 %00111100
 %00111100
 %00011000
 %00011000
 %00001000
 %00001000
 %11111111
 %01111110
 %00111100
end
 goto pose_done
pose_b
 player0:
 %00100100
 %01100100
 %00111100
 %00111100
 %00011000
 %00011000
 %00001000
 %00001000
 %11111111
 %01111110
 %00111100
end
pose_done
 player0color:
 $F2
 $F4
 $86
 $86
 $3C
 $3C
 $0E
 $0E
 $46
 $46
 $46
end
 player1:
 %00011000
 %00111100
 %01111110
 %01111110
 %00111100
 %00011000
end
 player1color:
 $9C
 $9E
 $0E
 $0E
 $9E
 $9C
end
 if state = 1 then goto colors_play
 if state = 2 then goto colors_play
 pfcolors:
 $0A
 $08
 $06
 $2E
 $2C
 $2A
 $28
 $26
 $C4
 $C6
 $F4
end
 goto colors_done
colors_play
 pfcolors:
 $0A
 $08
 $06
 $0C
 $0E
 $0E
 $0E
 $0C
 $C4
 $C6
 $F4
end
colors_done
 drawscreen
 goto mainloop
