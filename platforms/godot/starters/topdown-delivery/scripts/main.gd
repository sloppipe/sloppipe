extends Node2D
## Doorstep Dash: grab a parcel at the depot, run it to the numbered door before the clock runs
## out, dodge the cars. Five deliveries wins. All logic runs in _physics_process and counts
## physics frames, so a replay of the same inputs always plays out the same way.

const TILE := 32
const HUD_H := 28
const LEVEL_PATH := "res://levels/level1.txt"
const PLAYER_SPEED := 168.0            # px per second
const PLAYER_HALF := Vector2(10, 10)
const KNOCK_DIST := 14.0
const STUN_FRAMES := 30
const INVULN_FRAMES := 80
const CAR_SPEED := 2.4                 # px per frame
const CAR_HALF := Vector2(23, 12)
const RESULT_LOCK_FRAMES := 40         # ignore confirm right after win/fail
const SEED := 7

const COL_STREET := Color("#3b4252")
const COL_LANE := Color("#e5c07b")
const COL_WALL := Color("#2a2f3a")
const COL_DEPOT := Color("#d08770")
const ROOF_COLORS: Array[Color] = [Color("#bf616a"), Color("#5e81ac"), Color("#a3be8c"), Color("#b48ead"), Color("#88c0d0")]

var level: LevelMap
var rules: DeliveryRules
var player: CharacterBody2D
var cars: Array[Dictionary] = []
var stun := 0
var invuln := 0
var facing := Vector2.RIGHT
var bounce := 0.0
var shake := 0.0
var result_lock := 0
var touching: Dictionary = {}         # door ids touched last frame (one knock per touch)
var door_flash: Dictionary = {}        # door id -> frames left
var popups: Array[Dictionary] = []
var frame := 0
var last_tick_second := -1
var sfx: Sfx
var block_of: Dictionary = {}          # house cell -> block index (for one roof colour per block)

@onready var hud: Hud = $Hud
@onready var cam: Camera2D = $Camera
@onready var burst: CPUParticles2D = $Burst


func _ready() -> void:
	add_to_group("gt_observable")
	level = LevelMap.load_file(LEVEL_PATH)
	var errs := level.validate()
	if not errs.is_empty():
		push_error("level invalid: " + "; ".join(errs))
	rules = DeliveryRules.new(level.door_ids(), SEED)
	sfx = Sfx.new()
	add_child(sfx)
	_build_walls()
	_find_blocks()
	_build_player()
	_reset_cars()
	hud.show_title()


# ------------------------------------------------------------------ world building

func cell_rect(c: Vector2i) -> Rect2:
	return Rect2(Vector2(c.x * TILE, HUD_H + c.y * TILE), Vector2(TILE, TILE))


func cell_center(c: Vector2i) -> Vector2:
	return cell_rect(c).get_center()


func cell_of(p: Vector2) -> Vector2i:
	return Vector2i(floori(p.x / TILE), floori((p.y - HUD_H) / TILE))


func _build_walls() -> void:
	var body := StaticBody2D.new()
	body.name = "Walls"
	add_child(body)
	for y in range(level.height):
		var x := 0
		while x < level.width:
			if not level.is_solid(Vector2i(x, y)):
				x += 1
				continue
			var x0 := x
			while x < level.width and level.is_solid(Vector2i(x, y)):
				x += 1
			var shape := RectangleShape2D.new()
			shape.size = Vector2((x - x0) * TILE, TILE)
			var cs := CollisionShape2D.new()
			cs.shape = shape
			cs.position = Vector2((x0 + x) * TILE / 2.0, HUD_H + y * TILE + TILE / 2.0)
			body.add_child(cs)


func _find_blocks() -> void:
	var n := 0
	for y in range(level.height):
		for x in range(level.width):
			var start := Vector2i(x, y)
			if block_of.has(start) or not _is_house(start):
				continue
			var stack: Array[Vector2i] = [start]
			block_of[start] = n
			while not stack.is_empty():
				var c: Vector2i = stack.pop_back()
				for d: Vector2i in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
					if _is_house(c + d) and not block_of.has(c + d):
						block_of[c + d] = n
						stack.append(c + d)
			n += 1


func _is_house(c: Vector2i) -> bool:
	var t := level.tile(c)
	return t == "H" or (t >= "1" and t <= "9")


func _build_player() -> void:
	player = CharacterBody2D.new()
	player.name = "Player"
	player.motion_mode = CharacterBody2D.MOTION_MODE_FLOATING
	var cs := CollisionShape2D.new()
	var shape := RectangleShape2D.new()
	shape.size = PLAYER_HALF * 2.0
	cs.shape = shape
	player.add_child(cs)
	add_child(player)
	player.position = cell_center(level.player_start)


func _reset_cars() -> void:
	cars.clear()
	for c: Vector2i in level.cars:
		var x0 := c.x
		while not level.is_solid(Vector2i(x0 - 1, c.y)):
			x0 -= 1
		var x1 := c.x
		while not level.is_solid(Vector2i(x1 + 1, c.y)):
			x1 += 1
		cars.append({
			"pos": cell_center(c),
			"dir": 1.0 if c.x < level.width / 2 else -1.0,
			"min_x": x0 * TILE + CAR_HALF.x,
			"max_x": (x1 + 1) * TILE - CAR_HALF.x,
			"color": ROOF_COLORS[(c.y * 3 + c.x) % ROOF_COLORS.size()],
		})


# ------------------------------------------------------------------ game loop

func _physics_process(_delta: float) -> void:
	frame += 1
	match rules.phase:
		"title":
			if Input.is_action_just_pressed("confirm"):
				_start()
		"playing":
			if Input.is_action_just_pressed("retry"):
				_start()
			else:
				_play_frame()
		"won", "failed":
			result_lock = maxi(0, result_lock - 1)
			if result_lock == 0 and (Input.is_action_just_pressed("retry") or Input.is_action_just_pressed("confirm")):
				_start()
	_update_juice()
	hud.update_bar(rules, frame)
	queue_redraw()


func _start() -> void:
	rules.start()
	player.position = cell_center(level.player_start)
	player.velocity = Vector2.ZERO
	stun = 0
	invuln = 0
	popups.clear()
	door_flash.clear()
	last_tick_second = -1
	_reset_cars()
	hud.hide_panel()
	sfx.play("start")


func _play_frame() -> void:
	rules.tick()
	_move_cars()
	var dir := Input.get_vector("move_left", "move_right", "move_up", "move_down")
	if stun > 0:
		stun -= 1
		dir = Vector2.ZERO
	invuln = maxi(0, invuln - 1)
	if dir != Vector2.ZERO:
		facing = dir
	player.velocity = dir * PLAYER_SPEED
	player.move_and_slide()
	var prect := Rect2(player.position - PLAYER_HALF, PLAYER_HALF * 2.0)
	# depot pickup
	if rules.carrying < 0 and level.depot.has(cell_of(player.position)):
		if rules.pick_up():
			sfx.play("pickup")
			bounce = 1.0
			_popup("Parcel for door %d" % rules.carrying, player.position + Vector2(0, -26), Color("#ebcb8b"))
	# doors: touching a door tile
	var touch := prect.grow(4.0)
	var now_touching: Dictionary = {}
	for id: int in level.door_ids():
		if not touch.intersects(cell_rect(level.doors[id])):
			continue
		now_touching[id] = true
		if touching.has(id) and rules.carrying != id:
			continue
		var pts := rules.deliver(id)
		if pts > 0:
			sfx.play("deliver")
			door_flash[id] = 40
			burst.position = cell_center(level.doors[id])
			burst.restart()
			_popup("+%d" % pts, cell_center(level.doors[id]) + Vector2(0, -20), Color("#a3be8c"))
			if rules.phase == "won":
				_end_round()
		elif pts < 0:
			sfx.play("wrong")
			door_flash[-id] = 45
			_popup("Not door %d!" % id, cell_center(level.doors[id]) + Vector2(0, -20), Color("#ff8080"))
	touching = now_touching
	# cars
	if invuln == 0:
		for car: Dictionary in cars:
			var crect := Rect2(Vector2(car["pos"]) - CAR_HALF, CAR_HALF * 2.0)
			if crect.intersects(prect):
				_hit(car)
				break
	# last-seconds ticks
	var secs := rules.time_left / DeliveryRules.FPS
	if rules.phase == "playing" and secs < 5 and secs != last_tick_second:
		last_tick_second = secs
		sfx.play("tick")
	if rules.phase == "failed":
		_end_round()


func _hit(car: Dictionary) -> void:
	var dropped := rules.hit()
	stun = STUN_FRAMES
	invuln = INVULN_FRAMES
	shake = 9.0
	sfx.play("hit")
	var away := Vector2(0, signf(player.position.y - Vector2(car["pos"]).y))
	if away == Vector2.ZERO:
		away = Vector2.UP
	player.move_and_collide(away * KNOCK_DIST)
	_popup("Oof! Parcel back to depot" if dropped else "Oof!", player.position + Vector2(0, -26), Color("#ff8080"))


func _end_round() -> void:
	result_lock = RESULT_LOCK_FRAMES
	if rules.phase == "won":
		sfx.play("win")
		hud.show_win(rules)
	else:
		sfx.play("fail")
		shake = 6.0
		hud.show_fail(rules)


func _move_cars() -> void:
	for car: Dictionary in cars:
		var p: Vector2 = car["pos"]
		p.x += CAR_SPEED * float(car["dir"])
		if p.x > float(car["max_x"]):
			p.x = car["max_x"]
			car["dir"] = -1.0
		elif p.x < float(car["min_x"]):
			p.x = car["min_x"]
			car["dir"] = 1.0
		car["pos"] = p


func _popup(text: String, at: Vector2, color: Color) -> void:
	popups.append({"text": text, "pos": at, "t": 0, "color": color})


func _update_juice() -> void:
	bounce = maxf(0.0, bounce - 0.08)
	shake = maxf(0.0, shake * 0.85 - 0.05)
	cam.offset = Vector2(sin(frame * 1.7), cos(frame * 2.3)) * shake
	for k: int in door_flash.keys():
		door_flash[k] = int(door_flash[k]) - 1
		if int(door_flash[k]) <= 0:
			door_flash.erase(k)
	for p: Dictionary in popups:
		p["t"] = int(p["t"]) + 1
	popups = popups.filter(func(p: Dictionary) -> bool: return int(p["t"]) < 60)


# ------------------------------------------------------------------ read-only test hook

## Snapshot for the test driver. Values only; nothing in here may change game state.
func gt_state() -> Dictionary:
	var c := cell_of(player.position)
	return {
		"phase": rules.phase,
		"delivered": rules.delivered,
		"carrying": rules.carrying,
		"target_door": rules.next_door() if rules.phase == "playing" else -1,
		"score": rules.score,
		"time_left": rules.time_left,
		"hits": rules.hits,
		"wrong_doors": rules.wrong_doors,
		"attempts": rules.attempts,
		"stunned": stun > 0,
		"player_x": snappedf(player.position.x, 0.01),
		"player_y": snappedf(player.position.y, 0.01),
		"cell_x": c.x,
		"cell_y": c.y,
		"cars": cars.map(func(car: Dictionary) -> Array: return [snappedf(Vector2(car["pos"]).x, 0.01), snappedf(Vector2(car["pos"]).y, 0.01)]),
	}


# ------------------------------------------------------------------ drawing

func _draw() -> void:
	draw_rect(Rect2(0, 0, 960, 540), COL_WALL)
	var target := rules.carrying if rules.carrying >= 0 else -1
	for y in range(level.height):
		for x in range(level.width):
			var cell := Vector2i(x, y)
			var r := cell_rect(cell)
			var t := level.tile(cell)
			match t:
				"#":
					draw_rect(r, COL_WALL)
					draw_rect(r.grow(-6), Color("#353b48"))
				"H":
					_draw_house(cell, r)
				"x":
					draw_rect(r, COL_STREET)
					draw_rect(r.grow(-4), Color("#a0784c"))
					draw_line(r.position + Vector2(4, 4), r.end - Vector2(4, 4), Color("#6e5030"), 2.0)
					draw_line(Vector2(r.end.x - 4, r.position.y + 4), Vector2(r.position.x + 4, r.end.y - 4), Color("#6e5030"), 2.0)
				"T":
					draw_rect(r, Color("#4c7a4c"))
					draw_circle(r.get_center(), 13.0, Color("#2e6b3a"))
					draw_circle(r.get_center() + Vector2(-3, -3), 7.0, Color("#3f8a4c"))
				"D":
					draw_rect(r, COL_DEPOT.darkened(0.35))
					draw_rect(r.grow(-2), COL_DEPOT.darkened(0.15), false, 2.0)
				_:
					if t >= "1" and t <= "9":
						_draw_house(cell, r)
						_draw_door(int(t), r, int(t) == target)
					else:
						draw_rect(r, COL_STREET)
	# target door highlight, drawn after all tiles so neighbours don't cover it
	if rules.phase == "playing" and rules.carrying >= 0 and level.doors.has(rules.carrying):
		var pulse := 0.5 + 0.5 * sin(frame * 0.2)
		var tr := cell_rect(level.doors[rules.carrying])
		draw_rect(tr.grow(2.0 + 3.0 * pulse), Color(0.92, 0.8, 0.55, 0.9), false, 3.0)
	# lane dashes on car rows
	for c: Vector2i in level.cars:
		for x in range(1, level.width - 1):
			if not level.is_solid(Vector2i(x, c.y)) and x % 2 == 0:
				var p := cell_center(Vector2i(x, c.y))
				draw_line(p - Vector2(8, 0), p + Vector2(8, 0), COL_LANE, 2.0)
	if not level.depot.is_empty():
		var d0 := cell_rect(level.depot[0])
		draw_string(ThemeDB.fallback_font, d0.position + Vector2(6, 20), "DEPOT", HORIZONTAL_ALIGNMENT_LEFT, -1, 16, Color("#2e3440"))
		if rules.phase == "playing" and rules.carrying < 0:
			var pulse := 0.5 + 0.5 * sin(frame * 0.15)
			for d: Vector2i in level.depot:
				draw_rect(cell_rect(d).grow(-1), Color(1, 0.9, 0.6, 0.15 + 0.2 * pulse), false, 2.0)
	for car: Dictionary in cars:
		_draw_car(car)
	_draw_player()
	for p: Dictionary in popups:
		var a := 1.0 - float(p["t"]) / 60.0
		var col: Color = p["color"]
		col.a = a
		var at: Vector2 = Vector2(p["pos"]) + Vector2(0, -0.5 * float(p["t"]))
		draw_string_outline(ThemeDB.fallback_font, at - Vector2(130, 0), str(p["text"]), HORIZONTAL_ALIGNMENT_CENTER, 260, 15, 4, Color(0, 0, 0, a))
		draw_string(ThemeDB.fallback_font, at - Vector2(130, 0), str(p["text"]), HORIZONTAL_ALIGNMENT_CENTER, 260, 15, col)


func _draw_house(cell: Vector2i, r: Rect2) -> void:
	var col := ROOF_COLORS[int(block_of.get(cell, 0)) % ROOF_COLORS.size()]
	draw_rect(r, col)
	if (cell.y + int(block_of.get(cell, 0))) % 2 == 0:
		draw_line(r.position + Vector2(0, 16), Vector2(r.end.x, r.position.y + 16), col.darkened(0.1), 2.0)
	var edge := col.darkened(0.45)
	if not _is_house(cell + Vector2i.UP):
		draw_line(r.position, Vector2(r.end.x, r.position.y), edge, 3.0)
	if not _is_house(cell + Vector2i.DOWN):
		draw_rect(Rect2(r.position + Vector2(0, r.size.y - 6), Vector2(r.size.x, 6)), col.darkened(0.3))
	if not _is_house(cell + Vector2i.LEFT):
		draw_line(r.position, Vector2(r.position.x, r.end.y), edge, 3.0)
	if not _is_house(cell + Vector2i.RIGHT):
		draw_line(Vector2(r.end.x, r.position.y), r.end, edge, 3.0)


func _draw_door(id: int, r: Rect2, is_target: bool) -> void:
	var flash := int(door_flash.get(id, 0))
	var wrong := int(door_flash.get(-id, 0))
	var base := Color("#ebcb8b") if is_target else Color("#eceff4")
	if flash > 0:
		base = Color("#a3be8c")
	elif wrong > 0 and (wrong / 6) % 2 == 0:
		base = Color("#bf616a")
	draw_rect(r.grow(-3), Color("#2e3440"))
	draw_rect(r.grow(-5), base)
	draw_string(ThemeDB.fallback_font, r.position + Vector2(0, 22), str(id), HORIZONTAL_ALIGNMENT_CENTER, TILE, 18, Color("#2e3440"))
	if flash > 0:
		draw_circle(r.get_center(), 18.0 + (40 - flash) * 0.8, Color(0.64, 0.75, 0.55, flash / 40.0), false, 3.0)


func _draw_car(car: Dictionary) -> void:
	var p: Vector2 = car["pos"]
	var col: Color = car["color"]
	var dir := float(car["dir"])
	var body := Rect2(p - CAR_HALF, CAR_HALF * 2.0)
	draw_rect(Rect2(body.position + Vector2(2, 3), body.size), Color(0, 0, 0, 0.3))
	draw_rect(body, col.darkened(0.2))
	draw_rect(body.grow(-3), col)
	var wind := Rect2(p + Vector2(4.0 * dir - 5, -8), Vector2(10, 16))
	draw_rect(wind, Color("#d8dee9"))
	draw_circle(p + Vector2(CAR_HALF.x * dir - 2 * dir, -7), 2.5, Color("#fff3b0"))
	draw_circle(p + Vector2(CAR_HALF.x * dir - 2 * dir, 7), 2.5, Color("#fff3b0"))


func _draw_player() -> void:
	var p := player.position
	var hop := -absf(sin(frame * 0.35)) * 2.5 if player.velocity.length() > 1.0 else 0.0
	var squash := 1.0 + bounce * 0.25
	if invuln > 0 and (invuln / 4) % 2 == 0:
		draw_circle(p + Vector2(0, hop), 11.0, Color(1, 1, 1, 0.75), false, 2.0)
		return
	draw_circle(p + Vector2(0, 9), 9.0, Color(0, 0, 0, 0.3))
	var body_c := p + Vector2(0, hop)
	draw_circle(body_c, 11.0 * squash, Color("#2e3440"))
	draw_circle(body_c, 9.5 * squash, Color("#ff8c42"))
	draw_circle(body_c + facing.normalized() * 4.0 + Vector2(0, -3), 5.5, Color("#ffd6a5"))
	draw_rect(Rect2(body_c + Vector2(-7, -12), Vector2(14, 5)), Color("#3b5bdb"))
	if rules.carrying >= 0:
		var box := Rect2(body_c + Vector2(-9, -30 - bounce * 6.0), Vector2(18, 15))
		draw_rect(box, Color("#c08a4b"))
		draw_rect(box, Color("#6e4a24"), false, 2.0)
		draw_string(ThemeDB.fallback_font, box.position + Vector2(0, 13), str(rules.carrying), HORIZONTAL_ALIGNMENT_CENTER, 18, 13, Color("#2e3440"))
	if stun > 0:
		for i in range(3):
			var a := frame * 0.3 + i * TAU / 3.0
			draw_circle(body_c + Vector2(cos(a) * 12.0, -16 + sin(a) * 4.0), 2.5, Color("#ebcb8b"))
