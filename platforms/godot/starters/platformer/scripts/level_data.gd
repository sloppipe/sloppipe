class_name LevelData
extends RefCounted
## Parses and validates a level (levels/*.txt). One character per 24 px tile:
##   #  rock            .  air             =  ledge (jump up through it, stand on top)
##   X  cracked ice: solid, a dash smashes it
##   ^  spikes (on rock)                  v  icicle (hangs under rock, drops when you pass below)
##   P  start           G  goal flame      C  checkpoint lantern
##   o  clock shard (each one takes time off your result)
##   D  dash gem (unlocks the dash for the rest of the run)
##   H~~~~  moving platform, 3 tiles wide, slides along the ~ run and back
##   V      vertical moving platform (3 tiles wide), travels down the | cells below it and back
##   any glyph listed in data/enemies.json: that enemy (walker, flyer or boss)
## Lines starting with ';' are notes: `; name: Title` and `; teach: one line shown on entry`.
## A level with a boss keeps its goal flame unlit until the boss is beaten.

const TILES := "#.=X^vPGCoDH~V|"
const ROWS := 22

var name := ""
var teach := ""
var width := 0
var height := 0
var rows: PackedStringArray = PackedStringArray()
var start := Vector2i(-1, -1)
var goal := Vector2i(-1, -1)
var checkpoints: Array[Vector2i] = []
var shards: Array[Vector2i] = []
var gems: Array[Vector2i] = []
var icicles: Array[Vector2i] = []
var movers: Array[Dictionary] = []      # {"from": Vector2i, "to": Vector2i} left/top tile of the platform
var enemies: Array[Dictionary] = []     # {"id": String, "cell": Vector2i}
var boss_id := ""
var errors: PackedStringArray = PackedStringArray()


static func load_file(path: String, defs: EnemyDefs) -> LevelData:
	var m := LevelData.new()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		m.errors.append("cannot open " + path)
		return m
	m.parse(f.get_as_text(), defs)
	return m


func tile(c: Vector2i) -> String:
	if c.y < 0 or c.y >= height:
		return "."
	if c.x < 0 or c.x >= width:
		return "#"
	return rows[c.y][c.x]


## Rock and cracked ice block movement (broken ice is tracked by the world, not here).
func is_rock(c: Vector2i) -> bool:
	var t := tile(c)
	return t == "#" or t == "X"


func parse(text: String, defs: EnemyDefs) -> void:
	rows = PackedStringArray()
	for line: String in text.split("\n"):
		var l := line.strip_edges(false, true)
		if l.begins_with(";"):
			var note := l.substr(1).strip_edges()
			if note.begins_with("name:"):
				name = note.substr(5).strip_edges()
			elif note.begins_with("teach:"):
				teach = note.substr(6).strip_edges()
			continue
		if l != "":
			rows.append(l)
	height = rows.size()
	width = rows[0].length() if height > 0 else 0
	var glyphs := defs.by_glyph()
	for y in range(height):
		if rows[y].length() != width:
			errors.append("row %d is %d wide, expected %d" % [y + 1, rows[y].length(), width])
			continue
		for x in range(width):
			var c := Vector2i(x, y)
			var ch := rows[y][x]
			if glyphs.has(ch):
				var id: String = glyphs[ch]
				if defs.behaviour(id) == "boss":
					if boss_id != "":
						errors.append("more than one boss")
					boss_id = id
				enemies.append({"id": id, "cell": c})
				continue
			if not TILES.contains(ch):
				errors.append("unknown tile '%s' at %d,%d" % [ch, x + 1, y + 1])
				continue
			match ch:
				"P":
					if start.x >= 0:
						errors.append("more than one start P")
					start = c
				"G":
					if goal.x >= 0:
						errors.append("more than one goal G")
					goal = c
				"C":
					checkpoints.append(c)
				"o":
					shards.append(c)
				"D":
					gems.append(c)
				"v":
					icicles.append(c)
				"H":
					var x1 := x
					while tile(Vector2i(x1 + 1, y)) == "~":
						x1 += 1
					if x1 == x:
						errors.append("mover H at %d,%d has no ~ track" % [x + 1, y + 1])
					movers.append({"from": c, "to": Vector2i(maxi(x, x1 - 2), y)})
				"V":
					var y1 := y
					while tile(Vector2i(x, y1 + 1)) == "|":
						y1 += 1
					if y1 == y:
						errors.append("mover V at %d,%d has no | track" % [x + 1, y + 1])
					movers.append({"from": c, "to": Vector2i(x, y1)})


## Every problem with the level, empty when it is playable.
func validate() -> PackedStringArray:
	var errs := errors.duplicate()
	if height != ROWS:
		errs.append("level is %d rows, expected %d" % [height, ROWS])
	if width < 40:
		errs.append("level is %d wide, at least 40 (one screen)" % width)
	if start.x < 0:
		errs.append("no start P")
	elif not _floor_under(start):
		errs.append("start P is not standing on rock or a ledge")
	if goal.x < 0:
		errs.append("no goal G")
	elif not _floor_under(goal):
		errs.append("goal G is not standing on rock or a ledge")
	for y in range(height):
		for x in range(width):
			var c := Vector2i(x, y)
			match tile(c):
				"^":
					if not is_rock(c + Vector2i.DOWN):
						errs.append("spikes at %d,%d are not on rock" % [x + 1, y + 1])
				"v":
					if not is_rock(c + Vector2i.UP):
						errs.append("icicle at %d,%d does not hang from rock" % [x + 1, y + 1])
				"C", "o", "D":
					pass
	for i in range(checkpoints.size()):
		if not _floor_under(checkpoints[i]):
			errs.append("checkpoint at %d,%d is not standing on rock or a ledge" % [checkpoints[i].x + 1, checkpoints[i].y + 1])
	return errs


func _floor_under(c: Vector2i) -> bool:
	var t := tile(c + Vector2i.DOWN)
	return t == "#" or t == "X" or t == "="
