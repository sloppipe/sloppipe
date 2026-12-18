extends Node
## Gametime replay driver (kit: platforms/godot, copied into each game by `kit new`).
##
## Inert unless the game is started with user args after `--`:
##   --gt-replay=<file>   replay or plan to run (required to activate)
##   --gt-out=<dir>       where driver.json and captures go
##   --gt-record=<file>   write the executed timeline as a fixed replay (used by `kit record`)
##   --gt-max-frames=<n>  hard stop (fails the run)
##
## It injects real input events through Input (keys, joypad buttons and axes, mouse motion and
## buttons; so the project's InputMap is exercised),
## observes the game read-only through `gt_state()` on the node in group "gt_observable",
## saves rendered frames from the root viewport, and quits with 0 (pass) or 1 (fail).
## It never moves, patches or skips anything in the game.
##
## Replay format (one command per line, `#` comments). FRAME is a physics frame number relative
## to the current time base (0 = driver start or the frame the last sync/auto finished), or
## `+N` relative to the previous command:
##   FRAME press KEY | release KEY | tap KEY      key names as in OS.find_keycode_from_string,
##                                                or JOY_A/B/X/Y/BACK/START/LB/RB/LS/RS/UP/DOWN/LEFT/RIGHT,
##                                                or MOUSE_LEFT / MOUSE_RIGHT (at the last mouse position)
##   FRAME axis N VALUE                           joypad axis N (0 LX, 1 LY, 2 RX, 3 RY, 4 LT, 5 RT), -1..1
##   FRAME mouse X Y                              move the mouse to viewport pixel X Y
##   FRAME expect KEY OP VALUE                    OP: == != < <= > >=
##   FRAME capture NAME                           PNG of the rendered frame
##   FRAME note TEXT                              printed to the log
##   FRAME end                                    stop and report (implicit after the last line)
##   sync KEY OP VALUE within N                   wait until true (fail after N frames), new time base
##   auto GOAL [ARGS] within N                    plans only: closed-loop policy from
##                                                res://tests/autopilot.gd emits key events until done;
##                                                its answer may also carry "axes" {N: value} and
##                                                "mouse" Vector2 (recorded as axis/mouse lines)
## Commands at frame F run at the start of physics frame F, before game logic, so state reflects
## the frames before F and inputs take effect in F.

const DRIVER_VERSION := "2"
const JOY_NAMES := {"JOY_A": JOY_BUTTON_A, "JOY_B": JOY_BUTTON_B, "JOY_X": JOY_BUTTON_X, "JOY_Y": JOY_BUTTON_Y,
	"JOY_BACK": JOY_BUTTON_BACK, "JOY_START": JOY_BUTTON_START, "JOY_LS": JOY_BUTTON_LEFT_STICK,
	"JOY_RS": JOY_BUTTON_RIGHT_STICK, "JOY_LB": JOY_BUTTON_LEFT_SHOULDER, "JOY_RB": JOY_BUTTON_RIGHT_SHOULDER,
	"JOY_UP": JOY_BUTTON_DPAD_UP, "JOY_DOWN": JOY_BUTTON_DPAD_DOWN, "JOY_LEFT": JOY_BUTTON_DPAD_LEFT,
	"JOY_RIGHT": JOY_BUTTON_DPAD_RIGHT}
const MOUSE_NAMES := {"MOUSE_LEFT": MOUSE_BUTTON_LEFT, "MOUSE_RIGHT": MOUSE_BUTTON_RIGHT}
const AUTOPILOT_PATH := "res://tests/autopilot.gd"

var active := false

var _cmds: Array[Dictionary] = []
var _cursor := 0
var _frame := 0
var _base := 0
var _replay_path := ""
var _out_dir := ""
var _record_path := ""
var _max_frames := 0
var _held: Dictionary = {}
var _axes: Dictionary = {}             # joypad axis -> last injected value (non-zero only)
var _mouse := Vector2.ZERO
var _tap_releases: Dictionary = {}
var _checks: Array[Dictionary] = []
var _errors: Array[String] = []
var _captures: Array[Dictionary] = []
var _pending_captures: Array[String] = []
var _wait_started := -1
var _autopilot: RefCounted = null
var _recorded: PackedStringArray = PackedStringArray()
var _finished := false
var _quit_code := 0
var _headless := false
var _last_state: Dictionary = {}
var _last_good_capture := ""
var _quit_pending := false


func _ready() -> void:
	var replay := ""
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--gt-replay="):
			replay = a.substr(12)
		elif a.begins_with("--gt-out="):
			_out_dir = a.substr(9)
		elif a.begins_with("--gt-record="):
			_record_path = a.substr(12)
		elif a.begins_with("--gt-max-frames="):
			_max_frames = int(a.substr(16))
	if replay == "":
		set_physics_process(false)
		set_process(false)
		return
	active = true
	_replay_path = replay
	process_mode = Node.PROCESS_MODE_ALWAYS
	process_physics_priority = -1000
	_headless = DisplayServer.get_name() == "headless"
	if _out_dir == "":
		_out_dir = OS.get_user_data_dir().path_join("gt-run")
	DirAccess.make_dir_recursive_absolute(_out_dir)
	if not _parse(replay):
		_finish_now()
		return
	if _max_frames <= 0:
		_max_frames = _estimate_max_frames()
	RenderingServer.frame_post_draw.connect(_on_frame_post_draw)
	print("[gt] driver v%s replay=%s commands=%d max_frames=%d headless=%s" % [DRIVER_VERSION, replay, _cmds.size(), _max_frames, _headless])


func _estimate_max_frames() -> int:
	var total := 600
	for c: Dictionary in _cmds:
		total += int(c.get("frame", 0))
		total += int(c.get("within", 0))
	return total


# ---------------------------------------------------------------- parsing

func _parse(path: String) -> bool:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		_errors.append("cannot open replay %s" % path)
		return false
	var line_no := 0
	var last := 0
	while not f.eof_reached():
		var raw := f.get_line()
		line_no += 1
		var line := raw.split("#", true, 1)[0].strip_edges()
		if line == "":
			continue
		var parts := line.split(" ", false)
		var cmd: Dictionary = {"line": line_no, "src": line}
		if parts[0] == "sync" or parts[0] == "auto":
			var w := parts.find("within")
			if w < 0 or w + 1 >= parts.size():
				_errors.append("line %d: '%s' needs 'within N'" % [line_no, parts[0]])
				return false
			cmd["kind"] = parts[0]
			cmd["args"] = parts.slice(1, w)
			cmd["within"] = int(parts[w + 1])
			cmd["frame"] = 0
			if parts[0] == "sync" and (cmd["args"] as PackedStringArray).size() != 3:
				_errors.append("line %d: sync needs KEY OP VALUE" % line_no)
				return false
			_cmds.append(cmd)
			last = 0
			continue
		var fr_text := parts[0]
		var frame := 0
		if fr_text.begins_with("+") and fr_text.substr(1).is_valid_int():
			frame = last + int(fr_text.substr(1))
		elif fr_text.is_valid_int():
			frame = int(fr_text)
		else:
			_errors.append("line %d: expected a frame number, got '%s'" % [line_no, fr_text])
			return false
		if frame < last:
			_errors.append("line %d: frame %d goes backwards (previous %d)" % [line_no, frame, last])
			return false
		last = frame
		if parts.size() < 2:
			_errors.append("line %d: missing command" % line_no)
			return false
		cmd["frame"] = frame
		cmd["kind"] = parts[1]
		cmd["args"] = parts.slice(2)
		match parts[1]:
			"press", "release", "tap":
				if parts.size() != 3 or not _known_input(parts[2]):
					_errors.append("line %d: unknown key in '%s'" % [line_no, line])
					return false
			"axis":
				if parts.size() != 4 or not parts[2].is_valid_int() or int(parts[2]) < 0 or int(parts[2]) > 5 \
						or not parts[3].is_valid_float():
					_errors.append("line %d: axis needs N (0-5) VALUE (-1..1)" % line_no)
					return false
			"mouse":
				if parts.size() != 4 or not parts[2].is_valid_float() or not parts[3].is_valid_float():
					_errors.append("line %d: mouse needs X Y" % line_no)
					return false
			"expect":
				if parts.size() != 5:
					_errors.append("line %d: expect needs KEY OP VALUE" % line_no)
					return false
			"capture":
				if parts.size() != 3 or not parts[2].is_valid_filename():
					_errors.append("line %d: capture needs one file-safe NAME" % line_no)
					return false
			"note", "end":
				pass
			_:
				_errors.append("line %d: unknown command '%s'" % [line_no, parts[1]])
				return false
		_cmds.append(cmd)
	return true


# ---------------------------------------------------------------- main loop

func _physics_process(_delta: float) -> void:
	if _finished:
		return
	_last_state = _observe()
	for key: String in _tap_releases.keys():
		if int(_tap_releases[key]) <= _frame:
			_tap_releases.erase(key)
			_set_key(key, false)
	while _cursor < _cmds.size() and not _finished:
		var c: Dictionary = _cmds[_cursor]
		var kind: String = c["kind"]
		if kind == "sync" or kind == "auto":
			if not _run_wait(c):
				break
			_cursor += 1
			_base = _frame
			continue
		if _base + int(c["frame"]) > _frame:
			break
		_exec(c)
		_cursor += 1
	if not _finished and _cursor >= _cmds.size():
		_finish(true)
	if not _finished and _frame >= _max_frames:
		_fail("max frames %d reached" % _max_frames)
	_frame += 1


func _run_wait(c: Dictionary) -> bool:
	if _wait_started < 0:
		_wait_started = _frame
	var args: PackedStringArray = c["args"]
	var done := false
	if c["kind"] == "sync":
		done = _eval(args[0], args[1], args[2])["ok"]
		if done:
			_record("%d expect %s %s %s" % [_frame, args[0], args[1], args[2]])
			_checks.append({"line": c["line"], "frame": _frame, "expr": "sync " + " ".join(args), "ok": true})
	else:
		if _autopilot == null:
			if not ResourceLoader.exists(AUTOPILOT_PATH):
				_fail("line %d: auto needs %s" % [c["line"], AUTOPILOT_PATH])
				return false
			var script: GDScript = load(AUTOPILOT_PATH)
			_autopilot = script.new()
		var res: Dictionary = _autopilot.call("step", args, _last_state.duplicate(true))
		var want: PackedStringArray = res.get("keys", PackedStringArray())
		done = bool(res.get("done", false))
		if done:
			want = PackedStringArray()
		for key: String in _held.keys():
			if not want.has(key):
				_set_key(key, false)
		for key: String in want:
			if not _held.has(key):
				_set_key(key, true)
		if res.has("axes") or done:
			var axes: Dictionary = {} if done else res["axes"]
			for ax: int in range(6):
				_set_axis(ax, float(axes.get(ax, 0.0)))
		if res.has("mouse") and not done:
			var m: Vector2 = res["mouse"]
			_set_mouse(m.round())
		if done:
			_checks.append({"line": c["line"], "frame": _frame, "expr": "auto " + " ".join(args), "ok": true})
	if done:
		_wait_started = -1
		return true
	if _frame - _wait_started > int(c["within"]):
		_fail("line %d: '%s' not reached within %d frames" % [c["line"], c["src"], c["within"]])
	return false


func _exec(c: Dictionary) -> void:
	var args: PackedStringArray = c["args"]
	match String(c["kind"]):
		"press":
			_set_key(args[0], true)
		"release":
			_set_key(args[0], false)
		"tap":
			_set_key(args[0], true)
			_tap_releases[args[0]] = _frame + 1
		"axis":
			_set_axis(int(args[0]), float(args[1]))
		"mouse":
			_set_mouse(Vector2(float(args[0]), float(args[1])).round())
		"expect":
			var r := _eval(args[0], args[1], args[2])
			_checks.append({"line": c["line"], "frame": _frame, "expr": " ".join(args), "actual": str(r["actual"]), "ok": r["ok"]})
			_record("%d expect %s" % [_frame, " ".join(args)])
			if not r["ok"]:
				_fail("line %d frame %d: expected %s, actual %s" % [c["line"], _frame, " ".join(args), str(r["actual"])])
		"capture":
			_pending_captures.append(args[0])
			_record("%d capture %s" % [_frame, args[0]])
		"note":
			print("[gt] frame %d note: %s" % [_frame, " ".join(args)])
			_record("%d note %s" % [_frame, " ".join(args)])
		"end":
			_record("%d end" % _frame)
			_finish(true)


func _known_input(name: String) -> bool:
	return JOY_NAMES.has(name) or MOUSE_NAMES.has(name) or OS.find_keycode_from_string(name) != KEY_NONE


func _set_key(key: String, pressed: bool) -> void:
	if pressed == _held.has(key):
		return
	var ev: InputEvent
	if JOY_NAMES.has(key):
		var jb := InputEventJoypadButton.new()
		jb.button_index = JOY_NAMES[key]
		jb.pressed = pressed
		jb.pressure = 1.0 if pressed else 0.0
		ev = jb
	elif MOUSE_NAMES.has(key):
		var mb := InputEventMouseButton.new()
		mb.button_index = MOUSE_NAMES[key]
		mb.pressed = pressed
		mb.position = _to_window(_mouse)
		mb.global_position = mb.position
		ev = mb
	else:
		var code := OS.find_keycode_from_string(key)
		var k := InputEventKey.new()
		k.keycode = code
		k.physical_keycode = code
		k.pressed = pressed
		ev = k
	Input.parse_input_event(ev)
	Input.flush_buffered_events()
	if pressed:
		_held[key] = true
		_record("%d press %s" % [_frame, key])
	else:
		_held.erase(key)
		_record("%d release %s" % [_frame, key])


## Joypad axis values are rounded to 0.01 so a recorded replay re-injects exactly what ran.
func _set_axis(axis: int, value: float) -> void:
	var v := snappedf(clampf(value, -1.0, 1.0), 0.01)
	if is_equal_approx(v, float(_axes.get(axis, 0.0))):
		return
	var ev := InputEventJoypadMotion.new()
	ev.axis = axis as JoyAxis
	ev.axis_value = v
	Input.parse_input_event(ev)
	Input.flush_buffered_events()
	if is_zero_approx(v):
		_axes.erase(axis)
	else:
		_axes[axis] = v
	_record("%d axis %d %s" % [_frame, axis, str(v)])


## Viewport pixel -> window pixel. Input events arrive in window pixels and the root viewport maps
## them back through its stretch transform, so a plan's `mouse X Y` lands on viewport pixel X Y
## whatever the window size (the recorder runs in a tiny window).
func _to_window(pos: Vector2) -> Vector2:
	return get_viewport().get_final_transform() * pos


func _set_mouse(pos: Vector2) -> void:
	if pos == _mouse:
		return
	var ev := InputEventMouseMotion.new()
	ev.relative = _to_window(pos) - _to_window(_mouse)
	ev.position = _to_window(pos)
	ev.global_position = ev.position
	_mouse = pos
	Input.parse_input_event(ev)
	Input.flush_buffered_events()
	_record("%d mouse %d %d" % [_frame, int(pos.x), int(pos.y)])


func _record(line: String) -> void:
	_recorded.append(line)


# ---------------------------------------------------------------- observation

func _observe() -> Dictionary:
	var node := get_tree().get_first_node_in_group("gt_observable")
	if node == null or not node.has_method("gt_state"):
		return {}
	var s: Dictionary = node.call("gt_state")
	return s.duplicate(true)


func _eval(key: String, op: String, value_text: String) -> Dictionary:
	if not _last_state.has(key):
		return {"ok": false, "actual": "<no key '%s'; have %s>" % [key, ", ".join(PackedStringArray(_last_state.keys()))]}
	var actual: Variant = _last_state[key]
	var want: Variant = _parse_value(value_text)
	var ok := false
	if (typeof(actual) == TYPE_INT or typeof(actual) == TYPE_FLOAT) and (typeof(want) == TYPE_INT or typeof(want) == TYPE_FLOAT):
		var a := float(actual)
		var b := float(want)
		match op:
			"==": ok = is_equal_approx(a, b)
			"!=": ok = not is_equal_approx(a, b)
			"<": ok = a < b
			"<=": ok = a <= b
			">": ok = a > b
			">=": ok = a >= b
	else:
		var a_s := str(actual)
		var b_s := str(want)
		match op:
			"==": ok = a_s == b_s
			"!=": ok = a_s != b_s
	return {"ok": ok, "actual": actual}


func _parse_value(t: String) -> Variant:
	if t == "true":
		return true
	if t == "false":
		return false
	if t.is_valid_int():
		return int(t)
	if t.is_valid_float():
		return float(t)
	return t.trim_prefix("\"").trim_suffix("\"")


# ---------------------------------------------------------------- captures and results

func _on_frame_post_draw() -> void:
	if _pending_captures.is_empty() and not (_finished and _quit_pending):
		return
	var names := _pending_captures.duplicate()
	_pending_captures.clear()
	for n: String in names:
		_save_capture(n)
	if _finished and _quit_pending:
		_quit_pending = false
		_write_and_quit()



func _save_capture(capture_name: String) -> void:
	var entry: Dictionary = {"name": capture_name, "frame": _frame}
	if _headless:
		entry["skipped"] = "no renderer (headless)"
		_captures.append(entry)
		return
	var tex := get_viewport().get_texture()
	var img: Image = tex.get_image() if tex != null else null
	if img == null or img.is_empty():
		entry["skipped"] = "no renderer (headless)"
		_captures.append(entry)
		return
	var colors := {}
	for gy in range(9):
		for gx in range(16):
			var px := img.get_pixel(int((gx + 0.5) * img.get_width() / 16.0), int((gy + 0.5) * img.get_height() / 9.0))
			colors[px.to_html(false)] = true
	var path := _out_dir.path_join(capture_name + ".png")
	var err := img.save_png(path)
	entry["path"] = capture_name + ".png"
	entry["size"] = [img.get_width(), img.get_height()]
	entry["distinct_samples"] = colors.size()
	entry["blank"] = colors.size() < 3
	if err != OK:
		entry["error"] = "save_png failed: %d" % err
		_errors.append("capture %s: save failed" % capture_name)
	elif not capture_name.begins_with("fail"):
		_last_good_capture = entry["path"]
	_captures.append(entry)


func _fail(msg: String) -> void:
	if _finished:
		return
	push_error("[gt] " + msg)
	_errors.append(msg)
	_pending_captures.append("fail")
	_finish(false)


func _finish(ok: bool) -> void:
	if _finished:
		return
	_finished = true
	_quit_code = 0 if ok and _errors.is_empty() else 1
	for key: String in _held.keys():
		_set_key(key, false)
	for ax: int in _axes.keys():
		_set_axis(ax, 0.0)
	if _headless or _pending_captures.is_empty():
		for n: String in _pending_captures:
			_save_capture(n)
		_pending_captures.clear()
		_write_and_quit()
	else:
		_quit_pending = true


func _finish_now() -> void:
	_finished = true
	_quit_code = 1
	_write_and_quit()


func _write_and_quit() -> void:
	var ok := _quit_code == 0
	var result: Dictionary = {
		"driver": DRIVER_VERSION,
		"ok": ok,
		"replay": _replay_path,
		"frames": _frame,
		"commands": _cmds.size(),
		"executed": _cursor,
		"checks": _checks,
		"captures": _captures,
		"errors": _errors,
		"final_state": _observe(),
		"last_good_capture": _last_good_capture,
		"headless": _headless,
		"renderer": RenderingServer.get_video_adapter_name(),
		"engine": Engine.get_version_info()["string"],
	}
	var f := FileAccess.open(_out_dir.path_join("driver.json"), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(result, "  "))
		f.close()
	if ok and _record_path != "":
		var r := FileAccess.open(_record_path, FileAccess.WRITE)
		if r != null:
			r.store_line("# Recorded by `kit record` from %s. Frame-exact: re-record after code or content changes." % _replay_path.get_file())
			for line: String in _recorded:
				r.store_line(line)
			r.close()
	print("[gt] %s frames=%d checks=%d errors=%d" % ["PASS" if ok else "FAIL", _frame, _checks.size(), _errors.size()])
	get_tree().quit(_quit_code)
