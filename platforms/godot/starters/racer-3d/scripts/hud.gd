class_name Hud
extends CanvasLayer
## Race HUD: time, checkpoints, best, speed, countdown, flashes, and the title/finish panel.

var _time: Label
var _cps: Label
var _best: Label
var _speed: Label
var _big: Label
var _flash: Label
var _flash_t := 0
var _center: CenterContainer
var _title: Label
var _body: Label
var _hint: Label


func _ready() -> void:
	var bar := ColorRect.new()
	bar.color = Color(0.06, 0.07, 0.09, 0.55)
	bar.size = Vector2(960, 40)
	add_child(bar)
	_time = _label(Vector2(16, 4), 260, HORIZONTAL_ALIGNMENT_LEFT, 26)
	_cps = _label(Vector2(330, 4), 300, HORIZONTAL_ALIGNMENT_CENTER, 26)
	_best = _label(Vector2(680, 4), 264, HORIZONTAL_ALIGNMENT_RIGHT, 22)
	_speed = _label(Vector2(700, 480), 244, HORIZONTAL_ALIGNMENT_RIGHT, 40)
	_big = _label(Vector2(0, 170), 960, HORIZONTAL_ALIGNMENT_CENTER, 110)
	_big.add_theme_color_override("font_color", Color("#ffb347"))
	_big.add_theme_constant_override("outline_size", 12)
	_flash = _label(Vector2(0, 110), 960, HORIZONTAL_ALIGNMENT_CENTER, 38)
	_flash.add_theme_constant_override("outline_size", 8)

	var panel := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.07, 0.09, 0.12, 0.9)
	sb.border_color = Color("#ffb347")
	sb.set_border_width_all(3)
	sb.set_corner_radius_all(12)
	sb.set_content_margin_all(24)
	panel.add_theme_stylebox_override("panel", sb)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 12)
	panel.add_child(box)
	_title = Label.new()
	_title.add_theme_font_size_override("font_size", 50)
	_title.add_theme_color_override("font_color", Color("#ffb347"))
	_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_title)
	_body = Label.new()
	_body.add_theme_font_size_override("font_size", 21)
	_body.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_body.custom_minimum_size = Vector2(560, 0)
	box.add_child(_body)
	_hint = Label.new()
	_hint.add_theme_font_size_override("font_size", 19)
	_hint.add_theme_color_override("font_color", Color("#5fd38d"))
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_hint)
	_center = CenterContainer.new()
	_center.size = Vector2(960, 540)
	_center.add_child(panel)
	add_child(_center)


func _label(pos: Vector2, width: float, align: HorizontalAlignment, size: int) -> Label:
	var l := Label.new()
	l.position = pos
	l.size = Vector2(width, size + 10)
	l.horizontal_alignment = align
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.85))
	l.add_theme_constant_override("outline_size", 5)
	add_child(l)
	return l


func _show(title: String, body: String, hint: String) -> void:
	_title.text = title
	_body.text = body
	_hint.text = hint
	_center.visible = true


func show_title(course_name: String) -> void:
	_show("HOVERLOOP", "%s: one lap, five glowing gates, in order.\nNo rails on the bridge. Fall in and you restart at the last gate.\n\nThrottle W/Up   Brake S/Down   Steer A D/Left Right   Reset R" % course_name, "Press Enter to start")


func show_finish(rules: RaceRules) -> void:
	var best := "  NEW BEST!" if rules.best_frames == rules.finish_frames else "   best " + RaceRules.format_time(rules.best_frames)
	_show("FINISH!", "Time %s%s\nResets %d   Bumps %d" % [RaceRules.format_time(rules.finish_frames), best, rules.resets, rules.wall_hits], "Enter to race again")


func hide_panel() -> void:
	_center.visible = false


func flash(text: String, color: Color) -> void:
	_flash.text = text
	_flash.add_theme_color_override("font_color", color)
	_flash_t = 50


func update_bar(rules: RaceRules, speed: float, frame: int, reset_flash: int) -> void:
	_time.text = "TIME " + RaceRules.format_time(rules.finish_frames if rules.phase == "finished" else rules.race_frames)
	var shown := mini(rules.next_cp, rules.checkpoints_total - 1)
	_cps.text = "GATE %d/%d" % [shown, rules.checkpoints_total - 1] if rules.next_cp < rules.checkpoints_total - 1 else "TO THE FINISH"
	if rules.phase == "finished":
		_cps.text = "FINISHED"
	_best.text = "BEST " + (RaceRules.format_time(rules.best_frames) if rules.best_frames > 0 else "--:--.--")
	_speed.text = "%d km/h" % int(absf(speed) * 3.6)
	if rules.phase == "countdown":
		_big.text = str(rules.countdown_number())
	elif rules.phase == "racing" and rules.race_frames < 50:
		_big.text = "GO!"
	else:
		_big.text = ""
	if reset_flash > 0:
		flash("RESET", Color("#ffd166"))
	_flash_t = maxi(0, _flash_t - 1)
	_flash.visible = _flash_t > 0 and (_flash_t > 15 or frame % 6 < 4)
