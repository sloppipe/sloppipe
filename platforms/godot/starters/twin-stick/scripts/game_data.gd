class_name GameData
extends RefCounted
## All game content, loaded from data/*.json and checked: tuning numbers, enemy kinds, weapon
## upgrades and waves. `errors` lists every problem (a typo in a key, an unknown enemy, a bad
## number); the logic tests fail on any, and the game prints them at start.

const BEHAVIOURS := {
	"chaser": [],
	"weaver": ["weave_deg", "weave_frames"],
	"charger": ["charge_speed", "windup_frames", "charge_frames", "charge_range", "recover_frames"],
	"shooter": ["keep_distance", "fire_every", "shot_speed", "shot_radius"],
	"splitter": ["split_into", "split_count"],
	"boss": ["volley_every", "volley_count", "shot_speed", "shot_radius", "summon", "summon_every", "summon_count", "enrage_pct"],
}
const ENEMY_COMMON := ["behaviour", "name", "hp", "radius", "speed", "score"]
const STATS := ["shots", "cooldown_pct", "pierce", "bounce", "damage", "radius", "homing", "burst", "speed_pct", "range_pct"]
const SPAWN_KEYS := ["enemy", "count", "start", "every"]

## Tuning defaults (data/tuning.json overrides them; unknown keys are errors).
var tuning: Dictionary = {
	"player_speed": 3.2, "player_accel": 0.35, "player_radius": 10.0, "player_hp": 3, "hurt_iframes": 75,
	"dash_speed": 9.0, "dash_frames": 9, "dash_iframes": 14, "dash_cooldown": 45,
	"shot_speed": 8.0, "shot_range": 52, "shot_cooldown": 11, "shot_radius": 4.0, "shot_damage": 1, "spread_deg": 9.0,
	"combo_per_mult": 10, "max_mult": 8, "drop_chance_pct": 3, "pickup_life": 600, "pickup_radius": 12.0,
	"spawn_warn_frames": 45, "spawn_min_distance": 180.0, "rest_frames": 75, "wave_clear_frames": 50,
	"endless_count_step": 0.12, "endless_hp_step": 0.2,
}
var enemies: Dictionary = {}
var upgrades: Dictionary = {}
var upgrade_order: Array[String] = []
var waves: Array = []
var boss_wave := 10
var title := "Bloomguard"
var errors: Array[String] = []


static func load_dir(dir: String = "res://data") -> GameData:
	var d := GameData.new()
	d.apply_tuning(_read(dir + "/tuning.json", d.errors))
	d.apply_enemies(_read(dir + "/enemies.json", d.errors))
	d.apply_upgrades(_read(dir + "/upgrades.json", d.errors))
	d.apply_waves(_read(dir + "/waves.json", d.errors))
	return d


static func _read(path: String, errs: Array[String]) -> Dictionary:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		errs.append("cannot open " + path)
		return {}
	var v: Variant = JSON.parse_string(f.get_as_text())
	if typeof(v) != TYPE_DICTIONARY:
		errs.append(path + " is not a JSON object")
		return {}
	return v


func t(key: String) -> float:
	return float(tuning[key])


func ti(key: String) -> int:
	return int(tuning[key])


func apply_tuning(src: Dictionary) -> void:
	for k: String in src.keys():
		if k.begins_with("_"):
			continue
		if not tuning.has(k):
			errors.append("tuning: unknown key '%s'" % k)
		elif typeof(src[k]) not in [TYPE_INT, TYPE_FLOAT]:
			errors.append("tuning: '%s' is not a number" % k)
		else:
			tuning[k] = src[k]
	for k: String in ["player_speed", "dash_speed", "dash_frames", "shot_speed", "shot_range", "shot_cooldown", "player_hp", "max_mult"]:
		if float(tuning[k]) <= 0.0:
			errors.append("tuning: '%s' must be above 0" % k)


func apply_enemies(src: Dictionary) -> void:
	enemies.clear()
	for id: String in src.keys():
		if id.begins_with("_"):
			continue
		var e: Variant = src[id]
		if typeof(e) != TYPE_DICTIONARY:
			errors.append("enemy %s: not an object" % id)
			continue
		var b := str(e.get("behaviour", ""))
		if not BEHAVIOURS.has(b):
			errors.append("enemy %s: unknown behaviour '%s'" % [id, b])
			continue
		var allowed: Array = ENEMY_COMMON + BEHAVIOURS[b]
		for k: String in allowed:
			if not e.has(k):
				errors.append("enemy %s: missing '%s'" % [id, k])
		for k: String in e.keys():
			if not allowed.has(k):
				errors.append("enemy %s: unknown key '%s'" % [id, k])
		enemies[id] = e
	for id: String in enemies.keys():
		var e: Dictionary = enemies[id]
		var child := str(e.get("split_into", e.get("summon", "")))
		if child != "" and not enemies.has(child):
			errors.append("enemy %s: spawns unknown enemy '%s'" % [id, child])


func apply_upgrades(src: Dictionary) -> void:
	upgrades.clear()
	upgrade_order.clear()
	for id: String in src.keys():
		if id.begins_with("_"):
			continue
		var u: Variant = src[id]
		if typeof(u) != TYPE_DICTIONARY or not u.has("per_level") or typeof(u["per_level"]) != TYPE_DICTIONARY:
			errors.append("upgrade %s: needs a per_level object" % id)
			continue
		for k: String in u.keys():
			if k not in ["name", "max", "desc", "per_level"]:
				errors.append("upgrade %s: unknown key '%s'" % [id, k])
		for k: String in u["per_level"].keys():
			if not STATS.has(k):
				errors.append("upgrade %s: unknown stat '%s'" % [id, k])
		if int(u.get("max", 0)) < 1:
			errors.append("upgrade %s: max must be 1 or more" % id)
		upgrades[id] = u
		upgrade_order.append(id)
	if upgrades.size() < 3:
		errors.append("upgrades: need at least 3 to offer a choice")


func apply_waves(src: Dictionary) -> void:
	title = str(src.get("title", title))
	boss_wave = int(src.get("boss_wave", 10))
	waves = src.get("waves", [])
	if waves.size() != boss_wave:
		errors.append("waves: %d listed, boss_wave is %d" % [waves.size(), boss_wave])
	for i in range(waves.size()):
		var w: Dictionary = waves[i]
		var spawns: Array = w.get("spawns", [])
		if spawns.is_empty():
			errors.append("wave %d: no spawns" % (i + 1))
		for s: Dictionary in spawns:
			for k: String in s.keys():
				if not SPAWN_KEYS.has(k):
					errors.append("wave %d: unknown spawn key '%s'" % [i + 1, k])
			var id := str(s.get("enemy", ""))
			if not enemies.has(id):
				errors.append("wave %d: unknown enemy '%s'" % [i + 1, id])
			elif str(enemies[id]["behaviour"]) == "boss" and i + 1 != boss_wave:
				errors.append("wave %d: the boss belongs in wave %d" % [i + 1, boss_wave])
			if int(s.get("count", 0)) < 1 or int(s.get("every", 0)) < 1:
				errors.append("wave %d: count and every must be 1 or more" % (i + 1))
	if waves.size() >= boss_wave:
		var has_boss := false
		for s: Dictionary in waves[boss_wave - 1].get("spawns", []):
			if enemies.has(str(s.get("enemy", ""))) and str(enemies[str(s["enemy"])]["behaviour"]) == "boss":
				has_boss = true
		if not has_boss:
			errors.append("wave %d: has no boss" % boss_wave)


## The wave to play as number n (1-based). Endless waves past the campaign reuse waves 1-9 (or the
## boss wave on every tenth) with more enemies and more hit points.
func wave(n: int) -> Dictionary:
	var base: Dictionary
	var extra := maxi(0, n - boss_wave)
	if n <= waves.size():
		base = waves[n - 1]
	elif n % boss_wave == 0:
		base = waves[boss_wave - 1]
	else:
		base = waves[(n - 1) % boss_wave]
	var w: Dictionary = base.duplicate(true)
	if extra > 0:
		w["hp"] = float(w["hp"]) * (1.0 + t("endless_hp_step") * extra)
		w["speed"] = minf(1.6, float(w["speed"]) * (1.0 + 0.03 * extra))
		for s: Dictionary in w["spawns"]:
			if str(enemies[str(s["enemy"])]["behaviour"]) != "boss":
				s["count"] = int(ceil(int(s["count"]) * (1.0 + t("endless_count_step") * extra)))
				s["every"] = maxi(4, int(round(int(s["every"]) / (1.0 + 0.04 * extra))))
	return w


## Total enemy hit points a wave throws at you (splitters count their children): the ramp.
func wave_budget(n: int) -> float:
	var w := wave(n)
	var total := 0.0
	for s: Dictionary in w["spawns"]:
		var e: Dictionary = enemies[str(s["enemy"])]
		var hp := float(e["hp"])
		if str(e["behaviour"]) == "splitter":
			hp += float(enemies[str(e["split_into"])]["hp"]) * int(e["split_count"])
		total += hp * int(s["count"]) * float(w["hp"])
	return total
