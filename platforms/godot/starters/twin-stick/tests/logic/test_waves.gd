extends GtTestCase
## Content and waves: the data loads clean, the validators catch typos, ten waves ramp up to the
## boss, endless keeps going and gets harder, and a seed fixes every spawn.

var data: GameData = GameData.load_dir()


func test_data_loads_clean() -> void:
	check_eq(data.errors, [] as Array[String], "data errors")
	check_eq(data.waves.size(), 10, "ten campaign waves")
	check_eq(data.boss_wave, 10, "boss on wave 10")
	var kinds := {}
	for id: String in data.enemies.keys():
		kinds[str(data.enemies[id]["behaviour"])] = true
	check(kinds.size() >= 5 and kinds.has("boss"), "4+ distinct enemy behaviours plus the boss (%s)" % [kinds.keys()])
	check(data.upgrades.size() >= 6, "6+ upgrades (%d)" % data.upgrades.size())


func test_validators_catch_typos() -> void:
	var d := GameData.new()
	d.apply_tuning({"player_sped": 3.0, "dash_frames": 0})
	d.apply_enemies({"x": {"behaviour": "chaser", "name": "x", "hp": 1, "radius": 5, "speed": 1, "score": 1, "colour": "red"},
		"y": {"behaviour": "teleporter"}, "z": {"behaviour": "splitter", "name": "z", "hp": 1, "radius": 5, "speed": 1, "score": 1, "split_into": "nope", "split_count": 2}})
	d.apply_upgrades({"a": {"name": "A", "max": 0, "per_level": {"shot": 1}}})
	d.apply_waves({"boss_wave": 2, "waves": [{"spawns": [{"enemy": "ghost", "count": 1, "start": 0, "every": 1}]}, {"spawns": [{"enemy": "x", "count": 1, "start": 0, "every": 1, "delay": 3}]}]})
	var all := "\n".join(d.errors)
	for want: String in ["unknown key 'player_sped'", "'dash_frames' must be above 0", "unknown key 'colour'",
			"unknown behaviour 'teleporter'", "spawns unknown enemy 'nope'", "unknown stat 'shot'", "max must be 1",
			"need at least 3", "unknown enemy 'ghost'", "unknown spawn key 'delay'", "wave 2: has no boss"]:
		check(all.contains(want), "validator reports: " + want)


func test_difficulty_ramps_over_ten_waves() -> void:
	var prev := 0.0
	var budgets: Array[int] = []
	for n in range(1, 10):
		var b := data.wave_budget(n)
		budgets.append(int(b))
		check(b >= prev, "wave %d is at least as big as wave %d (%d < %d)" % [n, n - 1, int(b), int(prev)])
		prev = b
	check(data.wave_budget(9) >= 4.0 * data.wave_budget(1), "wave 9 is 4x wave 1 or more %s" % [budgets])
	var boss: Dictionary = data.enemies["bloom"]
	check(float(boss["hp"]) >= data.wave_budget(9) * 0.5, "the boss is a wall of its own")


func test_endless_continues_harder() -> void:
	check(data.wave_budget(11) > data.wave_budget(1) * 1.2, "wave 11 is a bigger wave 1")
	check(data.wave_budget(19) > data.wave_budget(9), "wave 19 is bigger than wave 9")
	check(data.wave_budget(29) > data.wave_budget(19), "and it keeps growing")
	var w20 := data.wave(20)
	check_eq(str(w20["spawns"][0]["enemy"]), "bloom", "every tenth endless wave is the boss")
	check(float(data.wave(25)["speed"]) > float(data.wave(5)["speed"]), "endless waves move faster")


func test_same_seed_same_spawns() -> void:
	var a := _run(7, 900)
	var b := _run(7, 900)
	var c := _run(8, 900)
	check(a.spawn_log.size() >= 10, "spawned something (%d)" % a.spawn_log.size())
	check_eq(a.spawn_log, b.spawn_log, "seed 7 twice: the same spawns, places and order")
	check_eq(a.snapshot()["enemies"], b.snapshot()["enemies"], "and the same enemies at frame 900")
	check(a.spawn_log != c.spawn_log, "seed 8 spawns elsewhere")


func test_spawns_keep_their_distance() -> void:
	var a := Arena.new(data, "campaign", 3)
	for i in range(600):
		a.step({})
		for w: Dictionary in a.warnings:
			if int(w["left"]) == data.ti("spawn_warn_frames") - 1:
				check(Vector2(w["pos"]).distance_to(a.pos) >= data.t("spawn_min_distance") - 1.0, "spawn far enough from the drone")


func _run(sd: int, n: int) -> Arena:
	var a := Arena.new(data, "campaign", sd)
	for i in range(n):
		a.step({"move": Vector2(sin(i * 0.05), cos(i * 0.031)), "aim": Vector2.RIGHT.rotated(i * 0.1), "fire": true, "dash": i % 97 == 0})
	return a
