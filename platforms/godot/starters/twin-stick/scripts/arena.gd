class_name Arena
extends RefCounted
## The whole game of one run, as a pure simulation: the lantern drone, its seed gun and upgrades,
## the waves, every enemy, spore, pickup and the score. main.gd calls step() once per physics
## frame with the input of that frame; nothing here reads the clock, the engine RNG or the scene,
## so the same seed and the same inputs always play out the same way (replays and the autopilot
## rely on it). Randomness comes from one integer LCG whose state is part of the run.
##
## Input of a frame: {"move": Vector2 (-1..1), "aim": Vector2, "fire": bool, "dash": bool (pressed)}.
## States: wave (fighting) -> clear (short beat) -> pick (choose an upgrade; choose(i)) -> rest ->
## next wave ... ; dead; won (campaign: the boss wave cleared).

const LEFT := 24.0
const TOP := 46.0
const RIGHT := 936.0
const BOTTOM := 524.0
const CENTER := Vector2(480, 285)
const PLANTERS: Array[Vector2] = [Vector2(250, 175), Vector2(710, 175), Vector2(250, 398), Vector2(710, 398)]
const PLANTER_R := 30.0
const MAX_SPAWN_TRIES := 10

var data: GameData
var mode := "campaign"               # campaign | endless
var run_seed := 1
var rng := 1

var pos := CENTER
var vel := Vector2.ZERO
var aim := Vector2.RIGHT
var hp := 3
var shield := false
var hurt_left := 0                   # invulnerable frames after a hit
var dash_left := 0                   # frames of dash movement left
var dash_iframes_left := 0           # invulnerable frames from the dash
var dash_cool := 0
var dash_dir := Vector2.RIGHT
var fire_cool := 0

var levels: Dictionary = {}          # upgrade id -> level taken
var stats: Dictionary = {}           # the weapon now (see _recalc)
var picks: Array[String] = []        # upgrades in the order taken

var enemies: Array[Dictionary] = []
var shots: Array[Dictionary] = []    # the drone's seeds
var spores: Array[Dictionary] = []   # enemy shots
var pickups: Array[Dictionary] = []
var warnings: Array[Dictionary] = [] # spawns about to appear (a sprout marks the spot)
var schedule: Array[Dictionary] = [] # spawns of this wave still to come, by frame

var state := "wave"
var wave_no := 0
var wave_frames := 0
var state_left := 0
var offers: Array[String] = []
var frames := 0
var score := 0
var kills := 0
var combo := 0
var mult := 1
var best_mult := 1
var hits_taken := 0
var dashes := 0
var bombs := 0
var shields_got := 0
var shots_fired := 0
var spawned := 0
var boss_seen := false
var boss_hp := 0.0
var boss_max := 0.0
var boss_down := false
var next_id := 1
var _new_enemies: Array[Dictionary] = []   # spawned mid-frame, joined at the end of the frame
var _new_shots: Array[Dictionary] = []
var spawn_log: Array[String] = []    # "wave:enemy@x,y" for every spawn (tests compare seeds)
var events: Array[Dictionary] = []   # this frame: {"e": name, "pos": Vector2, ...} for sound and juice


func _init(game_data: GameData, run_mode: String = "campaign", seed_value: int = 1) -> void:
	data = game_data
	mode = run_mode
	run_seed = seed_value
	rng = (seed_value * 7919 + 104729) & 0x7fffffff
	for i in range(3):
		_rand()
	hp = data.ti("player_hp")
	_recalc()
	_start_wave(1)


# ------------------------------------------------------------------ random

func _rand() -> int:
	rng = (rng * 1103515245 + 12345) & 0x7fffffff
	return rng >> 8


func randf01() -> float:
	return float(_rand() % 65536) / 65536.0


func _randi(n: int) -> int:
	return _rand() % n


# ------------------------------------------------------------------ weapon

## Weapon stats from the base tuning plus every upgrade level taken (they all stack).
func _recalc() -> void:
	var add := {}
	for k: String in GameData.STATS:
		add[k] = 0.0
	for id: String in levels.keys():
		var per: Dictionary = data.upgrades[id]["per_level"]
		for k: String in per.keys():
			add[k] = float(add[k]) + float(per[k]) * int(levels[id])
	stats = {
		"shots": 1 + int(add["shots"]),
		"cooldown": maxi(3, int(round(data.t("shot_cooldown") * maxf(0.2, 1.0 + float(add["cooldown_pct"]) / 100.0)))),
		"pierce": int(add["pierce"]),
		"bounce": int(add["bounce"]),
		"damage": data.t("shot_damage") + float(add["damage"]),
		"radius": data.t("shot_radius") + float(add["radius"]),
		"homing": float(add["homing"]),
		"burst": int(add["burst"]),
		"speed": data.t("shot_speed") * (1.0 + float(add["speed_pct"]) / 100.0),
		"range": int(round(data.t("shot_range") * (1.0 + float(add["range_pct"]) / 100.0))),
	}


func level_of(id: String) -> int:
	return int(levels.get(id, 0))


## Take upgrade `id` (no offer needed: tests and debugging use it directly).
func take(id: String) -> void:
	if not data.upgrades.has(id) or level_of(id) >= int(data.upgrades[id]["max"]):
		return
	levels[id] = level_of(id) + 1
	picks.append(id)
	_recalc()


## Pick offer i (0-2) in the pick state, then rest before the next wave.
func choose(i: int) -> bool:
	if state != "pick" or i < 0 or i >= offers.size():
		return false
	events.clear()
	take(offers[i])
	_ev("upgrade", pos, {"id": offers[i]})
	offers.clear()
	state = "rest"
	state_left = data.ti("rest_frames")
	return true


func _make_offers() -> Array[String]:
	var pool: Array[String] = []
	for id: String in data.upgrade_order:
		if level_of(id) < int(data.upgrades[id]["max"]):
			pool.append(id)
	var out: Array[String] = []
	while out.size() < 3 and not pool.is_empty():
		out.append(pool.pop_at(_randi(pool.size())))
	return out


# ------------------------------------------------------------------ the frame

func step(inp: Dictionary) -> void:
	events.clear()
	if state in ["dead", "won", "pick"]:
		return
	frames += 1
	_player(inp)
	_fire(inp)
	_flush()
	_update_shots()
	if state == "wave":
		_spawns()
	_update_enemies()
	_update_spores()
	_update_pickups()
	_contacts()
	_cleanup()
	if hurt_left > 0:
		hurt_left -= 1
	if dash_iframes_left > 0:
		dash_iframes_left -= 1
	if dash_cool > 0:
		dash_cool -= 1
	if fire_cool > 0:
		fire_cool -= 1
	_flow()


func _flow() -> void:
	match state:
		"wave":
			wave_frames += 1
			if schedule.is_empty() and warnings.is_empty() and enemies.is_empty():
				state = "clear"
				state_left = data.ti("wave_clear_frames")
				spores.clear()
				_ev("wave_clear", pos)
		"clear":
			state_left -= 1
			if state_left <= 0:
				if mode == "campaign" and wave_no >= data.boss_wave:
					state = "won"
					_ev("won", pos)
				else:
					offers = _make_offers()
					if offers.is_empty():
						state = "rest"
						state_left = data.ti("rest_frames")
					else:
						state = "pick"
		"rest":
			state_left -= 1
			if state_left <= 0:
				_start_wave(wave_no + 1)


func _start_wave(n: int) -> void:
	wave_no = n
	wave_frames = 0
	state = "wave"
	schedule.clear()
	var w := data.wave(n)
	var order := 0
	for s: Dictionary in w["spawns"]:
		for k in range(int(s["count"])):
			schedule.append({"enemy": str(s["enemy"]), "at": int(s["start"]) + k * int(s["every"]), "order": order})
			order += 1
	schedule.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		return int(a["at"]) < int(b["at"]) or (int(a["at"]) == int(b["at"]) and int(a["order"]) < int(b["order"])))
	_ev("wave_start", CENTER, {"wave": n})


func _ev(name: String, at: Vector2, extra: Dictionary = {}) -> void:
	var e := {"e": name, "pos": at}
	e.merge(extra)
	events.append(e)


# ------------------------------------------------------------------ the drone

func _player(inp: Dictionary) -> void:
	var move: Vector2 = inp.get("move", Vector2.ZERO)
	move = move.limit_length(1.0)
	var a: Vector2 = inp.get("aim", Vector2.ZERO)
	if a.length() > 0.1:
		aim = a.normalized()
	if dash_left > 0:
		dash_left -= 1
		vel = dash_dir * data.t("dash_speed")
	else:
		vel = vel.lerp(move * data.t("player_speed"), data.t("player_accel"))
		if bool(inp.get("dash", false)) and dash_cool == 0 and state != "pick":
			if move.length() > 0.2:
				dash_dir = move.normalized()
			elif vel.length() > 0.5:
				dash_dir = vel.normalized()
			else:
				dash_dir = aim
			dash_left = data.ti("dash_frames") - 1
			dash_iframes_left = data.ti("dash_iframes")
			dash_cool = data.ti("dash_cooldown") + data.ti("dash_frames")
			dashes += 1
			vel = dash_dir * data.t("dash_speed")
			_ev("dash", pos)
	pos += vel
	var r := data.t("player_radius")
	pos = pos.clamp(Vector2(LEFT + r, TOP + r), Vector2(RIGHT - r, BOTTOM - r))
	pos = _out_of_planters(pos, r)


func invulnerable() -> bool:
	return hurt_left > 0 or dash_iframes_left > 0


func _fire(inp: Dictionary) -> void:
	if not bool(inp.get("fire", false)) or fire_cool > 0:
		return
	fire_cool = int(stats["cooldown"])
	var n: int = stats["shots"]
	var spread := deg_to_rad(data.t("spread_deg"))
	for i in range(n):
		var ang := aim.angle() + (i - (n - 1) / 2.0) * spread
		_add_shot(pos + aim * 12.0, Vector2.from_angle(ang) * float(stats["speed"]), int(stats["range"]), false)
	shots_fired += 1
	_ev("shoot", pos)


func _add_shot(at: Vector2, v: Vector2, life: int, child: bool) -> void:
	_new_shots.append({"pos": at, "vel": v, "life": life, "pierce": int(stats["pierce"]), "bounce": int(stats["bounce"]),
		"dmg": float(stats["damage"]), "r": float(stats["radius"]), "hit": [], "child": child, "dead": false})


func _update_shots() -> void:
	for s: Dictionary in shots:
		if bool(s["dead"]):
			continue
		var v: Vector2 = s["vel"]
		if float(stats["homing"]) > 0.0:
			var tgt := _nearest_enemy(s["pos"], 280.0)
			if not tgt.is_empty():
				var want: float = (Vector2(tgt["pos"]) - Vector2(s["pos"])).angle()
				var turn := clampf(angle_difference(v.angle(), want), -float(stats["homing"]), float(stats["homing"]))
				v = v.rotated(turn)
		var p: Vector2 = Vector2(s["pos"]) + v
		var bounced := false
		if p.x < LEFT or p.x > RIGHT:
			v.x = -v.x
			bounced = true
		if p.y < TOP or p.y > BOTTOM:
			v.y = -v.y
			bounced = true
		for c: Vector2 in PLANTERS:
			if p.distance_to(c) < PLANTER_R + float(s["r"]):
				var nrm := (p - c).normalized()
				v = v.bounce(nrm)
				p = c + nrm * (PLANTER_R + float(s["r"]) + 0.5)
				bounced = true
		if bounced:
			if int(s["bounce"]) <= 0:
				s["dead"] = true
				_ev("seed_pop", p)
				continue
			s["bounce"] = int(s["bounce"]) - 1
			p = p.clamp(Vector2(LEFT, TOP), Vector2(RIGHT, BOTTOM))
			_ev("bounce", p)
		s["vel"] = v
		s["pos"] = p
		s["life"] = int(s["life"]) - 1
		if int(s["life"]) <= 0:
			s["dead"] = true
			continue
		for e: Dictionary in enemies:
			if bool(e["dead"]) or (s["hit"] as Array).has(int(e["id"])):
				continue
			if p.distance_to(e["pos"]) < float(e["r"]) + float(s["r"]):
				(s["hit"] as Array).append(int(e["id"]))
				_damage(e, float(s["dmg"]), bool(s["child"]))
				if int(s["pierce"]) > 0:
					s["pierce"] = int(s["pierce"]) - 1
				else:
					s["dead"] = true
					break


func _nearest_enemy(from: Vector2, within: float) -> Dictionary:
	var best: Dictionary = {}
	var bd := within
	for e: Dictionary in enemies:
		if bool(e["dead"]):
			continue
		var d := from.distance_to(e["pos"])
		if d < bd:
			bd = d
			best = e
	return best


# ------------------------------------------------------------------ enemies

func _spawns() -> void:
	while not schedule.is_empty() and int(schedule[0]["at"]) <= wave_frames:
		var s: Dictionary = schedule.pop_front()
		var id: String = s["enemy"]
		var boss := str(data.enemies[id]["behaviour"]) == "boss"
		var at := Vector2(480, 150) if boss else _spawn_point()
		warnings.append({"enemy": id, "pos": at, "left": data.ti("spawn_warn_frames") * (2 if boss else 1), "boss": boss})
		spawn_log.append("%d:%s@%d,%d" % [wave_no, id, int(at.x), int(at.y)])
	for w: Dictionary in warnings:
		w["left"] = int(w["left"]) - 1
		if int(w["left"]) <= 0:
			_spawn(str(w["enemy"]), w["pos"])
	warnings = warnings.filter(func(w: Dictionary) -> bool: return int(w["left"]) > 0)


## A random point just inside the arena edge, far enough from the drone and clear of planters.
func _spawn_point() -> Vector2:
	var at := CENTER
	var w := RIGHT - LEFT - 40.0
	var h := BOTTOM - TOP - 40.0
	for i in range(MAX_SPAWN_TRIES):
		var k := randf01() * 2.0 * (w + h)
		if k < w:
			at = Vector2(LEFT + 20.0 + k, TOP + 20.0)
		elif k < w + h:
			at = Vector2(RIGHT - 20.0, TOP + 20.0 + k - w)
		elif k < 2.0 * w + h:
			at = Vector2(RIGHT - 20.0 - (k - w - h), BOTTOM - 20.0)
		else:
			at = Vector2(LEFT + 20.0, BOTTOM - 20.0 - (k - 2.0 * w - h))
		at = at.round()
		if at.distance_to(pos) >= data.t("spawn_min_distance"):
			break
	return at


func _spawn(id: String, at: Vector2) -> Dictionary:
	var d: Dictionary = data.enemies[id]
	var w := data.wave(maxi(1, wave_no))
	var b := str(d["behaviour"])
	var hp_scale := float(w["hp"]) if b != "boss" else (1.0 + data.t("endless_hp_step") * maxi(0, wave_no - data.boss_wave))
	var e := {"id": next_id, "kind": id, "b": b, "pos": at, "vel": Vector2.ZERO, "hp": float(d["hp"]) * hp_scale,
		"max_hp": float(d["hp"]) * hp_scale, "r": float(d["radius"]), "spd": float(d["speed"]) * float(w["speed"]),
		"score": int(d["score"]), "mode": "walk", "t": 0, "dir": Vector2.ZERO, "phase": randf01() * TAU,
		"side": 1 if _randi(2) == 0 else -1, "flash": 0, "dead": false, "spin": 0.0}
	next_id += 1
	match b:
		"shooter":
			e["t"] = int(d["fire_every"]) / 2 + _randi(30)
		"boss":
			e["t"] = int(d["volley_every"])
			e["t2"] = int(d["summon_every"])
			boss_seen = true
			boss_max = float(e["max_hp"])
			boss_hp = boss_max
			_ev("boss", at)
	_new_enemies.append(e)
	spawned += 1
	_ev("spawn", at, {"kind": id})
	return e


func _update_enemies() -> void:
	for e: Dictionary in enemies:
		if bool(e["dead"]):
			continue
		var d: Dictionary = data.enemies[str(e["kind"])]
		var p: Vector2 = e["pos"]
		var to := pos - p
		var dist := to.length()
		var dir := to / dist if dist > 0.01 else Vector2.RIGHT
		var spd: float = e["spd"]
		var v := Vector2.ZERO
		if int(e["flash"]) > 0:
			e["flash"] = int(e["flash"]) - 1
		match str(e["b"]):
			"chaser", "splitter":
				v = dir * spd
			"weaver":
				e["phase"] = float(e["phase"]) + TAU / float(d["weave_frames"])
				v = dir.rotated(sin(float(e["phase"])) * deg_to_rad(float(d["weave_deg"]))) * spd
			"charger":
				v = _charger(e, d, dir, dist, spd)
			"shooter":
				var keep := float(d["keep_distance"])
				if dist > keep + 30.0:
					v = dir * spd
				elif dist < keep - 30.0:
					v = -dir * spd
				else:
					v = dir.orthogonal() * spd * int(e["side"])
				e["t"] = int(e["t"]) - 1
				if int(e["t"]) <= 0:
					e["t"] = int(d["fire_every"])
					_spore(p + dir * float(e["r"]), dir * float(d["shot_speed"]), float(d["shot_radius"]))
					_ev("spit", p)
				e["mode"] = "aim" if int(e["t"]) < 24 else "walk"
			"boss":
				v = _boss(e, d, dir, spd)
		var np := p + v
		var r: float = e["r"]
		if str(e["mode"]) == "charge" and (np.x < LEFT + r or np.x > RIGHT - r or np.y < TOP + r or np.y > BOTTOM - r):
			e["mode"] = "recover"
			e["t"] = int(d.get("recover_frames", 30))
			_ev("thud", np)
		np = np.clamp(Vector2(LEFT + r, TOP + r), Vector2(RIGHT - r, BOTTOM - r))
		if str(e["b"]) != "boss":
			np = _out_of_planters(np, r)
		e["vel"] = np - p
		e["pos"] = np
	# light separation so crowds read as crowds, not one blob (array order keeps it deterministic)
	for i in range(enemies.size()):
		var a: Dictionary = enemies[i]
		if str(a["b"]) == "boss":
			continue
		for j in range(i + 1, enemies.size()):
			var b: Dictionary = enemies[j]
			if str(b["b"]) == "boss":
				continue
			var dv: Vector2 = Vector2(a["pos"]) - Vector2(b["pos"])
			var min_d: float = float(a["r"]) + float(b["r"])
			var dl := dv.length()
			if dl < min_d and dl > 0.01:
				var push := dv / dl * (min_d - dl) * 0.25
				a["pos"] = Vector2(a["pos"]) + push
				b["pos"] = Vector2(b["pos"]) - push


func _charger(e: Dictionary, d: Dictionary, dir: Vector2, dist: float, spd: float) -> Vector2:
	match str(e["mode"]):
		"walk":
			if dist < float(d["charge_range"]):
				e["mode"] = "windup"
				e["t"] = int(d["windup_frames"])
				e["dir"] = dir
				_ev("windup", e["pos"])
			return dir * spd
		"windup":
			e["t"] = int(e["t"]) - 1
			if int(e["t"]) <= 0:
				e["mode"] = "charge"
				e["t"] = int(d["charge_frames"])
			return Vector2.ZERO
		"charge":
			e["t"] = int(e["t"]) - 1
			if int(e["t"]) <= 0:
				e["mode"] = "recover"
				e["t"] = int(d["recover_frames"])
			return Vector2(e["dir"]) * float(d["charge_speed"])
		"recover":
			e["t"] = int(e["t"]) - 1
			if int(e["t"]) <= 0:
				e["mode"] = "walk"
	return Vector2.ZERO


func _boss(e: Dictionary, d: Dictionary, dir: Vector2, spd: float) -> Vector2:
	var enraged := float(e["hp"]) < float(e["max_hp"]) * float(d["enrage_pct"]) / 100.0
	if enraged and str(e["mode"]) != "enraged":
		e["mode"] = "enraged"
		_ev("enrage", e["pos"])
	e["spin"] = float(e["spin"]) + (0.05 if enraged else 0.03)
	e["t"] = int(e["t"]) - 1
	if int(e["t"]) <= 0:
		e["t"] = int(float(d["volley_every"]) * (0.65 if enraged else 1.0))
		var n := int(d["volley_count"])
		for i in range(n):
			var ang := float(e["spin"]) + TAU * i / n
			_spore(Vector2(e["pos"]) + Vector2.from_angle(ang) * float(e["r"]), Vector2.from_angle(ang) * float(d["shot_speed"]), float(d["shot_radius"]))
		_ev("volley", e["pos"])
	e["t2"] = int(e["t2"]) - 1
	if int(e["t2"]) <= 0:
		e["t2"] = int(d["summon_every"])
		for i in range(int(d["summon_count"])):
			var off := Vector2.from_angle(TAU * i / int(d["summon_count"]) + float(e["spin"])) * (float(e["r"]) + 26.0)
			_spawn(str(d["summon"]), (Vector2(e["pos"]) + off).clamp(Vector2(LEFT + 12, TOP + 12), Vector2(RIGHT - 12, BOTTOM - 12)))
		_ev("summon", e["pos"])
	return dir * spd * (1.5 if enraged else 1.0)


func _spore(at: Vector2, v: Vector2, r: float) -> void:
	spores.append({"pos": at, "vel": v, "r": r, "dead": false})


func _update_spores() -> void:
	for s: Dictionary in spores:
		var p: Vector2 = Vector2(s["pos"]) + Vector2(s["vel"])
		s["pos"] = p
		if p.x < LEFT - 10 or p.x > RIGHT + 10 or p.y < TOP - 10 or p.y > BOTTOM + 10:
			s["dead"] = true
		for c: Vector2 in PLANTERS:
			if p.distance_to(c) < PLANTER_R:
				s["dead"] = true


func _damage(e: Dictionary, dmg: float, from_child: bool) -> void:
	if bool(e["dead"]):
		return
	e["hp"] = float(e["hp"]) - dmg
	e["flash"] = 5
	if str(e["b"]) == "boss":
		boss_hp = maxf(0.0, float(e["hp"]))
	_ev("hit", e["pos"], {"kind": e["kind"]})
	if float(e["hp"]) <= 0.0:
		_kill(e, from_child)


func _kill(e: Dictionary, from_child: bool) -> void:
	e["dead"] = true
	var d: Dictionary = data.enemies[str(e["kind"])]
	var p: Vector2 = e["pos"]
	kills += 1
	combo += 1
	mult = mini(data.ti("max_mult"), 1 + combo / data.ti("combo_per_mult"))
	best_mult = maxi(best_mult, mult)
	var gain := int(e["score"]) * mult
	score += gain
	_ev("kill", p, {"kind": e["kind"], "gain": gain, "mult": mult})
	match str(e["b"]):
		"splitter":
			for i in range(int(d["split_count"])):
				var c := _spawn(str(d["split_into"]), p + Vector2.from_angle(TAU * i / int(d["split_count"])) * 14.0)
				c["pos"] = Vector2(c["pos"]).clamp(Vector2(LEFT + 10, TOP + 10), Vector2(RIGHT - 10, BOTTOM - 10))
		"boss":
			boss_down = true
			boss_hp = 0.0
			for o: Dictionary in enemies:
				o["dead"] = true
			_new_enemies.clear()
			warnings.clear()
			schedule.clear()
			spores.clear()
			_ev("boss_down", p)
	if int(stats["burst"]) > 0 and not from_child:
		var n: int = stats["burst"]
		for i in range(n):
			_add_shot(p, Vector2.from_angle(TAU * i / n + 0.3).normalized() * float(stats["speed"]) * 0.8, 22, true)
	if str(e["b"]) != "boss" and _randi(100) < data.ti("drop_chance_pct"):
		pickups.append({"kind": "bomb" if _randi(2) == 0 else "shield", "pos": p, "life": data.ti("pickup_life")})
		_ev("drop", p)


# ------------------------------------------------------------------ pickups and hits

func _update_pickups() -> void:
	var reach := data.t("pickup_radius") + data.t("player_radius")
	for k: Dictionary in pickups:
		k["life"] = int(k["life"]) - 1
		if pos.distance_to(k["pos"]) < reach:
			k["life"] = 0
			if str(k["kind"]) == "bomb":
				bomb()
			else:
				shield = true
				shields_got += 1
				_ev("shield", pos)
	pickups = pickups.filter(func(k: Dictionary) -> bool: return int(k["life"]) > 0)


## Bloom bomb: every enemy on screen except the boss dies (and scores); the boss loses 10% of its
## life; every spore is cleared.
func bomb() -> void:
	bombs += 1
	_ev("bomb", pos)
	for e: Dictionary in enemies:
		if bool(e["dead"]):
			continue
		if str(e["b"]) == "boss":
			_damage(e, float(e["max_hp"]) * 0.1, true)
		else:
			_kill(e, true)
	spores.clear()


func _contacts() -> void:
	if state == "dead":
		return
	var pr := data.t("player_radius")
	for s: Dictionary in spores:
		if not bool(s["dead"]) and pos.distance_to(s["pos"]) < pr + float(s["r"]) - 2.0:
			if invulnerable():
				continue
			s["dead"] = true
			_hurt("spore")
	for e: Dictionary in enemies:
		if bool(e["dead"]) or invulnerable():
			continue
		if pos.distance_to(e["pos"]) < pr + float(e["r"]) - 3.0:
			_hurt(str(e["kind"]))
			var away: Vector2 = (Vector2(e["pos"]) - pos).normalized()
			if str(e["b"]) != "boss":
				e["pos"] = Vector2(e["pos"]) + away * 24.0


func _hurt(cause: String) -> void:
	combo = 0
	mult = 1
	if shield:
		shield = false
		hurt_left = data.ti("hurt_iframes") / 2
		_ev("shield_break", pos, {"cause": cause})
		return
	hp -= 1
	hits_taken += 1
	hurt_left = data.ti("hurt_iframes")
	_ev("hurt", pos, {"cause": cause})
	if hp <= 0:
		state = "dead"
		_ev("dead", pos, {"cause": cause})


func _cleanup() -> void:
	_flush()
	shots = shots.filter(func(s: Dictionary) -> bool: return not bool(s["dead"]))
	enemies = enemies.filter(func(e: Dictionary) -> bool: return not bool(e["dead"]))
	spores = spores.filter(func(s: Dictionary) -> bool: return not bool(s["dead"]))


func _flush() -> void:
	enemies.append_array(_new_enemies)
	_new_enemies.clear()
	shots.append_array(_new_shots)
	_new_shots.clear()


## Spawn an enemy right now (tests and debugging).
func spawn_now(id: String, at: Vector2) -> Dictionary:
	var e := _spawn(id, at)
	_flush()
	return e


func _out_of_planters(p: Vector2, r: float) -> Vector2:
	for c: Vector2 in PLANTERS:
		var d := p - c
		var min_d := PLANTER_R + r
		if d.length() < min_d:
			p = c + (d.normalized() if d.length() > 0.01 else Vector2.UP) * min_d
	return p


# ------------------------------------------------------------------ views

func boss() -> Dictionary:
	for e: Dictionary in enemies:
		if str(e["b"]) == "boss":
			return e
	return {}


## Plain-data view of the run for the test driver and the autopilot (copies, never references).
func snapshot() -> Dictionary:
	return {"pos": pos, "vel": vel, "aim": aim, "hp": hp, "shield": shield, "hurt_left": hurt_left,
		"dash_left": dash_left, "dash_iframes_left": dash_iframes_left, "dash_cool": dash_cool,
		"state": state, "wave": wave_no, "wave_frames": wave_frames, "offers": offers.duplicate(),
		"enemies": enemies.duplicate(true), "spores": spores.duplicate(true), "pickups": pickups.duplicate(true),
		"warnings": warnings.duplicate(true), "schedule_left": schedule.size(), "levels": levels.duplicate(),
		"shot_speed": float(stats["speed"]), "frames": frames}
