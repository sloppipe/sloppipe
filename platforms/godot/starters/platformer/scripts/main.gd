extends Node2D
## Hearthspark: a small ember climbs a frozen cave to relight the hearth. Four stages from
## data/campaign.json; each stage is a World (scripts/world.gd) stepped once per physics frame
## from the input map. This node only reads input, runs menus, draws and plays sound, so a
## replay of the same keys always plays out the same way.

const CAMPAIGN_PATH := "res://data/campaign.json"
const TUNING_PATH := "res://data/tuning.json"
const ENEMIES_PATH := "res://data/enemies.json"
const SAVE_PATH := "user://save.cfg"
const TILE := World.TILE
const VIEW := Vector2(960, 540)
const BANNER_FRAMES := 170
const RESULT_LOCK_FRAMES := 30

## Normal and colour-safe palettes. Colour-safe swaps hues to an Okabe-Ito set and adds shape
## cues (outlined hazards, striped spikes, a ring on stompable targets).
const PALETTES := {
	"normal": {"sky0": "#0d1424", "sky1": "#1b2a44", "rock": "#2c3a52", "rock_top": "#b9e6ff", "rock_edge": "#1c2638",
		"ledge": "#8a6a48", "ice": "#9fd8f0", "spike": "#e0566b", "ember": "#ff8f3a", "ember_core": "#ffe08a",
		"enemy": "#3a3046", "enemy_eye": "#ff6b6b", "moth": "#bcd2ff", "boss": "#7fc4e8", "weak": "#ffe066",
		"shard": "#ffd75e", "gem": "#c27bff", "lantern_off": "#5d6778", "lantern_on": "#ffb347", "goal": "#ff9a3c",
		"mover": "#9a7048", "wave": "#a9e4ff", "text": "#eceff4", "accent": "#ffb347"},
	"safe": {"sky0": "#0b1220", "sky1": "#1a2740", "rock": "#3b4658", "rock_top": "#f0f0f0", "rock_edge": "#1a1f2b",
		"ledge": "#e69f00", "ice": "#56b4e9", "spike": "#d55e00", "ember": "#e69f00", "ember_core": "#f0e442",
		"enemy": "#cc79a7", "enemy_eye": "#000000", "moth": "#cc79a7", "boss": "#56b4e9", "weak": "#f0e442",
		"shard": "#f0e442", "gem": "#cc79a7", "lantern_off": "#6b6b6b", "lantern_on": "#009e73", "goal": "#009e73",
		"mover": "#e69f00", "wave": "#f0f0f0", "text": "#ffffff", "accent": "#f0e442"},
}

var tuning: Tuning
var defs: EnemyDefs
var level_files: PackedStringArray = PackedStringArray()
var game_title := "HEARTHSPARK"
var levels: Array[LevelData] = []
var world: World
var settings: Settings
var sfx: Sfx
var phase := "title"                 # title | playing | dead | paused | settings | clear | complete
var settings_from := "title"
var menu_index := 0
var level_index := 0
var run_has_dash := false
var run_frames := 0                  # sum of result times of cleared stages this run
var run_deaths := 0
var run_shards := 0
var attempts := 0
var restarts := 0
var best: Dictionary = {}            # "L1".."L4", "run" -> best frames
var last_result := -1
var new_best := false
var frame := 0
var banner_left := 0
var result_lock := 0
var shake := 0.0
var squash := 0.0
var flash := 0
var cam_x := 480.0
var popups: Array[Dictionary] = []
var trail: Array[Vector2] = []
var pal: Dictionary = {}
var _held_prev: Dictionary = {}       # action -> held last physics frame (for press edges)
var _edges: Dictionary = {}           # action -> pressed this frame

@onready var hud: Hud = $Hud
@onready var cam: Camera2D = $Camera
@onready var burst: CPUParticles2D = $Burst


func _ready() -> void:
	add_to_group("gt_observable")
	tuning = Tuning.load_file(TUNING_PATH)
	defs = EnemyDefs.load_file(ENEMIES_PATH)
	for e: String in tuning.errors + defs.errors:
		push_error("data: " + e)
	var f := FileAccess.open(CAMPAIGN_PATH, FileAccess.READ)
	var camp: Variant = JSON.parse_string(f.get_as_text()) if f != null else null
	if typeof(camp) == TYPE_DICTIONARY:
		game_title = str(camp.get("title", game_title))
		for lf: Variant in camp.get("levels", []):
			level_files.append(str(lf))
	for lf: String in level_files:
		var lvl := LevelData.load_file("res://levels/" + lf, defs)
		var errs := lvl.validate()
		if not errs.is_empty():
			push_error("level %s invalid: %s" % [lf, "; ".join(errs)])
		levels.append(lvl)
	settings = Settings.load_saved()
	settings.apply_audio()
	_apply_palette()
	sfx = Sfx.new()
	add_child(sfx)
	_load_best()
	_load_level(0)
	_show_title()


# ------------------------------------------------------------------ flow

func _load_level(i: int) -> void:
	level_index = i
	world = World.new(levels[i], tuning, defs, run_has_dash)
	cam_x = _cam_target()
	popups.clear()
	trail.clear()


func _start_run() -> void:
	attempts += 1
	run_has_dash = false
	run_frames = 0
	run_deaths = 0
	run_shards = 0
	_load_level(0)
	_enter_level()


func _enter_level() -> void:
	phase = "playing"
	banner_left = BANNER_FRAMES
	hud.hide_panel()
	sfx.play("ok")
	sfx.music(true)


func _restart_level() -> void:
	restarts += 1
	_load_level(level_index)
	_enter_level()


func _show_title() -> void:
	phase = "title"
	menu_index = 0
	sfx.music(false)
	_draw_menu()


func _title_items() -> Array[String]:
	return ["Start", "Settings"]


func _pause_items() -> Array[String]:
	return ["Resume", "Restart stage", "Settings", "Quit to title"]


func _draw_menu() -> void:
	match phase:
		"title":
			var b := "Best run %s" % Hud.fmt_time(int(best["run"])) if best.has("run") else ""
			hud.show_panel(game_title.to_upper(), "Relight the hearth at the top of the frozen cave.\n" + b, _title_items(), menu_index,
				"Move  arrows / A D / stick     Jump  Space / Z / A     Dash  X / Shift / X     Pause  Esc / Start")
		"paused":
			hud.show_panel("PAUSED", "%s   %s" % [_stage_label(), Hud.fmt_time(world.frames)], _pause_items(), menu_index)
		"settings":
			hud.show_panel("SETTINGS", "", settings.rows(), menu_index, "Left / right to change")


func _stage_label() -> String:
	return "Stage %d  %s" % [level_index + 1, world.level.name]


func _on_clear() -> void:
	var res := world.result_frames()
	last_result = res
	var k := "L%d" % (level_index + 1)
	new_best = not best.has(k) or res < int(best[k])
	if new_best:
		best[k] = res
	run_frames += res
	run_deaths += world.deaths
	run_shards += world.shards_got()
	if level_index + 1 < levels.size():
		phase = "clear"
		result_lock = RESULT_LOCK_FRAMES
		hud.show_panel("STAGE CLEAR", "%s\nTime %s   (%d shards: -%ds)\nFalls %d%s" % [world.level.name, Hud.fmt_time(res),
			world.shards_got(), world.shards_got() * tuning.shard_bonus_frames / 60, world.deaths, "\nNEW BEST" if new_best else ""],
			[], -1, "Jump or Enter to continue")
	else:
		phase = "complete"
		result_lock = RESULT_LOCK_FRAMES
		var run_best := not best.has("run") or run_frames < int(best["run"])
		if run_best:
			best["run"] = run_frames
		hud.show_panel("THE HEARTH BURNS", "Run time %s%s\nShards %d/%d   Falls %d" % [Hud.fmt_time(run_frames), "   NEW BEST" if run_best else "",
			run_shards, _total_shards(), run_deaths], [], -1, "Enter for the title")
		sfx.music(false)
	_save_best()


func _total_shards() -> int:
	var n := 0
	for l: LevelData in levels:
		n += l.shards.size()
	return n


func _load_best() -> void:
	var cf := ConfigFile.new()
	if cf.load(SAVE_PATH) == OK:
		for k: String in cf.get_section_keys("best") if cf.has_section("best") else PackedStringArray():
			best[k] = int(cf.get_value("best", k))


func _save_best() -> void:
	var cf := ConfigFile.new()
	for k: String in best.keys():
		cf.set_value("best", k, best[k])
	cf.save(SAVE_PATH)


func _apply_palette() -> void:
	var src: Dictionary = PALETTES["safe" if settings.colour_safe else "normal"]
	pal = {}
	for k: String in src.keys():
		pal[k] = Color(str(src[k]))
	if hud != null:
		hud.set_accent(pal["accent"])


# ------------------------------------------------------------------ the frame

func _physics_process(_delta: float) -> void:
	frame += 1
	for a: String in ["jump", "dash"]:
		_edges[a] = _edge(a)
	match phase:
		"title":
			_menu_input(_title_items().size())
		"paused":
			_menu_input(_pause_items().size())
		"settings":
			_settings_input()
		"playing", "dead":
			_play_frame()
		"clear":
			result_lock = maxi(0, result_lock - 1)
			if result_lock == 0 and (Input.is_action_just_pressed("confirm") or bool(_edges["jump"])):
				_load_level(level_index + 1)
				_enter_level()
		"complete":
			result_lock = maxi(0, result_lock - 1)
			if result_lock == 0 and Input.is_action_just_pressed("confirm"):
				_show_title()
	_juice()
	var bar := phase in ["playing", "dead", "paused"]
	hud.update_bar(bar, "%d  %s" % [level_index + 1, world.level.name], world.frames, int(best.get("L%d" % (level_index + 1), -1)),
		world.shards_got(), world.level.shards.size(), world.deaths)
	var a := 0.0
	if phase == "playing" and banner_left > 0:
		banner_left -= 1
		a = clampf(banner_left / 30.0, 0.0, 1.0)
	hud.banner(world.level.teach, a)
	queue_redraw()


func _menu_input(count: int) -> void:
	if Input.is_action_just_pressed("move_down"):
		menu_index = (menu_index + 1) % count
		sfx.play("move")
		_draw_menu()
	elif Input.is_action_just_pressed("move_up"):
		menu_index = (menu_index + count - 1) % count
		sfx.play("move")
		_draw_menu()
	elif phase == "paused" and (Input.is_action_just_pressed("pause") or Input.is_action_just_pressed("back")):
		_resume()
	elif Input.is_action_just_pressed("confirm"):
		sfx.play("ok")
		if phase == "title":
			match menu_index:
				0:
					_start_run()
				1:
					_open_settings()
		else:
			match menu_index:
				0:
					_resume()
				1:
					_restart_level()
				2:
					_open_settings()
				3:
					_show_title()


func _open_settings() -> void:
	settings_from = phase
	phase = "settings"
	menu_index = 0
	_draw_menu()


func _settings_input() -> void:
	var n := settings.rows().size()
	var dir := 0
	if Input.is_action_just_pressed("move_down"):
		menu_index = (menu_index + 1) % n
	elif Input.is_action_just_pressed("move_up"):
		menu_index = (menu_index + n - 1) % n
	elif Input.is_action_just_pressed("move_left"):
		dir = -1
	elif Input.is_action_just_pressed("move_right"):
		dir = 1
	elif Input.is_action_just_pressed("back") or Input.is_action_just_pressed("pause"):
		_close_settings()
		return
	elif Input.is_action_just_pressed("confirm"):
		if settings.change(menu_index, 0):
			_close_settings()
			return
		_apply_palette()
		sfx.play("ok")
		_draw_menu()
		return
	else:
		return
	if dir != 0:
		settings.change(menu_index, dir)
		_apply_palette()
	sfx.play("move")
	_draw_menu()


func _close_settings() -> void:
	phase = settings_from
	menu_index = 2 if phase == "paused" else 1
	sfx.play("ok")
	_draw_menu()


func _resume() -> void:
	phase = "playing"
	hud.hide_panel()
	sfx.play("pause")


func _play_frame() -> void:
	if Input.is_action_just_pressed("pause"):
		phase = "paused"
		menu_index = 0
		sfx.play("pause")
		_draw_menu()
		return
	if Input.is_action_just_pressed("retry"):
		_restart_level()
		return
	var inp := {
		"x": Input.get_axis("move_left", "move_right"),
		"jump": Input.is_action_pressed("jump"),
		"jump_pressed": bool(_edges["jump"]),
		"dash_pressed": bool(_edges["dash"]),
	}
	world.step(inp)
	for ev: String in world.events:
		_on_event(ev)
	phase = "dead" if world.state == "dead" else "playing"
	if world.state == "clear":
		_on_clear()


## Press edge for gameplay actions, from the held state (so a press counts in the very frame it
## lands, the same rule the World uses), plus a press and release inside one frame (a fast tap).
func _edge(action: String) -> bool:
	var held := Input.is_action_pressed(action)
	var was := bool(_held_prev.get(action, false))
	_held_prev[action] = held
	return (held and not was) or (Input.is_action_just_pressed(action) and not held and not was)


func _on_event(ev: String) -> void:
	sfx.play(ev, 1.0 + 0.04 * (frame % 3) if ev in ["jump", "shard"] else 1.0)
	var c := world.center()
	match ev:
		"jump":
			squash = -0.35
		"land":
			squash = 0.3
		"shard":
			_popup("-%ds" % (tuning.shard_bonus_frames / 60), c + Vector2(0, -24), pal["shard"])
		"stomp":
			shake = 4.0
			_burst(c + Vector2(0, 14), pal["enemy"], 14)
		"die":
			shake = 8.0
			flash = 8
			_burst(world.death_pos, pal["ember"], 36)
		"checkpoint":
			_popup("Checkpoint", c + Vector2(0, -30), pal["lantern_on"])
		"unlock":
			run_has_dash = true
			flash = 10
			_popup("DASH unlocked: X / Shift / pad X", c + Vector2(0, -34), pal["gem"])
		"smash":
			shake = 5.0
			_burst(c + Vector2(world.dash_dir * 16, 0), pal["ice"], 20)
		"slam":
			shake = 10.0
		"boss_hit":
			shake = 6.0
			flash = 6
			_popup("HIT", c + Vector2(0, -30), pal["weak"])
		"boss_down":
			shake = 12.0
			flash = 14
			_popup("The hearth is free!", c + Vector2(0, -40), pal["goal"])
		"shatter":
			pass
		"clear":
			_burst(c, pal["goal"], 40)


func _popup(text: String, at: Vector2, col: Color) -> void:
	popups.append({"text": text, "pos": at, "t": 0, "color": col})


func _burst(at: Vector2, col: Color, amount: int) -> void:
	if settings.reduced_motion:
		amount = maxi(4, amount / 4)
	burst.position = at
	burst.color = col
	burst.amount = amount
	burst.restart()


func _juice() -> void:
	shake = maxf(0.0, shake * 0.85 - 0.05)
	squash = move_toward(squash, 0.0, 0.05)
	flash = maxi(0, flash - 1)
	var tx := _cam_target()
	cam_x = tx if settings.reduced_motion else lerpf(cam_x, tx, 0.14)
	var k := shake * settings.shake_scale()
	cam.position = Vector2(round(cam_x), VIEW.y * 0.5 - 6.0)
	cam.offset = Vector2(sin(frame * 1.7), cos(frame * 2.3)) * k
	for p: Dictionary in popups:
		p["t"] = int(p["t"]) + 1
	popups = popups.filter(func(p: Dictionary) -> bool: return int(p["t"]) < 70)
	if world.dash_left > 0 and not settings.reduced_motion:
		trail.append(world.center())
	elif not trail.is_empty():
		trail.remove_at(0)
	if trail.size() > 10:
		trail.remove_at(0)


func _cam_target() -> float:
	var w := float(world.level.width * TILE)
	var x := world.center().x + world.facing * 60.0
	return clampf(x, VIEW.x * 0.5, maxf(VIEW.x * 0.5, w - VIEW.x * 0.5))


# ------------------------------------------------------------------ read-only test hook

## Snapshot for the test driver. Values only; nothing in here changes the game.
func gt_state() -> Dictionary:
	var c := world.center()
	var boss_hp := -1
	var boss_mode := ""
	for e: Dictionary in world.enemies:
		if str(e["kind"]) == "boss":
			boss_hp = int(e["hp"]) if bool(e["alive"]) else 0
			boss_mode = str(e["mode"])
	var alive := 0
	for e: Dictionary in world.enemies:
		if bool(e["alive"]):
			alive += 1
	return {
		"phase": phase,
		"menu": menu_index,
		"level": level_index + 1,
		"levels": levels.size(),
		"level_file": level_files[level_index],
		"frames": world.frames,
		"result": last_result,
		"run_frames": run_frames,
		"best_level": int(best.get("L%d" % (level_index + 1), -1)),
		"best_run": int(best.get("run", -1)),
		"new_best": new_best,
		"attempts": attempts,
		"restarts": restarts,
		"deaths": world.deaths,
		"run_deaths": run_deaths,
		"death_cause": world.death_cause,
		"shards": world.shards_got(),
		"shards_total": world.level.shards.size(),
		"run_shards": run_shards,
		"jumps": world.jumps,
		"coyote_jumps": world.coyote_jumps,
		"buffered_jumps": world.buffered_jumps,
		"dashes": world.dashes,
		"has_dash": world.has_dash,
		"smashed": world.smashed,
		"stomps": world.stomps,
		"grounded": world.grounded,
		"air_frames": world.air_frames,
		"land_in": world.land_in(),
		"vx": snappedf(world.vel.x, 0.001),
		"vy": snappedf(world.vel.y, 0.001),
		"x": snappedf(c.x, 0.01),
		"y": snappedf(c.y, 0.01),
		"cell_x": floori(c.x / TILE),
		"cell_y": floori(c.y / TILE),
		"cp_x": world.checkpoint.x,
		"cp_y": world.checkpoint.y,
		"checkpoints": world.checkpoints_hit,
		"enemies_alive": alive,
		"boss_hp": boss_hp,
		"boss_mode": boss_mode,
		"goal_open": world.goal_open(),
		"volume": settings.volume,
		"shake": settings.shake,
		"reduced_motion": settings.reduced_motion,
		"colour_safe": settings.colour_safe,
		"world": world.snapshot(),
	}


# ------------------------------------------------------------------ drawing

func _draw() -> void:
	var lv := world.level
	var left := cam_x - VIEW.x * 0.5
	# sky and far stalactites (parallax)
	draw_rect(Rect2(left - 20, -20, VIEW.x + 40, VIEW.y + 40), pal["sky0"])
	draw_rect(Rect2(left - 20, 300, VIEW.x + 40, 260), pal["sky1"])
	var par := left * 0.5
	for i in range(-1, 14):
		var bx := floorf(par / 90.0) * 90.0 + i * 90.0
		var sx := left + (bx - par)
		var hgt := 40.0 + float((int(bx / 90.0) * 37) % 70)
		draw_colored_polygon(PackedVector2Array([Vector2(sx, -6), Vector2(sx + 44, -6), Vector2(sx + 22, hgt)]), Color(pal["sky1"]).lightened(0.06))
	var c0 := maxi(0, floori(left / TILE) - 1)
	var c1 := mini(lv.width, c0 + int(VIEW.x / TILE) + 3)
	for y in range(lv.height):
		for x in range(c0, c1):
			_draw_tile(Vector2i(x, y))
	for m: Dictionary in world.movers:
		var r := world.mover_rect(m)
		draw_rect(r, pal["mover"])
		draw_rect(Rect2(r.position, Vector2(r.size.x, 3)), Color(pal["mover"]).lightened(0.3))
		for k in range(1, 3):
			draw_line(r.position + Vector2(k * TILE, 2), r.position + Vector2(k * TILE, r.size.y - 2), Color(pal["mover"]).darkened(0.4), 2.0)
	for ic: Dictionary in world.icicles:
		_draw_icicle(ic)
	for wv: Dictionary in world.waves:
		var wp: Vector2 = wv["pos"]
		var h := 14.0 + 4.0 * sin(frame * 0.6)
		draw_colored_polygon(PackedVector2Array([wp + Vector2(-9, 0), wp + Vector2(0, -h - 4), wp + Vector2(9, 0)]), pal["wave"])
		if settings.colour_safe:
			draw_polyline(PackedVector2Array([wp + Vector2(-9, 0), wp + Vector2(0, -h - 4), wp + Vector2(9, 0)]), Color.BLACK, 2.0)
	for e: Dictionary in world.enemies:
		if bool(e["alive"]):
			_draw_enemy(e)
	_draw_goal()
	for i in range(trail.size()):
		draw_circle(trail[i], 3.0 + i * 0.6, Color(pal["ember"], 0.08 * i))
	if world.state != "dead":
		_draw_ember()
	for p: Dictionary in popups:
		var a := 1.0 - float(p["t"]) / 70.0
		var col: Color = p["color"]
		col.a = a
		var rise := 0.0 if settings.reduced_motion else -0.5 * float(p["t"])
		var at: Vector2 = Vector2(p["pos"]) + Vector2(-160, rise)
		draw_string_outline(ThemeDB.fallback_font, at, str(p["text"]), HORIZONTAL_ALIGNMENT_CENTER, 320, 16, 4, Color(0, 0, 0, a))
		draw_string(ThemeDB.fallback_font, at, str(p["text"]), HORIZONTAL_ALIGNMENT_CENTER, 320, 16, col)
	if flash > 0 and not settings.reduced_motion:
		draw_rect(Rect2(left, -10, VIEW.x, VIEW.y + 20), Color(1, 1, 1, flash * 0.025))


func _draw_tile(c: Vector2i) -> void:
	var r := Rect2(Vector2(c * TILE), Vector2(TILE, TILE))
	var t := world.level.tile(c)
	match t:
		"#":
			draw_rect(r, pal["rock"])
			if not world.level.is_rock(c + Vector2i.UP) and c.y > 0:
				draw_rect(Rect2(r.position, Vector2(TILE, 4)), pal["rock_top"])
			if (c.x * 7 + c.y * 3) % 5 == 0:
				draw_rect(Rect2(r.position + Vector2(6, 10), Vector2(5, 4)), pal["rock_edge"])
			if not world.level.is_rock(c + Vector2i.DOWN) and c.y < world.level.height - 1:
				draw_rect(Rect2(r.position + Vector2(0, TILE - 3), Vector2(TILE, 3)), pal["rock_edge"])
		"X":
			if world.broken.has(World.key(c)):
				return
			draw_rect(r, Color(pal["ice"]).darkened(0.15))
			draw_rect(r.grow(-3), pal["ice"])
			draw_polyline(PackedVector2Array([r.position + Vector2(4, 4), r.position + Vector2(12, 11), r.position + Vector2(9, 18), r.position + Vector2(19, 21)]), Color(pal["rock_edge"]), 2.0)
		"=":
			draw_rect(Rect2(r.position, Vector2(TILE, 6)), pal["ledge"])
			draw_line(r.position + Vector2(0, 6), r.position + Vector2(TILE, 6), Color(pal["ledge"]).darkened(0.4), 2.0)
		"^":
			var col: Color = pal["spike"]
			for k in range(3):
				var bx := r.position.x + 2 + k * 7
				var tri := PackedVector2Array([Vector2(bx, r.end.y), Vector2(bx + 3.5, r.position.y + 9), Vector2(bx + 7, r.end.y)])
				draw_colored_polygon(tri, col)
				if settings.colour_safe:
					tri.append(tri[0])
					draw_polyline(tri, Color.WHITE, 1.5)
		"o":
			if world.got_shards.has(World.key(c)):
				return
			var spin := 1.0 if settings.reduced_motion else absf(sin(frame * 0.08 + c.x))
			var ctr := r.get_center() + Vector2(0, 0 if settings.reduced_motion else sin(frame * 0.1 + c.x) * 2.0)
			var w := 7.0 * maxf(spin, 0.25)
			draw_colored_polygon(PackedVector2Array([ctr + Vector2(0, -9), ctr + Vector2(w, 0), ctr + Vector2(0, 9), ctr + Vector2(-w, 0)]), pal["shard"])
			draw_line(ctr + Vector2(0, -4), ctr + Vector2(0, 0), Color(pal["rock_edge"]), 1.5)
			draw_line(ctr, ctr + Vector2(3, 2), Color(pal["rock_edge"]), 1.5)
		"D":
			if world.gem_taken.has(World.key(c)):
				return
			var g := r.get_center() + Vector2(0, 0 if settings.reduced_motion else sin(frame * 0.07) * 3.0)
			draw_circle(g, 13.0, Color(pal["gem"], 0.25))
			draw_colored_polygon(PackedVector2Array([g + Vector2(0, -10), g + Vector2(8, -2), g + Vector2(0, 10), g + Vector2(-8, -2)]), pal["gem"])
			draw_line(g + Vector2(-8, -2), g + Vector2(8, -2), Color.WHITE, 1.5)
		"C":
			_draw_lantern(c, r)


func _draw_lantern(c: Vector2i, r: Rect2) -> void:
	var lit := world.checkpoint == c
	var base := Vector2(r.get_center().x, r.end.y)
	draw_line(base, base + Vector2(0, -22), Color(pal["lantern_off"]).darkened(0.3), 3.0)
	var lamp := Rect2(base + Vector2(-6, -30), Vector2(12, 12))
	if lit:
		draw_circle(lamp.get_center(), 16.0 + (0.0 if settings.reduced_motion else sin(frame * 0.12) * 2.0), Color(pal["lantern_on"], 0.25))
		draw_rect(lamp, pal["lantern_on"])
		# shape cue: a pennant flies once the lantern is yours
		draw_colored_polygon(PackedVector2Array([base + Vector2(1, -22), base + Vector2(14, -18), base + Vector2(1, -14)]), pal["lantern_on"])
	else:
		draw_rect(lamp, pal["lantern_off"], false, 2.0)


func _draw_icicle(ic: Dictionary) -> void:
	if str(ic["mode"]) == "gone":
		return
	var p: Vector2 = ic["pos"]
	if str(ic["mode"]) == "shake" and not settings.reduced_motion:
		p.x += sin(frame * 2.1) * 1.5
	var tri := PackedVector2Array([p, p + Vector2(10, 0), p + Vector2(5, 18)])
	draw_colored_polygon(tri, pal["ice"])
	if str(ic["mode"]) == "shake" or settings.colour_safe:
		tri.append(tri[0])
		draw_polyline(tri, pal["spike"] if str(ic["mode"]) == "shake" else Color.WHITE, 1.5)


func _draw_enemy(e: Dictionary) -> void:
	var p: Vector2 = e["pos"]
	var w: float = e["w"]
	var h: float = e["h"]
	var id: String = e["id"]
	var dir := int(e["dir"])
	var col := defs.color(id) if not settings.colour_safe else Color(pal["enemy"])
	match str(e["kind"]):
		"walker":
			var r := Rect2(p, Vector2(w, h))
			var step := 0.0 if settings.reduced_motion else sin(frame * 0.4 + p.x * 0.1) * 2.0
			for k in range(3):
				var lx := p.x + 4 + k * (w - 8) / 2.0
				draw_line(Vector2(lx, p.y + h - 4), Vector2(lx + step * (1 if k % 2 == 0 else -1), p.y + h + 1), Color.BLACK, 2.0)
			draw_rect(Rect2(p + Vector2(0, 3), Vector2(w, h - 6)), col)
			draw_circle(r.get_center() + Vector2(0, -1), h * 0.45, col)
			draw_circle(Vector2(p.x + (w - 4 if dir > 0 else 4), p.y + h * 0.4), 2.5, pal["enemy_eye"] if not settings.colour_safe else Color.WHITE)
			if settings.colour_safe:
				draw_arc(r.get_center(), h * 0.6, PI, TAU, 12, Color.WHITE, 1.5)
		"flyer":
			var ctr := p + Vector2(w, h) * 0.5
			var flap := 0.6 if settings.reduced_motion else absf(sin(frame * 0.35 + p.x))
			var wc := defs.color(id, "wing") if not settings.colour_safe else Color(pal["moth"]).lightened(0.3)
			draw_colored_polygon(PackedVector2Array([ctr, ctr + Vector2(-12, -10 * flap - 3), ctr + Vector2(-10, 6)]), wc)
			draw_colored_polygon(PackedVector2Array([ctr, ctr + Vector2(12, -10 * flap - 3), ctr + Vector2(10, 6)]), wc)
			draw_circle(ctr, 5.0, col)
			draw_circle(ctr + Vector2(dir * 3, -1), 1.8, Color.BLACK)
			if settings.colour_safe:
				draw_arc(ctr, 9.0, 0, TAU, 14, Color.WHITE, 1.5)
		"boss":
			_draw_boss(e, p, w, h, col)


func _draw_boss(e: Dictionary, p: Vector2, w: float, h: float, col: Color) -> void:
	var mode := str(e["mode"])
	var squat := 6.0 if mode == "tele" else 0.0
	var r := Rect2(p + Vector2(-squat * 0.5, squat), Vector2(w + squat, h - squat))
	var body := col
	if mode == "hurt" and (int(e["timer"]) / 4) % 2 == 0 and not settings.reduced_motion:
		body = Color.WHITE
	draw_rect(Rect2(r.position + Vector2(4, 6), r.size), Color(0, 0, 0, 0.3))
	draw_rect(r, body.darkened(0.25))
	draw_rect(r.grow(-4), body)
	# jaw and eyes
	var dir := int(e["dir"])
	draw_rect(Rect2(r.position + Vector2(8, r.size.y * 0.62), Vector2(r.size.x - 16, 6)), Color(pal["rock_edge"]))
	for k in range(4):
		var tx := r.position.x + 12 + k * (r.size.x - 24) / 3.0
		draw_colored_polygon(PackedVector2Array([Vector2(tx - 4, r.position.y + r.size.y * 0.62), Vector2(tx, r.position.y + r.size.y * 0.62 + 8), Vector2(tx + 4, r.position.y + r.size.y * 0.62)]), Color.WHITE)
	var eye := r.position + Vector2(r.size.x * (0.65 if dir > 0 else 0.35), r.size.y * 0.32)
	draw_circle(eye, 5.0, Color.WHITE)
	draw_circle(eye + Vector2(dir * 1.5, 0), 2.5, Color.BLACK)
	if mode == "daze":
		# weak spot: a glowing crown and stars (shape + colour)
		var top := Vector2(r.get_center().x, r.position.y)
		draw_circle(top, 12.0 + (0.0 if settings.reduced_motion else sin(frame * 0.3) * 2.0), Color(pal["weak"], 0.45))
		draw_colored_polygon(PackedVector2Array([top + Vector2(-12, 0), top + Vector2(-8, -12), top + Vector2(0, -4), top + Vector2(8, -12), top + Vector2(12, 0)]), pal["weak"])
		for k in range(3):
			var a := (frame * 0.12 if not settings.reduced_motion else 0.0) + k * TAU / 3.0
			draw_circle(top + Vector2(cos(a) * 20.0, -18 + sin(a) * 5.0), 3.0, pal["weak"])
	elif mode != "hurt":
		# spikes on its crown: do not land here
		for k in range(5):
			var sx := r.position.x + 6 + k * (r.size.x - 12) / 4.0
			draw_colored_polygon(PackedVector2Array([Vector2(sx - 5, r.position.y + 2), Vector2(sx, r.position.y - 9), Vector2(sx + 5, r.position.y + 2)]), Color(pal["ice"]).lightened(0.3))
	var hp_max := int(defs.num(str(e["id"]), "hp", 3.0))
	for k in range(hp_max):
		var hc := Vector2(r.get_center().x - (hp_max - 1) * 9 + k * 18, r.position.y - 26)
		if k < int(e["hp"]):
			draw_circle(hc, 6.0, pal["spike"])
		else:
			draw_arc(hc, 6.0, 0, TAU, 12, pal["spike"], 2.0)


func _draw_goal() -> void:
	var g := world.level.goal
	var base := Vector2(g.x * TILE + TILE * 0.5, (g.y + 1) * TILE)
	draw_rect(Rect2(base + Vector2(-14, -10), Vector2(28, 10)), Color(pal["rock"]).lightened(0.2))
	draw_rect(Rect2(base + Vector2(-10, -16), Vector2(20, 6)), Color(pal["rock"]).lightened(0.35))
	if world.goal_open():
		var fl := 0.0 if settings.reduced_motion else sin(frame * 0.25) * 3.0
		draw_circle(base + Vector2(0, -30), 26.0, Color(pal["goal"], 0.18))
		draw_colored_polygon(PackedVector2Array([base + Vector2(-11, -16), base + Vector2(-4 + fl, -44), base + Vector2(2, -30), base + Vector2(6 - fl, -50), base + Vector2(11, -16)]), pal["goal"])
		draw_colored_polygon(PackedVector2Array([base + Vector2(-5, -16), base + Vector2(0, -32 + fl), base + Vector2(5, -16)]), pal["ember_core"])
	else:
		draw_string(ThemeDB.fallback_font, base + Vector2(-20, -22), "cold", HORIZONTAL_ALIGNMENT_CENTER, 40, 13, pal["lantern_off"])


func _draw_ember() -> void:
	var c := world.center()
	var s := squash
	var size := Vector2(1.0 + s * 0.6, 1.0 - s * 0.6)
	var core := c + Vector2(0, 3)
	draw_circle(c + Vector2(0, 12), 7.0, Color(0, 0, 0, 0.25))
	draw_circle(core, 14.0, Color(pal["ember"], 0.16))
	var flick := 0.0 if settings.reduced_motion else sin(frame * 0.5) * 2.0
	var top := core + Vector2(-world.vel.x * 1.2, -18.0 * size.y + flick)
	draw_colored_polygon(PackedVector2Array([core + Vector2(-8 * size.x, 0), top, core + Vector2(8 * size.x, 0)]), pal["ember"])
	draw_set_transform(core, 0.0, size)
	draw_circle(Vector2.ZERO, 8.5, pal["ember"])
	draw_circle(Vector2(0, 1), 5.5, pal["ember_core"])
	draw_set_transform(Vector2.ZERO)
	var f := world.facing
	draw_circle(core + Vector2(f * 3.0 - 2.0, -1), 1.6, Color.BLACK)
	draw_circle(core + Vector2(f * 3.0 + 2.0, -1), 1.6, Color.BLACK)
	if world.has_dash and world.dash_cool == 0 and not world.dash_spent:
		draw_arc(core, 11.0, -PI * 0.75, -PI * 0.25, 8, pal["gem"], 2.0)
