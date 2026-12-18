extends RefCounted
## Closed-loop input policy for `auto` lines in test plans (tests/replays/plans/*.plan).
## It reads only the driver's state snapshot (including `world`, a value copy of the level in
## play) and the game's data files. It rebuilds the level from that copy and runs a best-first
## search over short held inputs (run, jump, hold, dash, wait; MACRO frames each) through the
## real World simulation, discarding every branch that dies, until it finds a way to the goal or
## a good step closer; then it plays that path and searches again. The game is deterministic, so
## the path plays out exactly as searched. `kit record` writes the keys as a fixed replay.
##
## Goals:
##   auto level within N      finish the current stage (touch the lit goal flame)
##   auto reach X Y within N  stand on cell X Y (level columns/rows from 0)
##   auto die within N        walk into the nearest hazard (a death)
##   auto stomp within N      stomp an enemy (or land a hit on the boss)
##   auto clear within N      finish every remaining stage, confirming the clear screens

const TILE := 24
const MACRO := 6                  # frames per search step (one held input)
const MAX_EXPAND := 2500          # search nodes per plan
const BOSS_STANDOFF := 6.0        # tiles to keep from the boss until it is dazed
const SUBGOAL := 10               # cells closer that count as progress worth committing to
const KEYS := {"left": "Left", "right": "Right", "jump": "Space", "dash": "X"}

var tuning: Tuning = Tuning.load_file("res://data/tuning.json")
var defs: EnemyDefs = EnemyDefs.load_file("res://data/enemies.json")
var _levels: Dictionary = {}
var _fields: Dictionary = {}
var _queue: Array[Dictionary] = []
var _prev := {"x": 0, "jump": false, "dash": false}
var _start: Dictionary = {}
var _confirm_wait := 0
var planned := 0                  # searches run
var expanded := 0                 # search nodes expanded in total
var _ctx: Dictionary = {}


func step(args: PackedStringArray, s: Dictionary) -> Dictionary:
	var goal := args[0]
	if _start.is_empty():
		_start = {"level": int(s["level"]), "deaths": int(s["deaths"]), "stomps": int(s["stomps"]),
			"boss_hp": int(s["boss_hp"])}
	var done := false
	match goal:
		"level":
			done = int(s["level"]) != int(_start["level"]) or s["phase"] in ["clear", "complete"]
		"reach":
			done = int(s["cell_x"]) == int(args[1]) and int(s["cell_y"]) == int(args[2]) and bool(s["grounded"]) and s["phase"] == "playing"
		"die":
			done = int(s["deaths"]) > int(_start["deaths"])
		"stomp":
			done = int(s["stomps"]) > int(_start["stomps"])
		"clear":
			done = s["phase"] == "complete"
		_:
			push_error("autopilot: unknown goal " + goal)
			done = true
	if done:
		_start = {}
		_queue.clear()
		_prev = {"x": 0, "jump": false, "dash": false}
		return {"keys": PackedStringArray(), "done": true}
	if s["phase"] == "clear":
		# confirm the stage-clear panel once its input lock has passed
		_confirm_wait += 1
		_queue.clear()
		_prev = {"x": 0, "jump": false, "dash": false}
		return {"keys": PackedStringArray(["Enter"]) if _confirm_wait % 40 == 39 else PackedStringArray(), "done": false}
	_confirm_wait = 0
	if s["phase"] != "playing":
		_queue.clear()
		_prev = {"x": 0, "jump": false, "dash": false}
		return {"keys": PackedStringArray(), "done": false}
	if _queue.is_empty():
		_queue = _plan(goal, args, s)
	var inp: Dictionary = _queue.pop_front()
	_prev = inp
	return {"keys": _keys(inp), "done": false}


func _keys(inp: Dictionary) -> PackedStringArray:
	var k := PackedStringArray()
	if int(inp["x"]) < 0:
		k.append(KEYS["left"])
	elif int(inp["x"]) > 0:
		k.append(KEYS["right"])
	if bool(inp["jump"]):
		k.append(KEYS["jump"])
	if bool(inp["dash"]):
		k.append(KEYS["dash"])
	return k


# ------------------------------------------------------------------ planning

func _level(file: String) -> LevelData:
	if not _levels.has(file):
		_levels[file] = LevelData.load_file("res://levels/" + file, defs)
	return _levels[file]


const ACTIONS := [
	{"x": 1, "jump": false, "dash": false}, {"x": 1, "jump": true, "dash": false},
	{"x": -1, "jump": false, "dash": false}, {"x": -1, "jump": true, "dash": false},
	{"x": 0, "jump": false, "dash": false}, {"x": 0, "jump": true, "dash": false},
	{"x": 1, "jump": true, "dash": true}, {"x": -1, "jump": true, "dash": true},
	{"x": 1, "jump": false, "dash": true}, {"x": -1, "jump": false, "dash": true},
]


func _plan(goal: String, args: PackedStringArray, s: Dictionary) -> Array[Dictionary]:
	planned += 1
	var lvl := _level(str(s["level_file"]))
	var base := World.new(lvl, tuning, defs)
	base.restore(s["world"])
	var target := _target(goal, args, base)
	var boss := goal in ["level", "clear", "stomp"] and lvl.boss_id != "" and not base.boss_beaten
	_ctx = {"goal": goal, "target": target, "boss": boss, "field": _field(lvl, target, str(s["level_file"]) + ":" + str(target)),
		"shards0": base.shards_got(), "stomps0": base.stomps, "deaths0": base.deaths, "gem0": base.has_dash,
		"want_gem": goal in ["level", "clear"] and target != lvl.goal and not boss}
	var nodes: Array[Dictionary] = [{"w": base, "parent": -1, "act": {}, "g": 0, "prev": _prev}]
	var h0 := _h(base)
	var heap: Array = [[h0, 0]]
	var seen: Dictionary = {}
	var best := 0
	var best_h := h0
	var n_exp := 0
	while not heap.is_empty() and n_exp < MAX_EXPAND:
		var idx: int = _pop(heap)[1]
		var node: Dictionary = nodes[idx]
		n_exp += 1
		for act: Dictionary in ACTIONS:
			var w0: World = node["w"]
			if bool(act["dash"]) and not (w0.has_dash and w0.dash_cool == 0 and not w0.dash_spent):
				continue
			var w := w0.copy()
			var r := _run(w, act, node["prev"])
			if r == "dead":
				continue
			var child := {"w": w, "parent": idx, "act": act, "g": int(node["g"]) + MACRO,
				"prev": {"x": act["x"], "jump": act["jump"], "dash": false}}
			nodes.append(child)
			var ci := nodes.size() - 1
			if r == "done":
				expanded += n_exp
				return _path(nodes, ci)
			var key := _key(w, child)
			if seen.has(key):
				continue
			seen[key] = true
			var h := _h(w)
			if h < best_h - 0.01 and w.grounded:
				best_h = h
				best = ci
				if h <= h0 - SUBGOAL:
					expanded += n_exp
					return _path(nodes, ci)
			_push(heap, [h * 10.0 + float(child["g"]) * 0.12, ci])
	expanded += n_exp
	if best == 0:
		return _repeat({"x": 0, "jump": false, "dash": false}, MACRO)
	var path := _path(nodes, best)
	return path.slice(0, MACRO * 3) if boss else path


## Simulate one held input for MACRO frames: "dead", "done" (goal reached) or "".
func _run(w: World, act: Dictionary, prev_in: Dictionary) -> String:
	var prev := prev_in
	var goal: String = _ctx["goal"]
	for i in range(MACRO):
		var cur := {"x": act["x"], "jump": act["jump"], "dash": bool(act["dash"]) and i == 0}
		w.step({"x": float(cur["x"]), "jump": bool(cur["jump"]),
			"jump_pressed": bool(cur["jump"]) and not bool(prev["jump"]),
			"dash_pressed": bool(cur["dash"]) and not bool(prev["dash"])})
		prev = cur
		if w.deaths > int(_ctx["deaths0"]):
			return "done" if goal == "die" else "dead"
		if w.state == "clear":
			return "done"
		if (goal == "stomp" or bool(_ctx["boss"])) and w.stomps > int(_ctx["stomps0"]):
			return "done"
		if bool(_ctx["want_gem"]) and w.has_dash and not bool(_ctx["gem0"]):
			return "done"
		if goal == "reach" and w.grounded and w.cell_of(w.center()) == Vector2i(_ctx["target"]):
			return "done"
	return ""


## Distance-to-go in cells (lower is better); shards on the way count as a little progress.
func _h(w: World) -> float:
	if bool(_ctx["boss"]):
		for e: Dictionary in w.enemies:
			if str(e["kind"]) == "boss" and bool(e["alive"]):
				var head := Vector2(e["pos"]) + Vector2(float(e["w"]) * 0.5, -6.0)
				if str(e["mode"]) == "daze":
					return head.distance_to(w.center()) / TILE
				# otherwise keep a safe distance and wait for the slam
				return 6.0 + absf(absf(head.x - w.center().x) / TILE - BOSS_STANDOFF)
	var d2 := float(Dictionary(_ctx["field"]).get(w.cell_of(w.center()), 400))
	if _ctx["goal"] in ["level", "clear"]:
		d2 -= (w.shards_got() - int(_ctx["shards0"])) * 1.5
	return d2


func _key(w: World, n: Dictionary) -> String:
	return "%d,%d,%d,%d,%d,%d,%d,%d" % [floori(w.pos.x / 6.0), floori(w.pos.y / 6.0), roundi(w.vel.x), roundi(w.vel.y / 2.0),
		int(w.grounded), int(bool(n["prev"]["jump"])), int(w.dash_spent) + 2 * int(w.has_dash), int(n["g"]) / 36]


func _path(nodes: Array[Dictionary], i: int) -> Array[Dictionary]:
	var acts: Array[Dictionary] = []
	while int(nodes[i]["parent"]) >= 0:
		acts.push_front(nodes[i]["act"])
		i = int(nodes[i]["parent"])
	var out: Array[Dictionary] = []
	for a: Dictionary in acts:
		out.append_array(_repeat(a, MACRO))
	return out


func _repeat(inp: Dictionary, n: int) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for i in range(n):
		out.append({"x": inp["x"], "jump": inp["jump"], "dash": bool(inp["dash"]) and i == 0})
	return out


func _push(heap: Array, item: Array) -> void:
	heap.append(item)
	var i := heap.size() - 1
	while i > 0:
		var p := (i - 1) / 2
		if float(heap[p][0]) <= float(item[0]):
			break
		heap[i] = heap[p]
		i = p
	heap[i] = item


func _pop(heap: Array) -> Array:
	var top: Array = heap[0]
	var last: Array = heap.pop_back()
	if heap.is_empty():
		return top
	var i := 0
	var n := heap.size()
	while true:
		var l := i * 2 + 1
		if l >= n:
			break
		var c := l
		if l + 1 < n and float(heap[l + 1][0]) < float(heap[l][0]):
			c = l + 1
		if float(heap[c][0]) >= float(last[0]):
			break
		heap[i] = heap[c]
		i = c
	heap[i] = last
	return top


func _target(goal: String, args: PackedStringArray, w: World) -> Vector2i:
	match goal:
		"reach":
			return Vector2i(int(args[1]), int(args[2]))
		"die":
			return _nearest_hazard(w)
		"stomp":
			var best := w.level.goal
			var bd := INF
			for e: Dictionary in w.enemies:
				if bool(e["alive"]):
					var ep: Vector2 = Vector2(e["pos"]) + Vector2(float(e["w"]) * 0.5, -TILE * 0.5)
					var d := ep.distance_to(w.center())
					if d < bd:
						bd = d
						best = w.cell_of(ep)
			return best
	# the dash gem first: later gaps need it
	for g: Vector2i in w.level.gems:
		if not w.gem_taken.has(World.key(g)):
			return g
	return w.level.goal


func _nearest_hazard(w: World) -> Vector2i:
	var best := w.level.goal
	var bd := INF
	for y in range(w.level.height):
		for x in range(w.level.width):
			if w.level.tile(Vector2i(x, y)) == "^":
				var d := Vector2(x * TILE, y * TILE).distance_to(w.center())
				if d < bd:
					bd = d
					best = Vector2i(x, y)
	for x in range(w.level.width):
		if not w.level.is_rock(Vector2i(x, w.level.height - 1)):
			var d := Vector2(x * TILE, w.level.height * TILE).distance_to(w.center())
			if d < bd:
				bd = d
				best = Vector2i(x, w.level.height - 1)
	return best


## Steps (4-neighbour, through anything that is not rock) from every cell to the target.
func _field(lvl: LevelData, target: Vector2i, cache_key: String) -> Dictionary:
	if _fields.has(cache_key):
		return _fields[cache_key]
	var dist: Dictionary = {target: 0}
	var open: Array[Vector2i] = [target]
	var i := 0
	while i < open.size():
		var c: Vector2i = open[i]
		i += 1
		for d: Vector2i in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
			var n := c + d
			if n.x < 0 or n.x >= lvl.width or n.y < 0 or n.y >= lvl.height or dist.has(n):
				continue
			if lvl.tile(n) == "#":
				continue
			dist[n] = int(dist[c]) + 1
			open.append(n)
	_fields[cache_key] = dist
	return dist
