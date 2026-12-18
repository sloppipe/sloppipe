class_name Hud
extends CanvasLayer
## Top bar (level, time, best, shards, deaths), the entry banner, and every menu/result panel.

const W := 960.0

var _bar: ColorRect
var _level: Label
var _time: Label
var _best: Label
var _shards: Label
var _deaths: Label
var _banner: Label
var _center: CenterContainer
var _panel: PanelContainer
var _style: StyleBoxFlat
var _title: Label
var _body: Label
var _items: VBoxContainer
var _hint: Label
var _accent := Color("#ffb347")


func _ready() -> void:
	_bar = ColorRect.new()
	_bar.color = Color(0.05, 0.06, 0.1, 0.78)
	_bar.size = Vector2(W, 30)
	add_child(_bar)
	_level = _label(Vector2(10, 3), 330, HORIZONTAL_ALIGNMENT_LEFT, 18)
	_time = _label(Vector2(340, 3), 140, HORIZONTAL_ALIGNMENT_RIGHT, 18)
	_best = _label(Vector2(490, 5), 170, HORIZONTAL_ALIGNMENT_LEFT, 15)
	_shards = _label(Vector2(670, 3), 140, HORIZONTAL_ALIGNMENT_RIGHT, 18)
	_deaths = _label(Vector2(820, 3), 130, HORIZONTAL_ALIGNMENT_RIGHT, 18)
	_banner = _label(Vector2(0, 64), W, HORIZONTAL_ALIGNMENT_CENTER, 24)
	_banner.add_theme_constant_override("outline_size", 6)

	_panel = PanelContainer.new()
	_style = StyleBoxFlat.new()
	_style.bg_color = Color(0.06, 0.07, 0.12, 0.94)
	_style.border_color = _accent
	_style.set_border_width_all(3)
	_style.set_corner_radius_all(12)
	_style.set_content_margin_all(22)
	_panel.add_theme_stylebox_override("panel", _style)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 10)
	_panel.add_child(box)
	_title = Label.new()
	_title.add_theme_font_size_override("font_size", 44)
	_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_title)
	_body = Label.new()
	_body.add_theme_font_size_override("font_size", 19)
	_body.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_body.custom_minimum_size = Vector2(520, 0)
	box.add_child(_body)
	_items = VBoxContainer.new()
	_items.add_theme_constant_override("separation", 4)
	box.add_child(_items)
	_hint = Label.new()
	_hint.add_theme_font_size_override("font_size", 15)
	_hint.add_theme_color_override("font_color", Color("#9aa7bd"))
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(_hint)
	_center = CenterContainer.new()
	_center.position = Vector2(0, 30)
	_center.size = Vector2(W, 510)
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


func set_accent(c: Color) -> void:
	_accent = c
	_style.border_color = c
	_title.add_theme_color_override("font_color", c)


## Show a panel. `items` are menu rows; `selected` is highlighted (shape cue: a leading marker).
func show_panel(title: String, body: String, items: Array[String] = [], selected: int = -1, hint: String = "") -> void:
	_title.text = title
	_body.text = body
	_body.visible = body != ""
	for c: Node in _items.get_children():
		_items.remove_child(c)
		c.queue_free()
	for i in range(items.size()):
		var l := Label.new()
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		l.add_theme_font_size_override("font_size", 22)
		var on := i == selected
		l.text = ("> %s <" % items[i]) if on else items[i]
		l.add_theme_color_override("font_color", _accent if on else Color("#d8dee9"))
		_items.add_child(l)
	_items.visible = not items.is_empty()
	_hint.text = hint
	_hint.visible = hint != ""
	_center.visible = true


func hide_panel() -> void:
	_center.visible = false


func banner(text: String, alpha: float) -> void:
	_banner.text = text
	_banner.modulate.a = alpha
	_banner.visible = alpha > 0.0 and text != ""


func update_bar(visible_bar: bool, level_text: String, frames: int, best: int, shards: int, shards_total: int, deaths: int) -> void:
	for n: CanvasItem in [_bar, _level, _time, _best, _shards, _deaths]:
		n.visible = visible_bar
	if not visible_bar:
		return
	_level.text = level_text
	_time.text = fmt_time(frames)
	_best.text = ("best " + fmt_time(best)) if best >= 0 else ""
	_shards.text = "shards %d/%d" % [shards, shards_total]
	_deaths.text = "x%d" % deaths


static func fmt_time(frames: int) -> String:
	var cs := int(round(frames * 100.0 / 60.0))
	return "%d:%02d.%02d" % [cs / 6000, (cs / 100) % 60, cs % 100]
