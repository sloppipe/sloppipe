class_name Hud
extends CanvasLayer
## Top bar (parcels, task, time, score) and the centered title/result panel.

var _bar: ColorRect
var _parcels: Label
var _task: Label
var _time: Label
var _score: Label
var _center: CenterContainer
var _panel: PanelContainer
var _title: Label
var _body: Label
var _hint: Label


func _ready() -> void:
	_bar = ColorRect.new()
	_bar.color = Color("#1f232b")
	_bar.position = Vector2.ZERO
	_bar.size = Vector2(960, 28)
	add_child(_bar)
	_parcels = _label(Vector2(10, 2), 260, HORIZONTAL_ALIGNMENT_LEFT, 18)
	_task = _label(Vector2(280, 2), 400, HORIZONTAL_ALIGNMENT_CENTER, 18)
	_time = _label(Vector2(690, 2), 120, HORIZONTAL_ALIGNMENT_RIGHT, 18)
	_score = _label(Vector2(820, 2), 130, HORIZONTAL_ALIGNMENT_RIGHT, 18)

	_panel = PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.11, 0.12, 0.15, 0.93)
	sb.border_color = Color("#ebcb8b")
	sb.set_border_width_all(3)
	sb.set_corner_radius_all(10)
	sb.set_content_margin_all(22)
	_panel.add_theme_stylebox_override("panel", sb)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 12)
	_panel.add_child(box)
	_title = Label.new()
	_title.add_theme_font_size_override("font_size", 46)
	_title.add_theme_color_override("font_color", Color("#ebcb8b"))
	_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_title)
	_body = Label.new()
	_body.add_theme_font_size_override("font_size", 20)
	_body.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_body.custom_minimum_size = Vector2(540, 0)
	box.add_child(_body)
	_hint = Label.new()
	_hint.add_theme_font_size_override("font_size", 18)
	_hint.add_theme_color_override("font_color", Color("#a3be8c"))
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_hint)
	_center = CenterContainer.new()
	_center.position = Vector2(0, 28)
	_center.size = Vector2(960, 512)
	_center.add_child(_panel)
	add_child(_center)


func _label(pos: Vector2, width: float, align: HorizontalAlignment, size: int) -> Label:
	var l := Label.new()
	l.position = pos
	l.size = Vector2(width, 24)
	l.horizontal_alignment = align
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_outline_color", Color.BLACK)
	l.add_theme_constant_override("outline_size", 4)
	add_child(l)
	return l


func _show(title: String, body: String, hint: String) -> void:
	_title.text = title
	_body.text = body
	_hint.text = hint
	_center.visible = true


func show_title() -> void:
	_show("DOORSTEP DASH", "Grab a parcel at the DEPOT, run it to the glowing door.\nDeliver %d before the clock hits zero. Mind the cars!\n\nMove: arrows / WASD    Retry: R" % DeliveryRules.PARCELS_TO_WIN, "Press Enter to start")


func show_win(rules: DeliveryRules) -> void:
	var stars := "*".repeat(rules.stars()) + ".".repeat(3 - rules.stars())
	_show("ALL DELIVERED!", "Score %d   (time bonus %d)\nRating  %s" % [rules.score, rules.time_bonus(), stars], "Enter or R to play again")


func show_fail(rules: DeliveryRules) -> void:
	_show("TIME'S UP", "Delivered %d of %d   Score %d" % [rules.delivered, DeliveryRules.PARCELS_TO_WIN, rules.score], "Enter or R to try again")


func hide_panel() -> void:
	_center.visible = false


func update_bar(rules: DeliveryRules, frame: int) -> void:
	_parcels.text = "PARCELS %d/%d" % [rules.delivered, DeliveryRules.PARCELS_TO_WIN]
	if rules.phase != "playing":
		_task.text = ""
	elif rules.carrying >= 0:
		_task.text = "Deliver to door %d" % rules.carrying
	else:
		_task.text = "Pick up at the DEPOT"
	var secs := ceili(rules.time_left / float(DeliveryRules.FPS))
	_time.text = "%d:%02d" % [secs / 60, secs % 60]
	var low := rules.phase == "playing" and secs <= 10
	_time.add_theme_color_override("font_color", Color("#bf616a") if low and frame % 30 < 18 else Color("#eceff4"))
	_score.text = "%d" % rules.score
