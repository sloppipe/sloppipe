extends GtTestCase
## Movement feel, frame-exact: jump arc, variable height, hold never re-jumps, coyote and buffer
## windows at their boundaries, walls and ceilings, and determinism.

var tuning: Tuning = Tuning.load_file("res://data/tuning.json")
var defs: EnemyDefs = EnemyDefs.load_file("res://data/enemies.json")


## A 22-row test room: a plateau (top row 10, columns 0-9) with a low floor (row 15) beyond,
## a ceiling block over columns 20-22 at row 12, and a wall at column 30.
func _room() -> World:
	var rows: Array[String] = []
	for y in range(22):
		var r := ""
		for x in range(40):
			var ch := "."
			if y == 0 or x == 0 or x == 39:
				ch = "#"
			elif x <= 9 and y >= 10:
				ch = "#"
			elif y >= 15:
				ch = "#"
			elif x >= 20 and x <= 22 and y == 12:
				ch = "#"
			elif x == 30:
				ch = "#"
			if x == 3 and y == 9:
				ch = "P"
			if x == 35 and y == 14:
				ch = "G"
			r += ch
		rows.append(r)
	var lvl := LevelData.new()
	lvl.parse("\n".join(rows), defs)
	return World.new(lvl, tuning, defs)


func _in(x: float, jump: bool = false, pressed: bool = false, dash: bool = false) -> Dictionary:
	return {"x": x, "jump": jump, "jump_pressed": pressed, "dash_pressed": dash}


func test_data_loads_clean() -> void:
	check_eq(tuning.errors, PackedStringArray(), "tuning errors")
	check_eq(defs.errors, PackedStringArray(), "enemy errors")


func test_full_jump_height_and_air_time() -> void:
	var w := _room()
	var y0 := w.pos.y
	w.step(_in(0, true, true))
	var top := w.pos.y
	var frames := 1
	while not w.grounded and frames < 200:
		w.step(_in(0, true))
		top = minf(top, w.pos.y)
		frames += 1
	check_near(y0 - top, tuning.full_jump_height(), 6.0, "full-hold apex (px)")
	check(frames >= 28 and frames <= 45, "full jump lands in 28-45 frames, took %d" % frames)
	check_near(w.pos.y, y0, 0.01, "lands on the same floor")


func test_tap_jumps_lower_than_hold() -> void:
	var w := _room()
	var y0 := w.pos.y
	w.step(_in(0, true, true))
	var top := w.pos.y
	for i in range(60):
		w.step(_in(0))
		top = minf(top, w.pos.y)
	check(y0 - top < tuning.full_jump_height() * 0.35, "a tap rises %.1f px, under a third of a full jump" % (y0 - top))
	check(y0 - top > 4.0, "a tap still leaves the ground")


func test_holding_never_rejumps() -> void:
	var w := _room()
	w.step(_in(0, true, true))
	for i in range(150):
		w.step(_in(0, true))
	check_eq(w.jumps, 1, "one jump while holding")
	check(w.grounded, "back on the ground")


## Walk off the plateau; press on air frame `k`. Returns whether it jumped.
func _coyote(k: int) -> bool:
	var w := _room()
	var guard := 0
	while w.air_frames < k and guard < 300:
		w.step(_in(1))
		guard += 1
	w.step(_in(1, true, true))
	return w.jumps == 1


func test_coyote_window_boundary() -> void:
	check(_coyote(1), "jump on the first air frame")
	check(_coyote(tuning.coyote_frames), "jump on air frame %d (last coyote frame)" % tuning.coyote_frames)
	check(not _coyote(tuning.coyote_frames + 1), "no jump on air frame %d" % (tuning.coyote_frames + 1))


## Jump straight up, then press again when the landing is `k` frames away.
func _buffer(k: int) -> bool:
	var w := _room()
	w.step(_in(0, true, true))
	var guard := 0
	while not (w.vel.y > 0.0 and w.land_in() == k) and guard < 200:
		w.step(_in(0, true))
		guard += 1
	w.step(_in(0, true, true))
	for i in range(k + 3):
		w.step(_in(0, true))
	return w.buffered_jumps == 1


func test_buffer_window_boundary() -> void:
	check(_buffer(1), "press 1 frame before landing jumps")
	check(_buffer(tuning.jump_buffer_frames), "press %d frames before landing jumps" % tuning.jump_buffer_frames)
	check(not _buffer(tuning.jump_buffer_frames + 1), "press %d frames before landing is ignored" % (tuning.jump_buffer_frames + 1))


func test_wall_stops_and_ceiling_bonks() -> void:
	var w := _room()
	for i in range(300):
		w.step(_in(1))
	check_near(w.pos.x + tuning.body_w, 30 * World.TILE, 0.01, "flush against the wall")
	check_eq(w.vel.x, 0.0, "stopped")
	# under the ceiling block: a full jump is cut short
	var u := _room()
	u.restore(w.snapshot())
	u.pos = Vector2(21 * World.TILE + 4, 15 * World.TILE - tuning.body_h)
	u.vel = Vector2.ZERO
	u.grounded = true
	u.step(_in(0, true, true))
	var top := u.pos.y
	for i in range(40):
		u.step(_in(0, true))
		top = minf(top, u.pos.y)
	check_near(top, 13 * World.TILE, 0.01, "head stops at the ceiling")


func test_same_inputs_same_run() -> void:
	var a := _room()
	var b := _room()
	for i in range(240):
		var inp := _in(1.0 if i % 70 < 50 else -0.5, i % 37 < 20, i % 37 == 0)
		a.step(inp)
		b.step(inp)
	check_eq(a.snapshot(), b.snapshot(), "identical state after 240 frames")
	var c := a.copy()
	a.step(_in(1, true, true))
	c.step(_in(1, true, true))
	check_eq(a.snapshot(), c.snapshot(), "a copy continues identically")
