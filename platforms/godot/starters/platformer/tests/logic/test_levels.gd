extends GtTestCase
## Content: every stage in data/campaign.json validates and teaches what it should, and the
## validators catch broken edits (levels, tuning, enemies).

var defs: EnemyDefs = EnemyDefs.load_file("res://data/enemies.json")


func _campaign() -> Array[LevelData]:
	var out: Array[LevelData] = []
	var camp: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/campaign.json"))
	for f: Variant in camp["levels"]:
		out.append(LevelData.load_file("res://levels/" + str(f), defs))
	return out


func test_shipped_levels_are_valid() -> void:
	var levels := _campaign()
	check(levels.size() >= 4, "three stages and a boss stage")
	for i in range(levels.size()):
		check_eq(levels[i].validate(), PackedStringArray(), "level %d errors" % (i + 1))
		check(levels[i].name != "", "level %d has a name" % (i + 1))
		check(levels[i].teach != "", "level %d has a teach line" % (i + 1))


func test_each_stage_adds_one_idea() -> void:
	var l := _campaign()
	check(not l[0].movers.is_empty(), "stage 1 has moving platforms")
	check(not l[0].checkpoints.is_empty() and not l[1].checkpoints.is_empty() and not l[2].checkpoints.is_empty(), "checkpoints in 1-3")
	check(not l[1].icicles.is_empty(), "stage 2 adds falling icicles")
	var moths := l[1].enemies.filter(func(e: Dictionary) -> bool: return str(e["id"]) == "moth")
	check(not moths.is_empty(), "stage 2 adds moths")
	check(not l[2].gems.is_empty(), "stage 3 has the dash gem")
	check(l[2].rows.size() > 0 and "\n".join(l[2].rows).contains("X"), "stage 3 has cracked ice")
	check(l[3].boss_id != "", "the last stage has a boss")
	var shards := 0
	for lv: LevelData in l:
		shards += lv.shards.size()
	check(shards >= 12, "enough shards to chase (%d)" % shards)


func _lvl(rows: Array[String]) -> LevelData:
	var full: Array[String] = []
	for y in range(22 - rows.size()):
		full.append("#" + ".".repeat(38) + "#")
	full.append_array(rows)
	var m := LevelData.new()
	m.parse("\n".join(full), defs)
	return m


func test_validator_catches_broken_levels() -> void:
	var good := "#" + ".".repeat(38) + "#"
	var floor_row := "#".repeat(40)
	var two_starts := _lvl([good, "#.P..P....................G............#", floor_row, floor_row])
	check(two_starts.validate().has("more than one start P"), "two starts: %s" % [two_starts.validate()])
	var floating := _lvl(["#.....^................................#", "#.P.......................G............#", floor_row, floor_row])
	check(floating.validate().has("spikes at 7,19 are not on rock"), "floating spikes: %s" % [floating.validate()])
	var glyph := _lvl([good, "#.P....Q..................G............#", floor_row, floor_row])
	check(glyph.validate().has("unknown tile 'Q' at 8,20"), "unknown glyph: %s" % [glyph.validate()])
	var mover := _lvl(["#....H.................................#", "#.P.......................G............#", floor_row, floor_row])
	check(mover.validate().has("mover H at 6,19 has no ~ track"), "mover: %s" % [mover.validate()])
	var no_goal := _lvl([good, "#.P....................................#", floor_row, floor_row])
	check(no_goal.validate().has("no goal G"), "missing goal")


func test_data_validators_catch_typos() -> void:
	var t := Tuning.new()
	t.apply({"jump_velocity": -9.0, "jump_velocty": -9.0})
	check(t.errors.has("unknown tuning key 'jump_velocty'"), "tuning typo: %s" % [t.errors])
	check_eq(t.jump_velocity, -9.0, "known key applied")
	var d := EnemyDefs.new()
	d.apply({"slug": {"behaviour": "crawler", "glyph": "s", "w": 10, "h": 10}, "frog": {"behaviour": "walker", "glyph": "#", "w": 10, "h": 10, "speed": 1}})
	check(d.errors.size() == 2, "unknown behaviour and reserved glyph: %s" % [d.errors])
