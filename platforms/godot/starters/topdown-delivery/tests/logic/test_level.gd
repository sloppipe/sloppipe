extends GtTestCase
## Level content: the shipped level validates, and the validator catches broken edits.


func test_shipped_level_is_valid() -> void:
	var m := LevelMap.load_file("res://levels/level1.txt")
	check_eq(m.validate(), PackedStringArray(), "level1 errors")
	check(m.doors.size() >= DeliveryRules.PARCELS_TO_WIN, "enough doors")
	check(not m.cars.is_empty(), "has traffic")
	check_eq(m.width * 32, 960, "fills the 960 px width")
	check_eq(m.height * 32 + 28, 540, "fills 540 px with the HUD bar")


func test_validator_catches_sealed_door() -> void:
	var m := LevelMap.new()
	m.parse("########\n#P..D..#\n#......#\n#HHHHHH#\n#H1H2H3#\n########")
	var errs := m.validate()
	check(errs.has("door 1 unreachable"), "sealed door reported: %s" % [errs])


func test_validator_catches_missing_start() -> void:
	var m := LevelMap.new()
	m.parse("########\n#...D..#\n#......#\n#......#\n#H1H2H3#\n########")
	check(m.validate().has("no player start P"), "missing P reported")
