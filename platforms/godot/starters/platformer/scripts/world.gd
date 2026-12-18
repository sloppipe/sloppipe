class_name World
extends RefCounted
## One level in play: the ember, its movement, enemies, platforms, hazards, pickups, checkpoints
## and the goal. Pure and deterministic: no nodes, no Input, no wall-clock time. main.gd feeds
## one input dictionary per physics frame into step(); the view only reads. snapshot()/restore()
## copy the whole mutable state, so tests and the autopilot can branch a run and replay it.
##
## Input per frame: {"x": -1..1, "jump": held, "jump_pressed": edge, "dash_pressed": edge}

const TILE := 24
const STOMP_SLACK := 8.0       # px: how far into an enemy's top a falling ember still counts as a stomp
const MOVER_H := 12.0

## Everything that changes during play (snapshot/restore copy exactly these).
const SNAP := ["pos", "vel", "prev_pos", "grounded", "air_frames", "since_press", "jumping", "facing",
	"has_dash", "dash_left", "dash_dir", "dash_cool", "dash_spent", "riding", "state", "dead_left", "frames",
	"deaths", "jumps", "coyote_jumps", "buffered_jumps", "dashes", "stomps", "smashed", "checkpoint",
	"checkpoints_hit", "got_shards", "gem_taken", "broken", "enemies", "movers", "icicles", "waves",
	"boss_beaten", "death_cause", "death_pos"]

var level: LevelData
var t: Tuning
var defs: EnemyDefs

var pos := Vector2.ZERO            # top-left of the ember's body
var vel := Vector2.ZERO
var prev_pos := Vector2.ZERO
var grounded := false
var air_frames := 0                # frames since last standing on something (0 = standing)
var since_press := 999             # frames since jump was pressed (999 = no press pending)
var jumping := false               # rising from a jump: jump-cut applies, coyote does not
var facing := 1
var has_dash := false
var dash_left := 0
var dash_dir := 1
var dash_cool := 0
var dash_spent := false            # one dash per air time
var riding := -1                   # index of the moving platform stood on
var state := "play"                # play | dead | clear
var dead_left := 0
var frames := 0
var deaths := 0
var jumps := 0
var coyote_jumps := 0
var buffered_jumps := 0
var dashes := 0
var stomps := 0
var smashed := 0
var checkpoint := Vector2i.ZERO
var checkpoints_hit := 0
var got_shards: Dictionary = {}
var gem_taken: Dictionary = {}
var broken: Dictionary = {}
var enemies: Array[Dictionary] = []
var movers: Array[Dictionary] = []
var icicles: Array[Dictionary] = []
var waves: Array[Dictionary] = []
var boss_beaten := false
var death_cause := ""
var death_pos := Vector2.ZERO
var events: PackedStringArray = PackedStringArray()   # what happened this frame (for sound and juice)


func _init(lvl: LevelData, tuning: Tuning, enemy_defs: EnemyDefs, has_dash_already: bool = false) -> void:
	level = lvl
	t = tuning
	defs = enemy_defs
	has_dash = has_dash_already
	checkpoint = level.start
	for m: Dictionary in level.movers:
		var a := Vector2(Vector2i(m["from"]) * TILE)
		var b := Vector2(Vector2i(m["to"]) * TILE)
		movers.append({"a": a, "b": b, "pos": a, "dir": 1, "wait": 0, "delta": Vector2.ZERO})
	_reset_hazards()
	_place_at(checkpoint)
	grounded = true


# ------------------------------------------------------------------ helpers

static func key(c: Vector2i) -> String:
	return "%d,%d" % [c.x, c.y]


func cell_of(p: Vector2) -> Vector2i:
	return Vector2i(floori(p.x / TILE), floori(p.y / TILE))


func body() -> Rect2:
	return Rect2(pos, Vector2(t.body_w, t.body_h))


func center() -> Vector2:
	return pos + Vector2(t.body_w, t.body_h) * 0.5


func solid(c: Vector2i) -> bool:
	return level.is_rock(c) and not broken.has(key(c))


func mover_rect(m: Dictionary) -> Rect2:
	return Rect2(Vector2(m["pos"]), Vector2(TILE * 3, MOVER_H))


func goal_open() -> bool:
	return level.boss_id == "" or boss_beaten


func shards_got() -> int:
	return got_shards.size()


## Level time after the clock-shard bonus, in frames.
func result_frames() -> int:
	return maxi(0, frames - shards_got() * t.shard_bonus_frames)


func _place_at(c: Vector2i) -> void:
	pos = Vector2(c.x * TILE + (TILE - t.body_w) * 0.5, (c.y + 1) * TILE - t.body_h)
	prev_pos = pos
	vel = Vector2.ZERO


func _reset_hazards() -> void:
	enemies.clear()
	for e: Dictionary in level.enemies:
		var id: String = e["id"]
		var c: Vector2i = e["cell"]
		var w := defs.num(id, "w", 20.0)
		var h := defs.num(id, "h", 14.0)
		var p := Vector2(c.x * TILE + (TILE - w) * 0.5, (c.y + 1) * TILE - h)
		enemies.append({"id": id, "kind": defs.behaviour(id), "pos": p, "home": p, "vel": Vector2.ZERO, "w": w, "h": h,
			"alive": true, "dir": -1, "phase": 0.0, "t": 0, "hp": int(defs.num(id, "hp", 1.0)), "mode": "idle",
			"timer": int(defs.num(id, "idle_frames", 60.0)), "grounded": true})
	icicles.clear()
	for c: Vector2i in level.icicles:
		icicles.append({"cell": c, "pos": Vector2(c.x * TILE + 7, c.y * TILE), "mode": "hang", "timer": 0, "vy": 0.0})
	waves.clear()


# ------------------------------------------------------------------ the frame

func step(inp: Dictionary) -> void:
	events = PackedStringArray()
	if state == "clear":
		return
	frames += 1
	_update_movers()
	if state == "dead":
		dead_left -= 1
		if dead_left <= 0:
			_respawn()
		return
	_update_enemies()
	_update_icicles()
	_update_waves()
	_update_player(inp)
	_contacts(inp)


func _update_player(inp: Dictionary) -> void:
	var x_in := clampf(float(inp.get("x", 0.0)), -1.0, 1.0)
	var held := bool(inp.get("jump", false))
	if absf(x_in) > 0.01:
		facing = 1 if x_in > 0.0 else -1
	since_press = 0 if bool(inp.get("jump_pressed", false)) else mini(since_press + 1, 999)
	prev_pos = pos
	# ride a moving platform
	if riding >= 0:
		var d: Vector2 = movers[riding]["delta"]
		_move_x(d.x)
		pos.y += d.y
	dash_cool = maxi(0, dash_cool - 1)
	if bool(inp.get("dash_pressed", false)) and has_dash and dash_left == 0 and dash_cool == 0 and not dash_spent:
		dash_left = t.dash_frames
		dash_dir = (1 if x_in > 0.0 else -1) if absf(x_in) > 0.01 else facing
		dashes += 1
		jumping = false
		if not grounded:
			dash_spent = true
		events.append("dash")
	if dash_left > 0:
		dash_left -= 1
		vel = Vector2(dash_dir * t.dash_speed, 0.0)
		if dash_left == 0:
			dash_cool = t.dash_cooldown_frames
			vel.x = dash_dir * t.run_speed
	else:
		var target := x_in * t.run_speed
		var rate: float
		if grounded:
			rate = t.ground_accel if absf(x_in) > 0.01 else t.ground_decel
		else:
			rate = t.air_accel if absf(x_in) > 0.01 else t.air_decel
		vel.x = move_toward(vel.x, target, rate)
		var can_jump := grounded or (air_frames <= t.coyote_frames and not jumping)
		if since_press <= t.jump_buffer_frames and can_jump:
			jumps += 1
			if not grounded:
				coyote_jumps += 1
			if since_press > 0:
				buffered_jumps += 1
			vel.y = t.jump_velocity
			jumping = true
			grounded = false
			riding = -1
			since_press = 999
			events.append("jump")
		if jumping and not held and vel.y < t.jump_cut_velocity:
			vel.y = t.jump_cut_velocity
		var g := t.gravity_rise if (vel.y < 0.0 and held and jumping) else t.gravity_fall
		vel.y = minf(vel.y + g, t.max_fall)
	var was := grounded
	grounded = false
	riding = -1
	_move_x(vel.x)
	_move_y(vel.y)
	if grounded:
		air_frames = 0
		jumping = false
		dash_spent = false
		if not was:
			events.append("land")
	else:
		air_frames = mini(air_frames + 1, 999)


func _move_x(dx: float) -> void:
	if dx == 0.0:
		return
	pos.x += dx
	var top := floori(pos.y / TILE)
	var bottom := floori((pos.y + t.body_h - 0.01) / TILE)
	var cx := floori((pos.x + t.body_w - 0.01) / TILE) if dx > 0.0 else floori(pos.x / TILE)
	var blocked := false
	for cy in range(top, bottom + 1):
		var c := Vector2i(cx, cy)
		if not solid(c):
			continue
		if dash_left > 0 and level.tile(c) == "X":
			broken[key(c)] = true
			smashed += 1
			events.append("smash")
			continue
		blocked = true
	if blocked:
		pos.x = cx * TILE - t.body_w if dx > 0.0 else (cx + 1) * TILE
		vel.x = 0.0


func _move_y(dy: float) -> void:
	var old_bottom := pos.y + t.body_h
	pos.y += dy
	var left := floori(pos.x / TILE)
	var right := floori((pos.x + t.body_w - 0.01) / TILE)
	if dy > 0.0:
		var bottom := pos.y + t.body_h
		var cy := floori((bottom - 0.01) / TILE)
		for cx in range(left, right + 1):
			var c := Vector2i(cx, cy)
			if solid(c) or (level.tile(c) == "=" and old_bottom <= cy * TILE + 0.01):
				pos.y = cy * TILE - t.body_h
				vel.y = 0.0
				grounded = true
				return
		for i in range(movers.size()):
			var r := mover_rect(movers[i])
			if pos.x + t.body_w > r.position.x and pos.x < r.end.x and old_bottom <= r.position.y + 0.01 and bottom >= r.position.y:
				pos.y = r.position.y - t.body_h
				vel.y = 0.0
				grounded = true
				riding = i
				return
	elif dy < 0.0:
		var cy := floori(pos.y / TILE)
		for cx in range(left, right + 1):
			if solid(Vector2i(cx, cy)):
				pos.y = (cy + 1) * TILE
				vel.y = 0.0
				if jumping:
					events.append("bonk")
				return


# ------------------------------------------------------------------ world things

func _update_movers() -> void:
	for m: Dictionary in movers:
		var p: Vector2 = m["pos"]
		var before := p
		if int(m["wait"]) > 0:
			m["wait"] = int(m["wait"]) - 1
		else:
			var target: Vector2 = m["b"] if int(m["dir"]) > 0 else m["a"]
			p = p.move_toward(target, t.mover_speed)
			if p == target:
				m["dir"] = -int(m["dir"])
				m["wait"] = t.mover_wait_frames
		m["pos"] = p
		m["delta"] = p - before


func _update_enemies() -> void:
	for e: Dictionary in enemies:
		if not bool(e["alive"]):
			continue
		match str(e["kind"]):
			"walker":
				_walker(e)
			"flyer":
				_flyer(e)
			"boss":
				_boss(e)


func _walker(e: Dictionary) -> void:
	var id: String = e["id"]
	var p: Vector2 = e["pos"]
	var w: float = e["w"]
	var h: float = e["h"]
	var dir := int(e["dir"])
	var front_x := p.x + w + 1.0 if dir > 0 else p.x - 1.0
	var mid := cell_of(Vector2(front_x, p.y + h * 0.5))
	var below := cell_of(Vector2(front_x, p.y + h + 2.0))
	var floor_ahead := solid(below) or level.tile(below) == "="
	if solid(mid) or level.tile(mid) == "^" or (bool(e["grounded"]) and not floor_ahead):
		dir = -dir
	p.x += dir * defs.num(id, "speed", 0.8)
	var vy := minf(Vector2(e["vel"]).y + t.gravity_fall, t.max_fall)
	p.y += vy
	e["grounded"] = false
	var cy := floori((p.y + h - 0.01) / TILE)
	for cx in range(floori(p.x / TILE), floori((p.x + w - 0.01) / TILE) + 1):
		var c := Vector2i(cx, cy)
		if solid(c) or level.tile(c) == "=":
			p.y = cy * TILE - h
			vy = 0.0
			e["grounded"] = true
			break
	if p.y > level.height * TILE + 40:
		e["alive"] = false
	e["pos"] = p
	e["vel"] = Vector2(dir, vy)
	e["dir"] = dir


func _flyer(e: Dictionary) -> void:
	var id: String = e["id"]
	var span := defs.num(id, "range_tiles", 3.0) * TILE
	var ph := float(e["phase"]) + defs.num(id, "speed", 1.0)
	e["phase"] = fmod(ph, span * 4.0)
	var k := fmod(ph, span * 4.0)
	var off := k - span if k < span * 2.0 else span * 3.0 - k
	e["dir"] = 1 if k < span * 2.0 else -1
	e["t"] = int(e["t"]) + 1
	var bob := sin(TAU * float(e["t"]) / defs.num(id, "bob_frames", 90.0)) * defs.num(id, "bob_px", 12.0)
	var home: Vector2 = e["home"]
	e["pos"] = Vector2(home.x + off, home.y - 6.0 + bob)


## Boss loop: idle -> telegraph (crouch) -> leap at the ember -> slam (two ground shockwaves)
## -> dazed (its head can be stomped) -> idle. Each hit makes it quicker.
func _boss(e: Dictionary) -> void:
	var id: String = e["id"]
	var hp_max := defs.num(id, "hp", 3.0)
	var anger := 1.0 - 0.18 * (hp_max - float(e["hp"]))   # 1.0, 0.82, 0.64
	var p: Vector2 = e["pos"]
	var v: Vector2 = e["vel"]
	var w: float = e["w"]
	var h: float = e["h"]
	e["timer"] = int(e["timer"]) - 1
	match str(e["mode"]):
		"idle":
			e["dir"] = 1 if center().x > p.x + w * 0.5 else -1
			if int(e["timer"]) <= 0:
				e["mode"] = "tele"
				e["timer"] = int(defs.num(id, "telegraph_frames", 30.0) * anger)
		"tele":
			if int(e["timer"]) <= 0:
				e["mode"] = "leap"
				var dist := absf(center().x - (p.x + w * 0.5))
				v = Vector2(int(e["dir"]) * minf(defs.num(id, "leap_speed", 4.0), dist / 40.0 + 0.5), defs.num(id, "leap_velocity", -9.0))
				e["grounded"] = false
				events.append("boss_leap")
		"leap":
			v.y = minf(v.y + t.gravity_fall * 0.8, t.max_fall)
			p.x += v.x
			var cx := floori((p.x + w) / TILE) if v.x > 0.0 else floori(p.x / TILE)
			for cy in range(floori(p.y / TILE), floori((p.y + h - 0.01) / TILE) + 1):
				if solid(Vector2i(cx, cy)):
					p.x = cx * TILE - w - 0.01 if v.x > 0.0 else (cx + 1) * TILE + 0.01
					v.x = 0.0
					break
			p.y += v.y
			var cy2 := floori((p.y + h - 0.01) / TILE)
			if v.y > 0.0:
				for cx2 in range(floori(p.x / TILE), floori((p.x + w - 0.01) / TILE) + 1):
					if solid(Vector2i(cx2, cy2)):
						p.y = cy2 * TILE - h
						v = Vector2.ZERO
						e["mode"] = "daze"
						e["timer"] = int(defs.num(id, "daze_frames", 90.0) * (0.75 + 0.25 * anger))
						var ground := p.y + h
						waves.append({"pos": Vector2(p.x - 4.0, ground), "dir": -1, "life": 240})
						waves.append({"pos": Vector2(p.x + w + 4.0, ground), "dir": 1, "life": 240})
						events.append("slam")
						break
		"daze":
			if int(e["timer"]) <= 0:
				e["mode"] = "idle"
				e["timer"] = int(defs.num(id, "idle_frames", 60.0) * anger)
		"hurt":
			if int(e["timer"]) <= 0:
				e["mode"] = "idle"
				e["timer"] = int(defs.num(id, "idle_frames", 60.0) * anger * 0.5)
	e["pos"] = p
	e["vel"] = v


func _update_icicles() -> void:
	var c := center()
	for ic: Dictionary in icicles:
		var p: Vector2 = ic["pos"]
		match str(ic["mode"]):
			"hang":
				if state == "play" and absf(c.x - (p.x + 5.0)) < t.icicle_trigger_tiles * TILE and c.y > p.y and c.y - p.y < 10 * TILE:
					ic["mode"] = "shake"
					ic["timer"] = t.icicle_shake_frames
					events.append("crack")
			"shake":
				ic["timer"] = int(ic["timer"]) - 1
				if int(ic["timer"]) <= 0:
					ic["mode"] = "fall"
			"fall":
				var vy := minf(float(ic["vy"]) + t.icicle_gravity, t.icicle_max_fall)
				p.y += vy
				ic["vy"] = vy
				ic["pos"] = p
				var tip := cell_of(p + Vector2(5.0, 18.0))
				var tt := level.tile(tip)
				if (solid(tip) or tt == "=" or tt == "^") and tip.y > Vector2i(ic["cell"]).y or p.y > level.height * TILE:
					ic["mode"] = "gone"
					events.append("shatter")


func _update_waves() -> void:
	var speed := defs.num(level.boss_id, "wave_speed", 3.0) if level.boss_id != "" else 3.0
	var keep: Array[Dictionary] = []
	for wv: Dictionary in waves:
		var p: Vector2 = wv["pos"]
		p.x += int(wv["dir"]) * speed
		wv["pos"] = p
		wv["life"] = int(wv["life"]) - 1
		var ahead := cell_of(Vector2(p.x + int(wv["dir"]) * 6.0, p.y - 8.0))
		if int(wv["life"]) > 0 and not solid(ahead):
			keep.append(wv)
	waves = keep


func _contacts(inp: Dictionary) -> void:
	var b := body()
	var hit := b.grow(-2.0)
	var moved_down := pos.y > prev_pos.y
	var old_bottom := prev_pos.y + t.body_h
	for e: Dictionary in enemies:
		if not bool(e["alive"]):
			continue
		var er := Rect2(Vector2(e["pos"]), Vector2(float(e["w"]), float(e["h"])))
		if not b.intersects(er):
			continue
		var is_boss := str(e["kind"]) == "boss"
		var stompable := str(e["mode"]) == "daze" if is_boss else bool(defs.defs[str(e["id"])].get("stompable", true))
		if stompable and moved_down and old_bottom <= er.position.y + STOMP_SLACK:
			_stomp(e, inp)
			continue
		if is_boss and str(e["mode"]) in ["daze", "hurt"]:
			continue
		if hit.intersects(er.grow(-2.0)):
			_die(str(e["id"]))
			return
	# spikes under or beside the body
	for cy in range(floori(hit.position.y / TILE), floori(hit.end.y / TILE) + 1):
		for cx in range(floori(hit.position.x / TILE), floori(hit.end.x / TILE) + 1):
			if level.tile(Vector2i(cx, cy)) == "^":
				var sr := Rect2(cx * TILE + 3, cy * TILE + TILE * 0.5, TILE - 6, TILE * 0.5)
				if hit.intersects(sr):
					_die("spikes")
					return
	for ic: Dictionary in icicles:
		if str(ic["mode"]) in ["fall", "shake"]:
			if hit.intersects(Rect2(Vector2(ic["pos"]), Vector2(10, 18))):
				_die("icicle")
				return
	for wv: Dictionary in waves:
		var wp: Vector2 = wv["pos"]
		if hit.intersects(Rect2(wp.x - 7.0, wp.y - 18.0, 14.0, 18.0)):
			_die("shockwave")
			return
	if pos.y > level.height * TILE + t.pit_margin:
		_die("pit")
		return
	# pickups
	for c: Vector2i in level.shards:
		if not got_shards.has(key(c)) and b.intersects(_cell_rect(c).grow(-4.0)):
			got_shards[key(c)] = true
			events.append("shard")
	for c: Vector2i in level.gems:
		if not gem_taken.has(key(c)) and b.intersects(_cell_rect(c).grow(-3.0)):
			gem_taken[key(c)] = true
			has_dash = true
			events.append("unlock")
	for c: Vector2i in level.checkpoints:
		if c != checkpoint and b.intersects(_cell_rect(c)):
			checkpoint = c
			checkpoints_hit += 1
			events.append("checkpoint")
	if goal_open() and b.intersects(_cell_rect(level.goal)):
		state = "clear"
		events.append("clear")


func _cell_rect(c: Vector2i) -> Rect2:
	return Rect2(Vector2(c * TILE), Vector2(TILE, TILE))


func _stomp(e: Dictionary, inp: Dictionary) -> void:
	stomps += 1
	vel.y = t.stomp_bounce_held if bool(inp.get("jump", false)) else t.stomp_bounce
	jumping = false
	dash_spent = false
	pos.y = minf(pos.y, Vector2(e["pos"]).y - t.body_h)
	if str(e["kind"]) == "boss":
		e["hp"] = int(e["hp"]) - 1
		events.append("boss_hit")
		if int(e["hp"]) <= 0:
			e["alive"] = false
			e["mode"] = "dead"
			boss_beaten = true
			waves.clear()
			events.append("boss_down")
		else:
			e["mode"] = "hurt"
			e["timer"] = 40
	else:
		e["alive"] = false
		events.append("stomp")


func _die(cause: String) -> void:
	state = "dead"
	dead_left = t.respawn_frames
	deaths += 1
	death_cause = cause
	death_pos = center()
	dash_left = 0
	events.append("die")


func _respawn() -> void:
	state = "play"
	_reset_hazards()
	_place_at(checkpoint)
	grounded = true
	air_frames = 0
	jumping = false
	since_press = 999
	dash_left = 0
	dash_cool = 0
	dash_spent = false
	riding = -1
	events.append("respawn")


# ------------------------------------------------------------------ copies and predictions

func snapshot() -> Dictionary:
	var s: Dictionary = {}
	for n: String in SNAP:
		var v: Variant = get(n)
		s[n] = v.duplicate(true) if (typeof(v) == TYPE_ARRAY or typeof(v) == TYPE_DICTIONARY) else v
	return s


func restore(s: Dictionary) -> void:
	for n: String in SNAP:
		var v: Variant = s[n]
		if typeof(v) == TYPE_ARRAY:
			var arr: Array = get(n)
			arr.clear()
			for item: Variant in v:
				arr.append(item.duplicate(true) if typeof(item) == TYPE_DICTIONARY else item)
		elif typeof(v) == TYPE_DICTIONARY:
			set(n, (v as Dictionary).duplicate(true))
		else:
			set(n, v)


func copy() -> World:
	var w := World.new(level, t, defs, has_dash)
	w.restore(snapshot())
	return w


## Frames until the ember lands if jump is released now and nothing else changes (-1: not within 2 s).
func land_in() -> int:
	if grounded:
		return 0
	var y := pos.y
	var vy := vel.y
	if jumping and vy < t.jump_cut_velocity:
		vy = t.jump_cut_velocity
	var left := floori(pos.x / TILE)
	var right := floori((pos.x + t.body_w - 0.01) / TILE)
	for i in range(1, 121):
		var old_bottom := y + t.body_h
		vy = minf(vy + t.gravity_fall, t.max_fall)
		y += vy
		if vy <= 0.0:
			continue
		var cy := floori((y + t.body_h - 0.01) / TILE)
		for cx in range(left, right + 1):
			var c := Vector2i(cx, cy)
			if solid(c) or (level.tile(c) == "=" and old_bottom <= cy * TILE + 0.01):
				return i
	return -1
