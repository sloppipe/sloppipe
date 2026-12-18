class_name LevelMap
extends RefCounted
## Parses and validates an ASCII level (levels/*.txt). One character per 32 px tile:
##   #  boundary wall      H  house (solid)        1-9  door on a house (solid, delivery target)
##   x  crate (solid)      T  tree (solid)         .    street (walkable)
##   D  depot loading zone (walkable, pick up parcels here)
##   P  player start       C  car start (cars drive left/right along that row)

const SOLID := "#HxT123456789"

var width := 0
var height := 0
var rows: PackedStringArray = PackedStringArray()
var player_start := Vector2i(-1, -1)
var depot: Array[Vector2i] = []
var doors: Dictionary = {}          # int id -> Vector2i cell
var cars: Array[Vector2i] = []
var parse_errors: PackedStringArray = PackedStringArray()


static func load_file(path: String) -> LevelMap:
	var m := LevelMap.new()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		m.parse_errors.append("cannot open " + path)
		return m
	m.parse(f.get_as_text())
	return m


func parse(text: String) -> void:
	rows = PackedStringArray()
	for line: String in text.split("\n"):
		var l := line.strip_edges(false, true)
		if l != "":
			rows.append(l)
	height = rows.size()
	width = rows[0].length() if height > 0 else 0
	for y in range(height):
		if rows[y].length() != width:
			parse_errors.append("row %d is %d wide, expected %d" % [y, rows[y].length(), width])
			continue
		for x in range(width):
			var c := rows[y][x]
			match c:
				"P":
					if player_start.x >= 0:
						parse_errors.append("more than one P")
					player_start = Vector2i(x, y)
				"D":
					depot.append(Vector2i(x, y))
				"C":
					cars.append(Vector2i(x, y))
				"#", "H", "x", "T", ".":
					pass
				_:
					if c >= "1" and c <= "9":
						var id := int(c)
						if doors.has(id):
							parse_errors.append("door %d appears twice" % id)
						doors[id] = Vector2i(x, y)
					else:
						parse_errors.append("unknown tile '%s' at %d,%d" % [c, x, y])


func tile(cell: Vector2i) -> String:
	if cell.x < 0 or cell.y < 0 or cell.x >= width or cell.y >= height:
		return "#"
	return rows[cell.y][cell.x]


func is_solid(cell: Vector2i) -> bool:
	return SOLID.contains(tile(cell))


func door_ids() -> Array[int]:
	var ids: Array[int] = []
	for k: int in doors.keys():
		ids.append(k)
	ids.sort()
	return ids


## Walkable cells next to a door (where the courier stands to knock).
func door_approaches(id: int) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	if not doors.has(id):
		return out
	var d: Vector2i = doors[id]
	for n: Vector2i in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
		if not is_solid(d + n):
			out.append(d + n)
	return out


## Breadth-first distances over walkable cells from `start` (-1 = unreachable).
func distances(start: Vector2i) -> Dictionary:
	var dist: Dictionary = {start: 0}
	var queue: Array[Vector2i] = [start]
	while not queue.is_empty():
		var c: Vector2i = queue.pop_front()
		for n: Vector2i in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
			var nc := c + n
			if not is_solid(nc) and not dist.has(nc):
				dist[nc] = int(dist[c]) + 1
				queue.append(nc)
	return dist


## Everything a level needs to be playable: one start, a depot, reachable doors, closed border.
func validate() -> PackedStringArray:
	var errs := parse_errors.duplicate()
	if width < 8 or height < 6:
		errs.append("level too small (%dx%d)" % [width, height])
		return errs
	if player_start.x < 0:
		errs.append("no player start P")
		return errs
	if depot.is_empty():
		errs.append("no depot D")
	if doors.size() < 3:
		errs.append("need at least 3 doors, have %d" % doors.size())
	for x in range(width):
		if not is_solid(Vector2i(x, 0)) or not is_solid(Vector2i(x, height - 1)):
			errs.append("border open at column %d" % x)
	for y in range(height):
		if not is_solid(Vector2i(0, y)) or not is_solid(Vector2i(width - 1, y)):
			errs.append("border open at row %d" % y)
	var dist := distances(player_start)
	var depot_ok := false
	for d: Vector2i in depot:
		depot_ok = depot_ok or dist.has(d)
	if not depot.is_empty() and not depot_ok:
		errs.append("depot unreachable from P")
	for id: int in door_ids():
		var reach := false
		for a: Vector2i in door_approaches(id):
			reach = reach or dist.has(a)
		if not reach:
			errs.append("door %d unreachable" % id)
	return errs
