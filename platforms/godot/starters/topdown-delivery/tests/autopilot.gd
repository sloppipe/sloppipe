extends RefCounted
## Closed-loop input policy for `auto` lines in test plans (tests/replays/plans/*.plan).
## Reads only the driver's state snapshot and the level file, and answers which keys to hold.
## `kit record` runs a plan once and writes the keys it pressed as a fixed, frame-exact replay.
##
## Goals:
##   auto pickup within N        walk to the depot until a parcel is in hand
##   auto deliver within N       walk to the target door and knock until delivered
##   auto win within N           pickup/deliver until the round is won
##   auto cell X Y within N      walk to a cell centre
##   auto wrong within N         knock on the nearest door that is NOT the parcel's door

const TILE := 32
const HUD_H := 28

var level: LevelMap = LevelMap.load_file("res://levels/level1.txt")
var _start_delivered := -1
var _start_wrong := -1


func step(args: PackedStringArray, s: Dictionary) -> Dictionary:
	var goal := args[0]
	var cell := Vector2i(int(s["cell_x"]), int(s["cell_y"]))
	var pos := Vector2(float(s["player_x"]), float(s["player_y"]))
	if _start_delivered < 0:
		_start_delivered = int(s["delivered"])
		_start_wrong = int(s["wrong_doors"])
	var done := false
	var keys := PackedStringArray()
	match goal:
		"pickup":
			done = int(s["carrying"]) >= 0
			if not done:
				keys = _walk(cell, pos, level.depot)
		"deliver":
			done = int(s["delivered"]) > _start_delivered or s["phase"] != "playing"
			if not done:
				keys = _knock(cell, pos, int(s["carrying"]))
		"wrong":
			done = int(s["wrong_doors"]) > _start_wrong
			if not done:
				if int(s["carrying"]) < 0:
					keys = _walk(cell, pos, level.depot)
				else:
					keys = _knock(cell, pos, _nearest_other_door(cell, int(s["carrying"])))
		"win":
			done = s["phase"] != "playing"
			if not done:
				if int(s["carrying"]) < 0:
					keys = _walk(cell, pos, level.depot)
				else:
					keys = _knock(cell, pos, int(s["carrying"]))
		"cell":
			var target := Vector2i(int(args[1]), int(args[2]))
			done = cell == target and pos.distance_to(_center(target)) < 3.0
			if not done:
				keys = _walk(cell, pos, [target])
		_:
			push_error("autopilot: unknown goal " + goal)
			done = true
	if done:
		_start_delivered = -1
		_start_wrong = -1
	if bool(s.get("stunned", false)):
		keys = PackedStringArray()
	elif not done:
		keys = _unsafe_keys(cell, pos, keys, s["cars"])
	return {"keys": keys, "done": done}


## Traffic rules: never wait inside a lane; wait at the curb when a car is close; if a car closes
## in while in the lane, step out of it.
func _unsafe_keys(cell: Vector2i, pos: Vector2, keys: PackedStringArray, cars: Array) -> PackedStringArray:
	if _lane(cell):
		if _danger(pos, cars, 95.0):
			for d: Vector2i in [Vector2i.UP, Vector2i.DOWN]:
				if not level.is_solid(cell + d) and not _lane(cell + d):
					return PackedStringArray(["Up" if d == Vector2i.UP else "Down"])
		return keys
	if keys.is_empty():
		return keys
	var step := Vector2.ZERO
	for k: String in keys:
		step += {"Left": Vector2.LEFT, "Right": Vector2.RIGHT, "Up": Vector2.UP, "Down": Vector2.DOWN}[k]
	var ahead := pos + step * 20.0
	if _lane(_cell_of(ahead)) and _danger(ahead, cars, 150.0):
		return PackedStringArray()
	return keys


func _lane(c: Vector2i) -> bool:
	for car: Vector2i in level.cars:
		if car.y == c.y:
			return true
	return false


func _cell_of(p: Vector2) -> Vector2i:
	return Vector2i(floori(p.x / TILE), floori((p.y - HUD_H) / TILE))


func _danger(p: Vector2, cars: Array, reach: float) -> bool:
	for c: Array in cars:
		if absf(float(c[1]) - p.y) < 30.0 and absf(float(c[0]) - p.x) < reach:
			return true
	return false


func _center(c: Vector2i) -> Vector2:
	return Vector2(c.x * TILE + TILE / 2.0, HUD_H + c.y * TILE + TILE / 2.0)


## Hold keys toward the next cell on the shortest walkable path to any of `goals`.
func _walk(cell: Vector2i, pos: Vector2, goals: Array[Vector2i]) -> PackedStringArray:
	var path := _path(cell, goals)
	var target := _center(cell)
	if path.size() >= 2:
		target = _center(path[1])
	elif path.size() == 1:
		target = _center(path[0])
	return _toward(pos, target)


## Go to a cell next to the door, then push into the door.
func _knock(cell: Vector2i, pos: Vector2, door: int) -> PackedStringArray:
	if door < 0 or not level.doors.has(door):
		return PackedStringArray()
	var approaches := level.door_approaches(door)
	if approaches.has(cell) and pos.distance_to(_center(cell)) < 4.0:
		var d: Vector2i = level.doors[door] - cell
		return _toward(pos, pos + Vector2(d) * 20.0)
	return _walk(cell, pos, approaches)


func _nearest_other_door(cell: Vector2i, not_this: int) -> int:
	var dist := level.distances(cell)
	var best := -1
	var best_d := 1 << 30
	for id: int in level.door_ids():
		if id == not_this:
			continue
		for a: Vector2i in level.door_approaches(id):
			if dist.has(a) and int(dist[a]) < best_d:
				best_d = int(dist[a])
				best = id
	return best


func _toward(pos: Vector2, target: Vector2) -> PackedStringArray:
	var keys := PackedStringArray()
	var d := target - pos
	if d.x > 1.5:
		keys.append("Right")
	elif d.x < -1.5:
		keys.append("Left")
	if d.y > 1.5:
		keys.append("Down")
	elif d.y < -1.5:
		keys.append("Up")
	return keys


## Cheapest walkable path (lane cells cost more, so routes cross traffic instead of following it).
func _path(start: Vector2i, goals: Array[Vector2i]) -> Array[Vector2i]:
	var prev: Dictionary = {start: start}
	var cost: Dictionary = {start: 0}
	var open: Array[Vector2i] = [start]
	var found := Vector2i(-1, -1)
	while not open.is_empty():
		var bi := 0
		for i in range(1, open.size()):
			if int(cost[open[i]]) < int(cost[open[bi]]):
				bi = i
		var c: Vector2i = open[bi]
		open.remove_at(bi)
		if goals.has(c):
			found = c
			break
		for n: Vector2i in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
			var nc := c + n
			if level.is_solid(nc):
				continue
			var nc_cost := int(cost[c]) + (6 if _lane(nc) else 1)
			if not cost.has(nc) or nc_cost < int(cost[nc]):
				cost[nc] = nc_cost
				prev[nc] = c
				if not open.has(nc):
					open.append(nc)
	var path: Array[Vector2i] = []
	if found.x < 0:
		return path
	var c := found
	while c != start:
		path.push_front(c)
		c = prev[c]
	path.push_front(start)
	return path
