-- title:   Spark Skimmer
-- author:  gametime score-chase starter
-- desc:    Grab sparks, chain them for x8, dodge prickle mines. 45-second rounds.
-- license: MIT
-- script:  lua

-- ===== tuning (edit these first) =====
ROUND_SECONDS=45   -- length of a round
COMBO_FRAMES=150   -- frames to grab the next spark and keep the chain
MAX_MULT=8         -- chain multiplier cap
SHIELDS=3          -- mine hits before the round ends early
SPEED=1.6          -- Skim's speed (px/frame)
DASH_SPEED=3.6     -- dash speed; dashing also ignores mines
DASH_FRAMES=10
DASH_COOLDOWN=40
HURT_FRAMES=90     -- invulnerable blink after a hit
SPARKS_ON_FIELD=3
TIER_SECONDS=10    -- difficulty steps up this often
GOLD_EVERY=480     -- frames between gold sparks (+3 s, x5 points)
TITLE="SPARK SKIMMER"

-- Test hook: one block of free RAM the kit harness reads (never writes). Keep DBGF in the same
-- order and sizes as tests/dbgfields.txt.
DBG=0x17F00
DBGF={{"scene",1},{"score",4},{"best",4},{"mult",1},{"shields",1},{"tleft",2},{"px",2},{"py",2},
 {"sx",2},{"sy",2},{"mx",2},{"my",2},{"mines",1},{"tier",1},{"taken",2},{"hits",1},{"rounds",1},
 {"dashing",1},{"newbest",1},{"last_sfx",1},{"sfx_count",2},{"round_len",1},{"combo_max",1},
 {"gold",1},{"reason",1},{"gframe",2},{"gx",2},{"gy",2}}

local TOP=10            -- playfield starts below the HUD bar
local W,H=240,136

-- ===== tiny deterministic RNG (xorshift32); seeded from title frames, so replays repeat =====
local seed=1
local function srand(s) seed=(s&0x7fffffff)|1 end
local function rnd()
 seed=seed~((seed<<13)&0xffffffff)
 seed=seed~(seed>>17)
 seed=seed~((seed<<5)&0xffffffff)
 return (seed%100000)/100000
end
local function rr(a,b) return a+rnd()*(b-a) end

-- ===== state =====
local scene=0           -- 0 title, 1 play, 2 game over
local t=0               -- frames in the current scene
local best,rounds,sfxn,lastsfx=0,0,0,0
local p,sparks,mines,parts,floats,stars={}, {}, {}, {}, {}, {}
local score,mult,combo,combomax,shields,tleft,taken,hits,goldn=0,1,0,1,SHIELDS,0,0,0,0
local tier,goldt,shake,newbest,reason,shown=0,0,0,0,0,0
local ox,oy=0,0

local function play_sfx(id,note,dur,ch)
 sfx(id,note,dur or 30,ch or 3)
 lastsfx=id
 sfxn=sfxn+1
end

for i=1,48 do
 stars[i]={x=(i*53)%W,y=TOP+(i*37)%(H-TOP),s=0.1+(i%4)*0.12,c=({15,14,13,8})[i%4+1]}
end

local function dist(a,b) local dx,dy=a.x-b.x,a.y-b.y return math.sqrt(dx*dx+dy*dy) end

local function burst(x,y,n,cols,spd)
 for i=1,n do
  local a=rnd()*6.283
  local v=rr(0.4,spd or 1.8)
  parts[#parts+1]={x=x,y=y,vx=math.cos(a)*v,vy=math.sin(a)*v,life=math.floor(rr(14,28)),c=cols[i%#cols+1]}
 end
end

local function float(x,y,txt,c) floats[#floats+1]={x=x,y=y,txt=txt,life=40,c=c} end

local function free_spot(minp)
 for _=1,30 do
  local s={x=rr(10,W-10),y=rr(TOP+10,H-8)}
  local ok=dist(s,p)>=minp
  for _,m in ipairs(mines) do if dist(s,m)<16 then ok=false end end
  for _,o in ipairs(sparks) do if dist(s,o)<14 then ok=false end end
  if ok then return s end
 end
 return {x=rr(10,W-10),y=rr(TOP+10,H-8)}
end

local function spark_life() return math.max(150,360-45*tier) end

local function add_spark(gold)
 local s=free_spot(30)
 s.life=gold and 240 or spark_life()
 s.gold=gold
 s.ph=math.floor(rnd()*30)
 sparks[#sparks+1]=s
end

local function add_mine()
 local m=free_spot(56)
 local a=rnd()*6.283
 m.dx,m.dy=math.cos(a),math.sin(a)
 m.warn=60               -- blinks harmlessly before it goes live
 m.ph=math.floor(rnd()*16)
 mines[#mines+1]=m
end

local function mine_speed() return 0.55+0.18*tier end

local function start_round()
 rounds=rounds+1
 srand(t*7919+rounds*104729+1)
 scene,t=1,0
 p={x=W/2,y=(TOP+H)/2,dash=0,dcool=0,hurt=0,trail={},fx=1}
 sparks,mines,parts,floats={}, {}, {}, {}
 score,mult,combo,combomax,shields,taken,hits,goldn=0,1,0,1,SHIELDS,0,0,0
 tleft=ROUND_SECONDS*60
 tier,goldt,shake,newbest,reason,shown=0,0,0,0,0,0
 for _=1,2 do add_mine() end
 for _=1,SPARKS_ON_FIELD do add_spark(false) end
 play_sfx(12,"C-5",30)
 music(0,0,0,true)
end

local function end_round(why)
 scene,t,reason=2,0,why
 music()
 if score>best then best,newbest=score,1 play_sfx(15,"C-5",40) else play_sfx(13,"C-4",40) end
end

-- ===== update =====
local function update_play()
 t=t+1
 tleft=tleft-1
 local nt=t//(TIER_SECONDS*60)  -- frames actually played: gold time bonuses never lower the difficulty
 if nt>tier then
  tier=nt
  add_mine()
  float(W/2-20,H/2,"FASTER!",2)
 end
 -- input: d-pad moves, A dashes
 local mx,my=0,0
 if btn(0) then my=-1 end
 if btn(1) then my=1 end
 if btn(2) then mx=-1 end
 if btn(3) then mx=1 end
 if mx~=0 and my~=0 then mx,my=mx*0.7071,my*0.7071 end
 if mx~=0 then p.fx=mx>0 and 1 or -1 end
 if btnp(4) and p.dcool==0 and (mx~=0 or my~=0) then
  p.dash,p.dcool,p.ddx,p.ddy=DASH_FRAMES,DASH_COOLDOWN,mx,my
  play_sfx(11,"C-6",12)
 end
 local sp=SPEED
 if p.dash>0 then mx,my,sp=p.ddx,p.ddy,DASH_SPEED p.dash=p.dash-1 end
 if p.dcool>0 then p.dcool=p.dcool-1 end
 if p.hurt>0 then p.hurt=p.hurt-1 end
 p.x=math.min(W-5,math.max(4,p.x+mx*sp))
 p.y=math.min(H-5,math.max(TOP+4,p.y+my*sp))
 table.insert(p.trail,1,{x=p.x,y=p.y})
 if #p.trail>7 then table.remove(p.trail) end

 -- combo drains; an empty bar resets the chain
 if combo>0 then combo=combo-1 if combo==0 then mult=1 end end

 -- sparks
 for i=#sparks,1,-1 do
  local s=sparks[i]
  s.life=s.life-1
  if dist(s,p)<8 then
   if combo>0 then mult=math.min(MAX_MULT,mult+1) end
   combo=COMBO_FRAMES
   combomax=math.max(combomax,mult)
   local pts=(s.gold and 50 or 10)*mult
   score=score+pts
   taken=taken+1
   if s.gold then
    goldn=goldn+1
    tleft=math.min(ROUND_SECONDS*60,tleft+180)
    float(s.x-6,s.y-18,"+3s",4)
    burst(s.x,s.y,16,{3,4,12},2.4)
    play_sfx(9,"C-5",30)
   else
    burst(s.x,s.y,8,{4,12,11})
    play_sfx(8,({"C-5","D-5","E-5","G-5","A-5","C-6","D-6","E-6"})[mult],20)
   end
   float(s.x-6,s.y-6,"+"..pts,mult>=4 and 3 or 12)
   table.remove(sparks,i)
  elseif s.life<=0 then
   burst(s.x,s.y,4,{15,14})
   table.remove(sparks,i)
  end
 end
 local normal=0
 for _,s in ipairs(sparks) do if not s.gold then normal=normal+1 end end
 for _=normal+1,SPARKS_ON_FIELD do add_spark(false) end
 goldt=goldt+1
 if goldt>=GOLD_EVERY then goldt=0 add_spark(true) end

 -- mines bounce around the arena
 local ms=mine_speed()
 for _,m in ipairs(mines) do
  if m.warn>0 then
   m.warn=m.warn-1
  else
   m.x=m.x+m.dx*ms
   m.y=m.y+m.dy*ms
   if m.x<4 or m.x>W-5 then m.dx=-m.dx m.x=math.min(W-5,math.max(4,m.x)) end
   if m.y<TOP+4 or m.y>H-5 then m.dy=-m.dy m.y=math.min(H-5,math.max(TOP+4,m.y)) end
   if p.hurt==0 and p.dash==0 and dist(m,p)<7 then
    shields=shields-1
    hits=hits+1
    mult,combo=1,0
    p.hurt=HURT_FRAMES
    shake=14
    burst(p.x,p.y,18,{2,3,12},2.6)
    float(p.x-8,p.y-12,"OUCH",2)
    play_sfx(10,"C-3",30)
    if shields<=0 then end_round(2) return end
   end
  end
 end
 if tleft<=600 and tleft>0 and tleft%60==0 and tleft<=300 then play_sfx(14,"C-6",8) end
 if tleft<=0 then tleft=0 end_round(1) end
end

local function update_fx()
 for i=#parts,1,-1 do
  local q=parts[i]
  q.x,q.y,q.vx,q.vy,q.life=q.x+q.vx,q.y+q.vy,q.vx*0.92,q.vy*0.92,q.life-1
  if q.life<=0 then table.remove(parts,i) end
 end
 for i=#floats,1,-1 do
  local f=floats[i]
  f.y,f.life=f.y-0.4,f.life-1
  if f.life<=0 then table.remove(floats,i) end
 end
 for _,s in ipairs(stars) do
  s.x=s.x-s.s
  if s.x<0 then s.x=s.x+W end
 end
 if shake>0 then
  shake=shake-1
  ox,oy=math.floor(rr(-2,2)*shake/6+0.5),math.floor(rr(-2,2)*shake/6+0.5)
 else ox,oy=0,0 end
end

-- ===== draw =====
local function ctext(txt,y,c,scale,small)
 local w=print(txt,0,-40,c,false,scale or 1,small or false)
 print(txt,(W-w)//2+ox,y+oy,c,false,scale or 1,small or false)
end

local function draw_stars()
 for _,s in ipairs(stars) do pix(math.floor(s.x)+ox,math.floor(s.y)+oy,s.c) end
end

local function draw_world()
 rectb(0+ox,TOP+oy,W,H-TOP,8)
 for _,s in ipairs(sparks) do
  if s.life>60 or (s.life//4)%2==0 then
   if s.gold then
    circb(math.floor(s.x)+ox,math.floor(s.y)+oy,6+(t//4)%3,3)
    spr(5,math.floor(s.x)-4+ox,math.floor(s.y)-4+oy,0)
   else
    spr(((t+s.ph)//12)%2==0 and 3 or 4,math.floor(s.x)-4+ox,math.floor(s.y)-4+oy,0)
   end
  end
 end
 for _,m in ipairs(mines) do
  local x,y=math.floor(m.x)+ox,math.floor(m.y)+oy
  if m.warn>0 then
   if (m.warn//6)%2==0 then circb(x,y,5,2) print("!",x-1,y-3,2) end
  else
   spr(((t+m.ph)//8)%2==0 and 6 or 7,x-4,y-4,0)
  end
 end
 for i=#p.trail,2,-1 do
  local q=p.trail[i]
  local c=p.dash>0 and 11 or ({10,9,9,8,8,8,8})[i]
  circ(math.floor(q.x)+ox,math.floor(q.y)+oy,p.dash>0 and 2 or 1,c)
 end
 if p.hurt==0 or (p.hurt//4)%2==0 then
  spr(p.hurt>HURT_FRAMES-20 and 2 or 1,math.floor(p.x)-4+ox,math.floor(p.y)-4+oy,0,1,p.fx<0 and 1 or 0)
 end
 for _,q in ipairs(parts) do pix(math.floor(q.x)+ox,math.floor(q.y)+oy,q.c) end
 for _,f in ipairs(floats) do print(f.txt,math.floor(f.x)+ox,math.floor(f.y)+oy,f.c,false,1,true) end
end

local function draw_hud()
 rect(0,0,W,TOP-1,8)
 print("SCORE "..score,2,2,12,true,1,true)
 local mc=mult>=6 and 3 or (mult>=3 and 4 or 13)
 print("x"..mult,58,2,mc,true,1,false)
 if combo>0 then rect(72,3,combo*34//COMBO_FRAMES,3,mc) end
 local secs=(tleft+59)//60
 local tc=12
 if secs<=10 and (t//8)%2==0 then tc=2 end
 ctext(string.format("%d",secs),2,tc)
 for i=1,SHIELDS do spr(i<=shields and 8 or 9,W-10*i-2,1,0) end
 if tier>0 then print("LV"..(tier+1),W-10*SHIELDS-22,2,13,true,1,true) end
end

local function draw_title()
 draw_stars()
 local bob=math.sin(t/20)*3
 ctext("SPARK",18+bob,4,3)
 ctext("SKIMMER",38+bob,11,3)
 for i=0,4 do
  local a=t/30+i*1.2566
  spr(((t//10+i)%2==0) and 3 or 4,W//2-4+math.floor(math.cos(a)*26),76+math.floor(math.sin(a)*10),0)
 end
 spr(1,W//2-8,70,0,2)
 ctext("chain sparks for up to x"..MAX_MULT.."  -  dodge the mines",94,13,1,true)
 ctext(ROUND_SECONDS.." second rounds   arrows move   Z dash",102,14,1,true)
 if best>0 then ctext("SESSION BEST "..best,112,3,1,true) end
 if (t//20)%2==0 then ctext("PRESS Z TO START",124,12) end
end

local function draw_over()
 draw_stars()
 draw_world()
 draw_hud()
 rect(36,26,168,90,0)
 rectb(36,26,168,90,newbest==1 and 4 or 12)
 ctext(reason==1 and "TIME!" or "WRECKED!",32,reason==1 and 11 or 2,2)
 if shown<score then shown=math.min(score,shown+math.max(1,score//40)) end
 ctext("SCORE "..shown,52,12,1)
 ctext("BEST "..best,62,13,1)
 if newbest==1 and (t//6)%2==0 then ctext("NEW BEST!",72,4,1) end
 ctext(taken.." sparks   best chain x"..combomax.."   "..goldn.." gold",84,14,1,true)
 if t>45 and (t//20)%2==0 then ctext("Z: RETRY",100,12) end
end

local function write_dbg()
 local v={scene=scene,score=score,best=best,mult=mult,shields=shields,tleft=tleft,
  px=math.floor(p.x or 0),py=math.floor(p.y or 0),sx=0xffff,sy=0xffff,mx=0xffff,my=0xffff,
  mines=#mines,tier=tier,taken=taken,hits=hits,rounds=rounds,dashing=(p.dash or 0)>0 and 1 or 0,
  newbest=newbest,last_sfx=lastsfx,sfx_count=sfxn,round_len=ROUND_SECONDS,combo_max=combomax,
  gold=goldn,reason=reason,gframe=t,gx=0xffff,gy=0xffff}
 if scene==1 then
  local bs,bm=999,999
  for _,s in ipairs(sparks) do
   local d=dist(s,p)
   if d<bs then bs,v.sx,v.sy=d,math.floor(s.x),math.floor(s.y) end
   if s.gold then v.gx,v.gy=math.floor(s.x),math.floor(s.y) end
  end
  for _,m in ipairs(mines) do
   local d=dist(m,p)
   if m.warn==0 and d<bm then bm,v.mx,v.my=d,math.floor(m.x),math.floor(m.y) end
  end
 end
 poke(DBG,83) poke(DBG+1,75) poke(DBG+2,77) poke(DBG+3,49)   -- "SKM1"
 local o=4
 for _,f in ipairs(DBGF) do
  local x=math.floor(v[f[1]])
  for i=0,f[2]-1 do poke(DBG+o+i,(x>>(8*i))&0xff) end
  o=o+f[2]
 end
end

music(0,0,0,true)

function TIC()
 if scene==0 then
  t=t+1
  if btnp(4) then start_round() end
 elseif scene==1 then
  update_play()
 else
  t=t+1
  if t>45 and btnp(4) then start_round() end
 end
 update_fx()
 cls(0)
 if scene==0 then draw_title()
 elseif scene==1 then draw_stars() draw_world() draw_hud()
 else draw_over() end
 write_dbg()
end

-- <TILES>
-- 001:0088880008bbbb808bcbbbb88bfbbfb88bbbbbb88abbbba808aaaa8000888800
-- 002:0022220002cccc202cc3ccc22c2cc2c22cccccc223cccc320233332000222200
-- 003:000c00000004000000434000c44c44c00043400000040000000c000000000000
-- 004:000000000004000000040000044c440000040000000400000000000000000000
-- 005:0003000000343000034c430034ccc430034c4300003430000003000000000000
-- 006:d00000d00d222d000232220002222200022222000d222d00d00000d000000000
-- 007:000d00000022200002322200d22222d00222220000222000000d000000000000
-- 008:0660660065565560655555606555556006555600006560000006000000000000
-- 009:000000000e0e0000e0e0e0000e0e0000e0e0e0000e0e00000000000000000000
-- </TILES>

-- <WAVES>
-- 000:ffffffffffffffff0000000000000000
-- 001:0123456789abcdeffedcba9876543210
-- 002:00112233445566778899aabbccddeeff
-- 003:ffffffff000000000000000000000000
-- </WAVES>

-- <SFX>
-- 000:430053006300730083009300a300b300c300c300d300d300e300e300e300f300f300f300f300f300f300f300f300f300f300f300f300f300f300f300400000000000
-- 001:210021003100410051006100710081009100a100b100c100d100e100f100f100f100f100f100f100f100f100f100f100f100f100f100f100f100f100400000000000
-- 002:8400b400d400e400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400400000000000
-- 008:20002000304030404070507070c090c0b000d000e040f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000400000000000
-- 009:13001340237023c03370334043005340637073c083709340a300b340c370d3c0e370f300f300f300f300f300f300f300f300f300f300f300f300f300400000000000
-- 010:0400040f140e240d340c440b540a6409740884089408a408b408c408d408e408f400f400f400f400f400f400f400f400f400f400f400f400f400f400400000000000
-- 011:5407640674059404b403d402e401f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400f400400000000000
-- 012:30003000400040705070607070c08000a000c000e070f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000400000000000
-- 013:22c022c022c032c032703270427042705230523062306230720072c082c082c092c09270a270a270b270b230c230c230d230d200e2c0e2c0f200f200400000000000
-- 014:600070009000c000e000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000f000400000000000
-- 015:33003340337043c043005340537063c0730083409370a3c0b300c340d370e3c0f300f300f300f300f300f300f300f300f300f300f300f300f300f300400000000000
-- </SFX>

-- <PATTERNS>
-- 000:800008000000000000000000b00008000000000000000000d00008000000000000000000b00008000000000000000000800008000000000000000000600008000000000000000000400008000000000000000000600008000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
-- 001:800008000000000000000000b00008000000000000000000d0000800000000000000000040000a000000000000000000f00008000000000000000000b00008000000000000000000d00008000000d00008000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
-- 002:d00014000000000000000000d00016000000000000000000d00014000000000000000000d00016000000000000000000900014000000000000000000900016000000000000000000b00014000000000000000000b00016000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
-- 003:d00014000000000000000000d00016000000000000000000d00014000000000000000000d00016000000000000000000800014000000000000000000800016000000000000000000800014000000000000000000b00014000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
-- 004:00000000000040002c00000000000000000040002c00000000000000000040002c00000000000000000040002c00000000000000000040002c00000000000000000040002c00000000000000000040002c00000000000000000040002c000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
-- </PATTERNS>

-- <TRACKS>
-- 000:1c0500201500000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200
-- </TRACKS>

-- <PALETTE>
-- 000:1a1c2c5d275db13e53ef7d57ffcd75a7f07038b76425717929366f3b5dc941a6f673eff7f4f4f494b0c2566c86333c57
-- </PALETTE>
