extends Node2D
## Bloomguard: a lantern drone defends a night greenhouse from a spore bloom. Ten waves and
## Mother Bloom (campaign), or waves until you fall (endless). The run is an Arena
## (scripts/arena.gd) stepped once per physics frame from the input of that frame; this node
## reads input, runs menus, draws and plays sound, so a replay of the same input with the same
## seed always plays out the same way.

const SAVE_PATH := "user://save.cfg"
const VIEW := Vector2(960, 540)
const END_BEAT_FRAMES := 80
const RESULT_LOCK_FRAMES := 40
const BANNER_FRAMES := 110
const STICK_FIRE := 0.35            # right stick (or arrow keys) past this aims and fires

## Normal and colour-safe palettes. Colour-safe swaps to an Okabe-Ito set and adds shape cues
## (ringed enemy spores, dashed charge lines, a cross on bombs).
const PALETTES := {
	"normal": {"bg": "#0b1418", "floor": "#16252a", "grid": "#1d3036", "frame": "#5b4a3a", "glass": "#2a4652",
		"pot": "#b5653d", "pot_rim": "#d8875a", "leaf": "#3f9a5a", "leaf2": "#62c07a", "flower": "#ffd166",
		"drone": "#ffd27a", "drone_core": "#fff4d0", "glow": "#ffb347", "seed": "#ffe08a",
		"mite": "#b06ad8", "wisp": "#c9f07a", "beetle": "#c24a4a", "spitter": "#3fbf8f", "puff": "#f2a6c8",
		"bloom": "#e0508f", "bloom_core": "#ffd166", "spore": "#e04fd0", "spore_core": "#5a1450",
		"warn": "#ff8a5c", "bomb": "#ffcf3a", "shield": "#6fd6ff", "heart": "#ff5d73", "text": "#eceff4",
		"accent": "#ffcf5a"},
	"safe": {"bg": "#0b1218", "floor": "#1a2229", "grid": "#26313b", "frame": "#6b6b6b", "glass": "#2c3e50",
		"pot": "#d55e00", "pot_rim": "#e69f00", "leaf": "#009e73", "leaf2": "#33b88f", "flower": "#f0e442",
		"drone": "#f0e442", "drone_core": "#ffffff", "glow": "#e69f00", "seed": "#ffffff",
		"mite": "#cc79a7", "wisp": "#56b4e9", "beetle": "#d55e00", "spitter": "#009e73", "puff": "#cc79a7",
		"bloom": "#cc79a7", "bloom_core": "#f0e442", "spore": "#d55e00", "spore_core": "#ffffff",
		"warn": "#e69f00", "bomb": "#f0e442", "shield": "#56b4e9", "heart": "#d55e00", "text": "#ffffff",
		"accent": "#f0e442"},
}

var data: GameData
var arena: Arena
var settings: Settings
var sfx: Sfx
var phase := "title"                 # title | playing | paused | settings | pick | results
var settings_from := "title"
var menu_index := 0
var run_mode := "campaign"
var next_seed := 1                   # seed of the next run (title menu; saved)
var run_seed := 1
var best: Dictionary = {}            # "campaign", "endless" -> best score; "endless_wave"
var new_best := false
var won := false
var runs := 0
var restarts := 0
var frame := 0
var end_left := 0
var result_lock := 0
var banner_left := 0
var banner_text := ""
var shake := 0.0
var flash := 0
var aim_device := "stick"            # stick | mouse (what aims right now)
var mouse_pos := Vector2(480, 285)
var particles: Array[Dictionary] = []
var popups: Array[Dictionary] = []
var trail: Array[Vector2] = []
var pal: Dictionary = {}
var font: Font
var _held_prev: Dictionary = {}
var _edges: Dictionary = {}
var _played: Dictionary = {}         # sounds already played this frame

@onready var hud: Hud = $Hud
var overlay: Node2D


func _ready() -> void:
	add_to_group("gt_observable")
	data = GameData.load_dir()
	for e: String in data.errors:
		push_error("data: " + e)
	settings = Settings.load_saved()
	settings.apply_audio()
	font = ThemeDB.fallback_font
	_apply_palette()
	sfx = Sfx.new()
	add_child(sfx)
	overlay = Node2D.new()
	hud.add_child(overlay)
	overlay.draw.connect(_draw_overlay)
	_load_save()
	arena = Arena.new(data, "campaign", next_seed)
	_show_title()


func _input(event: InputEvent) -> void:
	if event is InputEventMouseMotion:
		mouse_pos = (event as InputEventMouseMotion).position
		aim_device = "mouse"


# ------------------------------------------------------------------ flow

func _start_run(mode: String) -> void:
	runs += 1
	run_mode = mode
	run_seed = next_seed
	next_seed += 1
	_save()
	arena = Arena.new(data, mode, run_seed)
	particles.clear()
	popups.clear()
	trail.clear()
	won = false
	new_best = false
	phase = "playing"
	hud.hide_panel()
	sfx.play("ok")
	sfx.music(true)
	_banner("Wave 1  %s" % str(data.wave(1)["name"]))


func _banner(text: String) -> void:
	banner_text = text
	banner_left = BANNER_FRAMES


func _show_title() -> void:
	phase = "title"
	menu_index = 0
	sfx.music(false)
	_draw_menu()


func _title_items() -> Array[String]:
	return ["Campaign  (10 waves)", "Endless", "Seed  < %d >" % next_seed, "Settings"]


func _pause_items() -> Array[String]:
	return ["Resume", "Restart run", "Settings", "Quit to title"]


func _result_items() -> Array[String]:
	return ["Play again", "Title"]


func _pick_items() -> Array[String]:
	var out: Array[String] = []
	for i in range(arena.offers.size()):
		var id: String = arena.offers[i]
		var u: Dictionary = data.upgrades[id]
		out.append("%d  %s %s  -  %s" % [i + 1, str(u["name"]), _roman(arena.level_of(id) + 1), str(u["desc"])])
	return out


func _draw_menu() -> void:
	match phase:
		"title":
			var b := ""
			if best.has("campaign"):
				b += "Best campaign %d   " % int(best["campaign"])
			if best.has("endless"):
				b += "Best endless %d (wave %d)" % [int(best["endless"]), int(best.get("endless_wave", 0))]
			hud.show_panel(data.title.to_upper(), "Keep the night greenhouse free of spores.\n" + b, _title_items(), menu_index,
				"Move  WASD / left stick     Aim + fire  arrows / right stick / mouse     Dash  Space / Shift / LB     Pause  Esc / Start")
		"paused":
			hud.show_panel("PAUSED", "%s   wave %d   score %d" % [run_mode.capitalize(), arena.wave_no, arena.score], _pause_items(), menu_index)
		"settings":
			hud.show_panel("SETTINGS", "", settings.rows(), menu_index, "Left / right to change")
		"pick":
			hud.show_panel("WAVE %d CLEAR" % arena.wave_no, "Choose a graft for your seed gun", _pick_items(), menu_index,
				"1 / 2 / 3, or up / down and Enter")
		"results":
			var title := "GREENHOUSE SAVED" if won else "OVERGROWN"
			var lines := "Score %d%s\nWave %d   Kills %d   Best multiplier x%d\nTime %s   Hits taken %d   Dashes %d\nGrafts  %s" % [
				arena.score, "   NEW BEST" if new_best else "", arena.wave_no, arena.kills, arena.best_mult,
				Hud.fmt_time(arena.frames), arena.hits_taken, arena.dashes, _picks_text()]
			hud.show_panel(title, lines, _result_items(), menu_index, "seed %d, %s" % [run_seed, run_mode])


func _picks_text() -> String:
	if arena.picks.is_empty():
		return "none"
	var parts: PackedStringArray = []
	for id: String in data.upgrade_order:
		if arena.level_of(id) > 0:
			parts.append("%s %s" % [str(data.upgrades[id]["name"]), _roman(arena.level_of(id))])
	return ", ".join(parts)


func _roman(n: int) -> String:
	return ["", "I", "II", "III", "IV", "V"][clampi(n, 0, 5)]


func _end_run() -> void:
	phase = "results"
	menu_index = 0
	result_lock = RESULT_LOCK_FRAMES
	var k := run_mode
	new_best = arena.score > int(best.get(k, 0))
	if new_best:
		best[k] = arena.score
	if run_mode == "endless":
		best["endless_wave"] = maxi(int(best.get("endless_wave", 0)), arena.wave_no)
	_save()
	sfx.music(false)
	_draw_menu()


func _load_save() -> void:
	var cf := ConfigFile.new()
	if cf.load(SAVE_PATH) == OK:
		next_seed = maxi(1, int(cf.get_value("run", "seed", 1)))
		for k: String in cf.get_section_keys("best") if cf.has_section("best") else PackedStringArray():
			best[k] = int(cf.get_value("best", k))


func _save() -> void:
	var cf := ConfigFile.new()
	cf.set_value("run", "seed", next_seed)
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
	_played.clear()
	for a: String in ["dash"]:
		_edges[a] = _edge(a)
	match phase:
		"title":
			_menu_input(_title_items().size())
		"paused":
			_menu_input(_pause_items().size())
		"settings":
			_settings_input()
		"playing":
			_play_frame()
		"pick":
			_pick_input()
		"results":
			result_lock = maxi(0, result_lock - 1)
			if result_lock == 0:
				_menu_input(_result_items().size())
	_juice()
	var bar := phase in ["playing", "paused", "pick"]
	var wt := ("Wave %d/%d" % [arena.wave_no, data.boss_wave]) if run_mode == "campaign" else ("Endless  wave %d" % arena.wave_no)
	hud.update_bar(bar, wt, arena.score, arena.mult, int(best.get(run_mode, 0)), pal["accent"])
	var a := 0.0
	if phase == "playing" and banner_left > 0:
		banner_left -= 1
		a = clampf(banner_left / 25.0, 0.0, 1.0)
	hud.banner(banner_text, a)
	queue_redraw()
	overlay.queue_redraw()


func _nav_down() -> bool:
	return Input.is_action_just_pressed("move_down") or Input.is_action_just_pressed("aim_down")


func _nav_up() -> bool:
	return Input.is_action_just_pressed("move_up") or Input.is_action_just_pressed("aim_up")


func _menu_input(count: int) -> void:
	if _nav_down():
		menu_index = (menu_index + 1) % count
		sfx.play("move")
		_draw_menu()
	elif _nav_up():
		menu_index = (menu_index + count - 1) % count
		sfx.play("move")
		_draw_menu()
	elif phase == "title" and menu_index == 2 and (Input.is_action_just_pressed("move_left") or Input.is_action_just_pressed("aim_left")):
		next_seed = maxi(1, next_seed - 1)
		sfx.play("move")
		_draw_menu()
	elif phase == "title" and menu_index == 2 and (Input.is_action_just_pressed("move_right") or Input.is_action_just_pressed("aim_right")):
		next_seed += 1
		sfx.play("move")
		_draw_menu()
	elif phase == "paused" and (Input.is_action_just_pressed("pause") or Input.is_action_just_pressed("back")):
		_resume()
	elif Input.is_action_just_pressed("confirm"):
		sfx.play("ok")
		match phase:
			"title":
				match menu_index:
					0:
						_start_run("campaign")
					1:
						_start_run("endless")
					2:
						next_seed += 1
						_draw_menu()
					3:
						_open_settings()
			"paused":
				match menu_index:
					0:
						_resume()
					1:
						restarts += 1
						next_seed = run_seed
						_start_run(run_mode)
					2:
						_open_settings()
					3:
						_show_title()
			"results":
				if menu_index == 0:
					_start_run(run_mode)
				else:
					_show_title()


func _open_settings() -> void:
	settings_from = phase
	phase = "settings"
	menu_index = 0
	_draw_menu()


func _settings_input() -> void:
	var n := settings.rows().size()
	var dir := 0
	if _nav_down():
		menu_index = (menu_index + 1) % n
	elif _nav_up():
		menu_index = (menu_index + n - 1) % n
	elif Input.is_action_just_pressed("move_left") or Input.is_action_just_pressed("aim_left"):
		dir = -1
	elif Input.is_action_just_pressed("move_right") or Input.is_action_just_pressed("aim_right"):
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
	menu_index = 2 if phase == "paused" else 3
	sfx.play("ok")
	_draw_menu()


func _resume() -> void:
	phase = "playing"
	hud.hide_panel()
	sfx.play("pause")


func _pick_input() -> void:
	var n := arena.offers.size()
	var chosen := -1
	for i in range(n):
		if Input.is_action_just_pressed("pick_%d" % (i + 1)):
			chosen = i
	if chosen < 0:
		if _nav_down():
			menu_index = (menu_index + 1) % n
			sfx.play("move")
			_draw_menu()
		elif _nav_up():
			menu_index = (menu_index + n - 1) % n
			sfx.play("move")
			_draw_menu()
		elif Input.is_action_just_pressed("confirm"):
			chosen = menu_index
	if chosen >= 0 and arena.choose(chosen):
		for ev: Dictionary in arena.events:
			_on_event(ev)
		phase = "playing"
		hud.hide_panel()
		_banner("Wave %d  %s" % [arena.wave_no + 1, str(data.wave(arena.wave_no + 1)["name"])])


## The input of this frame for the Arena. Arrow keys and the right stick aim and fire together;
## the mouse aims at the cursor and fires with the left button (or the fire action).
func _frame_input() -> Dictionary:
	var move := Input.get_vector("move_left", "move_right", "move_up", "move_down", 0.2)
	var stick := Input.get_vector("aim_left", "aim_right", "aim_up", "aim_down", 0.2)
	var aim := Vector2.ZERO
	var fire := false
	if stick.length() > STICK_FIRE:
		aim = stick
		fire = true
		aim_device = "stick"
	elif aim_device == "mouse":
		var to := mouse_pos - position - arena.pos
		if to.length() > 4.0:
			aim = to
		fire = Input.is_action_pressed("fire")
	else:
		fire = Input.is_action_pressed("fire")
	return {"move": move, "aim": aim, "fire": fire, "dash": bool(_edges["dash"])}


func _play_frame() -> void:
	if Input.is_action_just_pressed("pause"):
		phase = "paused"
		menu_index = 0
		sfx.play("pause")
		_draw_menu()
		return
	if end_left > 0:
		end_left -= 1
		arena.step({})
		if end_left == 0:
			_end_run()
		return
	arena.step(_frame_input())
	for ev: Dictionary in arena.events:
		_on_event(ev)
	if arena.state == "pick":
		phase = "pick"
		menu_index = 0
		_draw_menu()
	elif arena.state in ["dead", "won"]:
		won = arena.state == "won"
		end_left = END_BEAT_FRAMES


## Press edge from the held state (a press counts in the very frame it lands), plus a press and
## release inside one frame.
func _edge(action: String) -> bool:
	var held := Input.is_action_pressed(action)
	var was := bool(_held_prev.get(action, false))
	_held_prev[action] = held
	return (held and not was) or (Input.is_action_just_pressed(action) and not held and not was)


func _on_event(ev: Dictionary) -> void:
	var ev_name: String = ev["e"]
	var at: Vector2 = ev["pos"]
	if not _played.has(ev_name):
		_played[ev_name] = true
		if ev_name != "shoot" or arena.shots_fired % 2 == 0:
			sfx.play(ev_name, 1.0 + 0.05 * (frame % 4) if ev_name in ["kill", "hit", "shoot"] else 1.0)
	match ev_name:
		"kill":
			var kind: String = ev["kind"]
			_burst(at, pal.get(kind, pal["mite"]), 10 if kind != "bloom" else 60, 2.5)
			if int(ev["mult"]) > 1 or int(ev["gain"]) >= 100:
				_popup("+%d" % int(ev["gain"]), at, pal["accent"])
			if int(ev["mult"]) > 1 and arena.combo % data.ti("combo_per_mult") == 0:
				_popup("x%d" % int(ev["mult"]), at + Vector2(0, -18), pal["accent"])
		"hurt":
			shake = 9.0
			flash = 8
			_burst(at, pal["heart"], 18, 3.0)
		"shield_break":
			shake = 5.0
			_burst(at, pal["shield"], 18, 3.0)
			_popup("shield", at + Vector2(0, -22), pal["shield"])
		"dead":
			shake = 14.0
			flash = 14
			_burst(at, pal["drone"], 50, 4.0)
		"bomb":
			shake = 12.0
			flash = 12
			_burst(at, pal["bomb"], 40, 6.0)
			_popup("BLOOM BOMB", at + Vector2(0, -26), pal["bomb"])
		"shield":
			_popup("SHIELD", at + Vector2(0, -26), pal["shield"])
		"dash":
			pass
		"thud":
			shake = 3.0
		"wave_clear":
			_popup("WAVE CLEAR", Arena.CENTER + Vector2(0, -60), pal["accent"])
		"boss":
			shake = 6.0
			_banner("Mother Bloom wakes")
		"enrage":
			shake = 8.0
			_popup("ENRAGED", at + Vector2(0, -60), pal["bloom"])
		"boss_down":
			shake = 16.0
			flash = 16
			_burst(at, pal["bloom_core"], 80, 6.0)
		"won":
			_banner("The greenhouse is safe")
		"upgrade":
			var id: String = ev["id"]
			_popup("%s %s" % [str(data.upgrades[id]["name"]), _roman(arena.level_of(id))], at + Vector2(0, -26), pal["accent"])
		"wave_start":
			if int(ev["wave"]) > 1:
				_banner("Wave %d  %s" % [int(ev["wave"]), str(data.wave(int(ev["wave"]))["name"])])


func _popup(text: String, at: Vector2, col: Color) -> void:
	popups.append({"text": text, "pos": at, "t": 0, "color": col})


func _burst(at: Vector2, col: Color, amount: int, speed: float) -> void:
	if settings.reduced_motion:
		amount = maxi(3, amount / 4)
	for i in range(amount):
		var ang := TAU * i / amount + (frame % 7) * 0.37
		var sp := speed * (0.4 + 0.6 * float((i * 37 + frame) % 11) / 10.0)
		particles.append({"p": at, "v": Vector2.from_angle(ang) * sp, "life": 26 + (i % 9), "max": 34, "c": col})


func _juice() -> void:
	if shake > 0.0:
		shake = maxf(0.0, shake - 0.7)
	var s := shake * settings.shake_scale()
	position = Vector2(sin(frame * 1.7) * s, cos(frame * 2.3) * s) if s > 0.05 else Vector2.ZERO
	if flash > 0:
		flash -= 1
	for p: Dictionary in particles:
		p["p"] = Vector2(p["p"]) + Vector2(p["v"])
		p["v"] = Vector2(p["v"]) * 0.92
		p["life"] = int(p["life"]) - 1
	particles = particles.filter(func(p: Dictionary) -> bool: return int(p["life"]) > 0)
	for p: Dictionary in popups:
		p["t"] = int(p["t"]) + 1
		if not settings.reduced_motion:
			p["pos"] = Vector2(p["pos"]) + Vector2(0, -0.6)
	popups = popups.filter(func(p: Dictionary) -> bool: return int(p["t"]) < 60)
	if phase == "playing" and arena.dash_left > 0 and not settings.reduced_motion:
		trail.append(arena.pos)
	elif not trail.is_empty():
		trail.pop_front()
	while trail.size() > 8:
		trail.pop_front()


# ------------------------------------------------------------------ drawing

func _draw() -> void:
	var c: Dictionary = pal
	draw_rect(Rect2(Vector2(-20, -20), VIEW + Vector2(40, 40)), c["bg"])
	_draw_greenhouse()
	for w: Dictionary in arena.warnings:
		_draw_warning(w)
	for k: Dictionary in arena.pickups:
		_draw_pickup(k)
	for i in range(trail.size()):
		draw_circle(trail[i], 9.0, Color(c["glow"], 0.08 * (i + 1)))
	for e: Dictionary in arena.enemies:
		_draw_enemy(e)
	for s: Dictionary in arena.shots:
		var p: Vector2 = s["pos"]
		var v: Vector2 = s["vel"]
		draw_line(p - v * 1.2, p, Color(c["seed"], 0.35), float(s["r"]))
		draw_circle(p, float(s["r"]), c["seed"])
	for s: Dictionary in arena.spores:
		var p: Vector2 = s["pos"]
		var r: float = s["r"]
		draw_circle(p, r, c["spore"])
		draw_circle(p, r * 0.45, c["spore_core"])
		if settings.colour_safe:
			draw_arc(p, r + 2.5, 0, TAU, 14, Color.WHITE, 1.5)
	if arena.state != "dead" or end_left > END_BEAT_FRAMES - 4:
		_draw_drone()
	for p: Dictionary in particles:
		draw_circle(p["p"], 2.5 * float(p["life"]) / float(p["max"]) + 0.8, Color(p["c"], clampf(float(p["life"]) / 20.0, 0.0, 1.0)))
	for p: Dictionary in popups:
		var a := 1.0 - maxf(0.0, (int(p["t"]) - 40) / 20.0)
		_text(p["pos"], p["text"], 17, Color(p["color"], a), true)
	if flash > 0 and not settings.reduced_motion:
		draw_rect(Rect2(-position, VIEW), Color(1, 1, 1, 0.025 * flash))


func _draw_greenhouse() -> void:
	var c: Dictionary = pal
	var r := Rect2(Vector2(Arena.LEFT, Arena.TOP), Vector2(Arena.RIGHT - Arena.LEFT, Arena.BOTTOM - Arena.TOP))
	# glass walls behind the frame
	for x in range(0, 960, 64):
		draw_rect(Rect2(x + 4, 30, 56, 16), c["glass"])
	draw_rect(r, c["floor"])
	for x in range(int(Arena.LEFT), int(Arena.RIGHT), 48):
		draw_line(Vector2(x, Arena.TOP), Vector2(x, Arena.BOTTOM), c["grid"], 1.0)
	for y in range(int(Arena.TOP), int(Arena.BOTTOM), 48):
		draw_line(Vector2(Arena.LEFT, y), Vector2(Arena.RIGHT, y), c["grid"], 1.0)
	# moss in the cracks (fixed pattern from the tile index)
	for i in range(70):
		var h := (i * 2654435761) & 0xffffff
		var p := Vector2(Arena.LEFT + float(h % 900), Arena.TOP + float((h >> 10) % 470))
		draw_circle(p, 1.5 + (h % 3), Color(c["leaf"], 0.18))
	draw_rect(r, c["frame"], false, 6.0)
	for x in range(int(Arena.LEFT), int(Arena.RIGHT) + 1, 152):
		draw_rect(Rect2(x - 3, Arena.TOP - 14, 6, 14), c["frame"])
	for pc: Vector2 in Arena.PLANTERS:
		draw_circle(pc, Arena.PLANTER_R + 3, c["pot_rim"])
		draw_circle(pc, Arena.PLANTER_R, c["pot"])
		draw_circle(pc, Arena.PLANTER_R - 7, Color(c["bg"], 0.6))
		for k in range(6):
			var ang := TAU * k / 6.0 + pc.x * 0.01
			var sway := 0.0 if settings.reduced_motion else sin(frame * 0.03 + k) * 0.08
			_leaf(pc + Vector2.from_angle(ang + sway) * 11.0, ang + sway, 15.0, c["leaf"] if k % 2 == 0 else c["leaf2"])
		draw_circle(pc, 5.0, c["flower"])


func _leaf(at: Vector2, ang: float, length: float, col: Color) -> void:
	var d := Vector2.from_angle(ang)
	var n := d.orthogonal()
	draw_colored_polygon(PackedVector2Array([at - d * length * 0.5, at + n * length * 0.3, at + d * length * 0.6, at - n * length * 0.3]), col)


func _draw_warning(w: Dictionary) -> void:
	var p: Vector2 = w["pos"]
	var boss: bool = w["boss"]
	var total := data.ti("spawn_warn_frames") * (2 if boss else 1)
	var k := 1.0 - float(w["left"]) / total
	var r := (46.0 if boss else 14.0) * (0.4 + 0.6 * k)
	draw_arc(p, r, 0, TAU, 24, Color(pal["warn"], 0.4 + 0.5 * k), 2.0)
	draw_circle(p, r * 0.35 * k, Color(pal["warn"], 0.5))
	if settings.colour_safe:
		_text(p + Vector2(0, 5), "!", 16, Color.WHITE, true)


func _draw_pickup(k: Dictionary) -> void:
	var p: Vector2 = k["pos"]
	var life: int = k["life"]
	if life < 120 and not settings.reduced_motion and (life / 6) % 2 == 0:
		return
	var bob := 0.0 if settings.reduced_motion else sin(frame * 0.1) * 2.0
	p += Vector2(0, bob)
	if str(k["kind"]) == "bomb":
		for i in range(8):
			var d := Vector2.from_angle(TAU * i / 8.0 + frame * 0.02)
			draw_line(p + d * 9.0, p + d * 15.0, pal["bomb"], 2.0)
		draw_circle(p, 8.0, pal["bomb"])
		if settings.colour_safe:
			draw_line(p + Vector2(-4, -4), p + Vector2(4, 4), Color.BLACK, 2.0)
			draw_line(p + Vector2(4, -4), p + Vector2(-4, 4), Color.BLACK, 2.0)
	else:
		_hexagon(p, 11.0, Color(pal["shield"], 0.35), true)
		_hexagon(p, 11.0, pal["shield"], false)
	if life < 120 and settings.reduced_motion:
		draw_arc(p, 18.0, -PI / 2, -PI / 2 + TAU * life / 120.0, 20, Color(pal["text"], 0.6), 1.5)


func _hexagon(p: Vector2, r: float, col: Color, filled: bool) -> void:
	var pts := PackedVector2Array()
	for i in range(7):
		pts.append(p + Vector2.from_angle(TAU * i / 6.0 + PI / 6.0) * r)
	if filled:
		pts.remove_at(6)
		draw_colored_polygon(pts, col)
	else:
		draw_polyline(pts, col, 2.0)


func _draw_enemy(e: Dictionary) -> void:
	var p: Vector2 = e["pos"]
	var r: float = e["r"]
	var kind: String = e["kind"]
	var col: Color = pal.get(kind, pal["mite"])
	if int(e["flash"]) > 0:
		col = col.lerp(Color.WHITE, 0.7)
	var to := (arena.pos - p).normalized()
	match str(e["b"]):
		"chaser":
			for i in range(7):
				var d := Vector2.from_angle(TAU * i / 7.0 + float(e["phase"]) + (0.0 if settings.reduced_motion else frame * 0.05))
				draw_line(p + d * r * 0.7, p + d * (r + 4.0), col, 2.0)
			draw_circle(p, r * 0.85, col)
			_eyes(p + to * r * 0.3, to, 2.0)
		"weaver":
			var v: Vector2 = e["vel"]
			var back := -v.normalized() if v.length() > 0.1 else -to
			draw_colored_polygon(PackedVector2Array([p + back.orthogonal() * r * 0.8, p - back * r, p - back.orthogonal() * r * 0.8, p + back * r * 2.2]), Color(col, 0.55))
			draw_circle(p, r, col)
			_eyes(p + to * r * 0.3, to, 1.8)
		"charger":
			var d: Vector2 = e["dir"] if str(e["mode"]) in ["windup", "charge"] else to
			if str(e["mode"]) == "windup":
				_charge_line(p, d)
			var body := PackedVector2Array()
			for i in range(16):
				var ang := TAU * i / 16.0
				body.append(p + d * cos(ang) * r * 1.15 + d.orthogonal() * sin(ang) * r * 0.85)
			draw_colored_polygon(body, col)
			draw_line(p + d * r * 0.2, p + d * r * 1.6, col.darkened(0.3), 4.0)
			draw_line(p - d.orthogonal() * r * 0.85, p + d.orthogonal() * r * 0.85, col.darkened(0.35), 2.0)
			_eyes(p + d * r * 0.55, d, 2.2)
		"shooter":
			draw_circle(p, r, col)
			var open := str(e["mode"]) == "aim"
			for i in range(5):
				var ang := TAU * i / 5.0 + to.angle()
				_leaf(p + Vector2.from_angle(ang) * r, ang, 12.0, col.darkened(0.25))
			draw_circle(p + to * r * 0.45, r * (0.55 if open else 0.25), pal["spore_core"])
		"splitter":
			for i in range(8):
				draw_circle(p + Vector2.from_angle(TAU * i / 8.0) * r * 0.72, r * 0.42, col.darkened(0.1))
			draw_circle(p, r * 0.85, col)
			_eyes(p + to * r * 0.25, to, 2.6)
		"boss":
			_draw_boss(e, col)


func _charge_line(p: Vector2, d: Vector2) -> void:
	var colr := Color(pal["warn"], 0.55)
	if settings.colour_safe:
		for i in range(0, 220, 24):
			draw_line(p + d * i, p + d * (i + 12), colr, 3.0)
	else:
		draw_line(p, p + d * 220.0, colr, 3.0)


func _eyes(at: Vector2, look: Vector2, size: float) -> void:
	var n := look.orthogonal() * size * 1.6
	draw_circle(at + n, size, Color.WHITE)
	draw_circle(at - n, size, Color.WHITE)
	draw_circle(at + n + look * size * 0.4, size * 0.5, Color.BLACK)
	draw_circle(at - n + look * size * 0.4, size * 0.5, Color.BLACK)


func _draw_boss(e: Dictionary, col: Color) -> void:
	var p: Vector2 = e["pos"]
	var r: float = e["r"]
	var spin: float = 0.0 if settings.reduced_motion else float(e["spin"])
	for i in range(8):
		var ang := TAU * i / 8.0 + spin
		_leaf(p + Vector2.from_angle(ang) * r * 0.8, ang, r * 1.1, col if i % 2 == 0 else col.darkened(0.2))
	draw_circle(p, r * 0.62, pal["bloom_core"])
	draw_circle(p, r * 0.62, col.darkened(0.4), false, 3.0)
	var to := (arena.pos - p).normalized()
	_eyes(p + to * 6.0, to, 5.0)
	if str(e["mode"]) == "enraged":
		draw_arc(p, r * 1.35, 0, TAU, 32, Color(pal["warn"], 0.5), 3.0)


func _draw_drone() -> void:
	var p := arena.pos
	var c: Dictionary = pal
	var blink := arena.hurt_left > 0 and (arena.hurt_left / 4) % 2 == 0
	if blink and not settings.reduced_motion:
		return
	draw_circle(p, 24.0, Color(c["glow"], 0.10))
	draw_circle(p, 16.0, Color(c["glow"], 0.16))
	draw_line(p, p + arena.aim * 18.0, c["drone"].darkened(0.3), 5.0)
	draw_circle(p, data.t("player_radius"), c["drone"])
	draw_circle(p, 4.5, c["drone_core"])
	if arena.shield:
		_hexagon(p, 17.0, c["shield"], false)
	if arena.invulnerable():
		draw_arc(p, 20.0, 0, TAU, 20, Color(c["text"], 0.5), 1.5)
	if arena.dash_cool > 0:
		var k := 1.0 - float(arena.dash_cool) / float(data.ti("dash_cooldown") + data.ti("dash_frames"))
		draw_arc(p, 13.5, -PI / 2, -PI / 2 + TAU * k, 18, Color(c["text"], 0.45), 2.0)
	if aim_device == "mouse" and phase == "playing":
		var m := mouse_pos - position
		draw_arc(m, 7.0, 0, TAU, 14, Color(c["text"], 0.7), 1.5)
		draw_line(m + Vector2(-10, 0), m + Vector2(-4, 0), Color(c["text"], 0.7), 1.5)
		draw_line(m + Vector2(4, 0), m + Vector2(10, 0), Color(c["text"], 0.7), 1.5)


## Hearts, shield and grafts on the bar; the boss bar at the bottom. Drawn on a node inside the
## HUD layer, above the bar and unaffected by screen shake.
func _draw_overlay() -> void:
	if not (phase in ["playing", "paused", "pick"]):
		return
	var ov := overlay
	for i in range(data.ti("player_hp")):
		var at := Vector2(18 + i * 26, 15)
		var full := i < arena.hp
		var col: Color = pal["heart"] if full else Color(pal["text"], 0.22)
		ov.draw_circle(at + Vector2(-4, -2), 5.0, col)
		ov.draw_circle(at + Vector2(4, -2), 5.0, col)
		ov.draw_colored_polygon(PackedVector2Array([at + Vector2(-9, 0), at + Vector2(9, 0), at + Vector2(0, 9)]), col)
	if arena.shield:
		var hp := Vector2(18 + data.ti("player_hp") * 26, 15)
		var pts := PackedVector2Array()
		for k in range(7):
			pts.append(hp + Vector2.from_angle(TAU * k / 6.0 + PI / 6.0) * 9.0)
		ov.draw_polyline(pts, pal["shield"], 2.0)
	var parts: PackedStringArray = []
	for id: String in data.upgrade_order:
		if arena.level_of(id) > 0:
			parts.append("%s %s" % [str(data.upgrades[id]["name"]), _roman(arena.level_of(id))])
	if not parts.is_empty():
		_text_on(ov, Vector2(32, 518), "  ".join(parts), 14, Color(pal["text"], 0.75), false)
	var b := arena.boss()
	if not b.is_empty():
		var w := 520.0
		var at := Vector2(480 - w / 2, 486)
		ov.draw_rect(Rect2(at, Vector2(w, 10)), Color(0, 0, 0, 0.6))
		ov.draw_rect(Rect2(at, Vector2(w * maxf(0.0, float(b["hp"])) / float(b["max_hp"]), 10)), pal["bloom"])
		ov.draw_rect(Rect2(at, Vector2(w, 10)), Color(pal["text"], 0.6), false, 1.0)
		_text_on(ov, at + Vector2(w / 2, -4), "MOTHER BLOOM", 14, pal["text"], true)


func _text(at: Vector2, s: String, size: int, col: Color, centered: bool) -> void:
	_text_on(self, at, s, size, col, centered)


func _text_on(ci: CanvasItem, at: Vector2, s: String, size: int, col: Color, centered: bool) -> void:
	var x := at.x
	if centered:
		x -= font.get_string_size(s, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x / 2.0
	ci.draw_string_outline(font, Vector2(x, at.y), s, HORIZONTAL_ALIGNMENT_LEFT, -1, size, 4, Color(0, 0, 0, col.a))
	ci.draw_string(font, Vector2(x, at.y), s, HORIZONTAL_ALIGNMENT_LEFT, -1, size, col)


# ------------------------------------------------------------------ test view

func gt_state() -> Dictionary:
	var b := arena.boss()
	var ups: PackedStringArray = []
	for id: String in data.upgrade_order:
		if arena.level_of(id) > 0:
			ups.append("%s:%d" % [id, arena.level_of(id)])
	return {
		"phase": phase, "menu": menu_index, "mode": run_mode, "seed": run_seed, "next_seed": next_seed, "runs": runs,
		"restarts": restarts, "state": arena.state, "wave": arena.wave_no, "frames": arena.frames,
		"score": arena.score, "mult": arena.mult, "best_mult": arena.best_mult, "combo": arena.combo,
		"kills": arena.kills, "spawned": arena.spawned, "hp": arena.hp, "shield": arena.shield,
		"hurt_left": arena.hurt_left, "hits_taken": arena.hits_taken, "invulnerable": arena.invulnerable(),
		"dash_left": arena.dash_left, "dash_iframes": arena.dash_iframes_left, "dash_cool": arena.dash_cool,
		"dashes": arena.dashes, "bombs": arena.bombs, "shields_got": arena.shields_got,
		"enemies": arena.enemies.size(), "spores": arena.spores.size(), "pickups": arena.pickups.size(),
		"shots": arena.shots.size(), "shots_fired": arena.shots_fired, "boss_seen": arena.boss_seen,
		"boss_hp": int(ceil(float(b["hp"]))) if not b.is_empty() else 0, "boss_down": arena.boss_down,
		"offers": ",".join(arena.offers), "picks": arena.picks.size(), "upgrades": ",".join(ups),
		"won": won, "new_best": new_best, "best": int(best.get(run_mode, 0)),
		"x": int(round(arena.pos.x)), "y": int(round(arena.pos.y)), "aim_x": snappedf(arena.aim.x, 0.01),
		"aim_y": snappedf(arena.aim.y, 0.01), "aim_device": aim_device,
		"volume": settings.volume, "shake": settings.shake, "reduced_motion": settings.reduced_motion,
		"colour_safe": settings.colour_safe, "arena": arena.snapshot(),
	}
