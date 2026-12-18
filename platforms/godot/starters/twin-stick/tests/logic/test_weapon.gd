extends GtTestCase
## The seed gun and its grafts: each upgrade changes the weapon, levels stack, different grafts
## combine, the max holds, and the offers between waves never repeat or exceed the max.

var data: GameData = GameData.load_dir()


func _arena() -> Arena:
	var a := Arena.new(data, "campaign", 1)
	a.schedule.clear()          # an empty arena that never ends its rest: nothing in the way
	a.state = "rest"
	a.state_left = 1000000
	return a


func _fire_once(a: Arena) -> int:
	var before := a.shots.size()
	a.fire_cool = 0
	a.step({"aim": Vector2.RIGHT, "fire": true})
	return a.shots.size() - before


func test_base_weapon() -> void:
	var a := _arena()
	check_eq(_fire_once(a), 1, "one seed per shot")
	check_eq(int(a.stats["cooldown"]), data.ti("shot_cooldown"), "base cooldown")


func test_twin_adds_seeds_and_stacks() -> void:
	var a := _arena()
	a.take("twin")
	check_eq(_fire_once(a), 2, "Twin Sprout I: two seeds")
	a.take("twin")
	check_eq(_fire_once(a), 3, "Twin Sprout II: three seeds")
	a.take("twin")
	check_eq(a.level_of("twin"), int(data.upgrades["twin"]["max"]), "max level holds")
	check_eq(_fire_once(a), 3, "no fourth seed past the max")


func test_rapid_shortens_cooldown_each_level() -> void:
	var a := _arena()
	var c0: int = a.stats["cooldown"]
	a.take("rapid")
	var c1: int = a.stats["cooldown"]
	a.take("rapid")
	var c2: int = a.stats["cooldown"]
	check(c1 < c0 and c2 < c1, "cooldown %d > %d > %d" % [c0, c1, c2])


func test_pierce_passes_through_foes() -> void:
	var a := _arena()
	a.take("pierce")
	var e1 := a.spawn_now("mite", a.pos + Vector2(60, 0))
	var e2 := a.spawn_now("mite", a.pos + Vector2(95, 0))
	e1["spd"] = 0.0
	e2["spd"] = 0.0
	a.fire_cool = 0
	a.step({"aim": Vector2.RIGHT, "fire": true})
	for i in range(20):
		a.step({})
	check_eq(a.kills, 2, "one pierce seed kills two mites in a row")


func test_heavy_and_twin_combine() -> void:
	var a := _arena()
	a.take("heavy")
	a.take("twin")
	check_near(float(a.stats["damage"]), data.t("shot_damage") + 0.5, 0.001, "heavy damage applies")
	check_eq(int(a.stats["shots"]), 2, "and twin applies at the same time")
	var b := a.spawn_now("beetle", a.pos + Vector2(70, 0))
	b["spd"] = 0.0
	var hp0: float = b["hp"]
	a.fire_cool = 0
	a.step({"aim": Vector2.RIGHT, "fire": true})
	for i in range(12):
		a.step({})
	check(float(b["hp"]) <= hp0 - 2.0 * (data.t("shot_damage") + 0.5) + 0.01 or b["dead"], "both heavy seeds hit the beetle")


func test_bounce_reflects_off_walls() -> void:
	var a := _arena()
	a.pos = Vector2(Arena.RIGHT - 40, 285)
	_fire_once(a)
	for i in range(8):
		a.step({})
	check(a.shots.is_empty(), "without Rubber Seed the seed pops on the wall")
	a.take("bounce")
	_fire_once(a)
	for i in range(8):
		a.step({})
	check_eq(a.shots.size(), 1, "with it the seed bounces")
	check(Vector2(a.shots[0]["vel"]).x < 0.0, "and flies back")


func test_homing_curves_and_burst_spawns() -> void:
	var a := _arena()
	a.take("homing")
	var e := a.spawn_now("mite", a.pos + Vector2(120, 50))
	e["spd"] = 0.0
	_fire_once(a)
	for i in range(6):
		a.step({})
	check(Vector2(a.shots[0]["vel"]).y > 0.5, "the seed turns toward the mite")
	var b := _arena()
	b.take("burst")
	var m := b.spawn_now("mite", b.pos + Vector2(40, 0))
	m["spd"] = 0.0
	_fire_once(b)
	b.step({})
	b.step({})
	b.step({})
	check_eq(b.kills, 1, "the mite dies")
	check(b.shots.size() >= int(data.upgrades["burst"]["per_level"]["burst"]), "Seed Pod bursts into seeds (%d)" % b.shots.size())


func test_offers_are_distinct_and_respect_max() -> void:
	var a := _arena()
	for k in range(12):
		var o := a._make_offers()
		check(o.size() <= 3, "three offers at most")
		var seen := {}
		for id: String in o:
			check(not seen.has(id), "no repeats in one offer")
			seen[id] = true
			check(a.level_of(id) < int(data.upgrades[id]["max"]), "nothing at its max is offered")
		if not o.is_empty():
			a.take(o[0])
	var total := 0
	for id: String in data.upgrades.keys():
		total += int(data.upgrades[id]["max"])
	for k in range(40):
		for id: String in a._make_offers():
			a.take(id)
	check_eq(a.picks.size(), total, "every level can be taken once")
	check(a._make_offers().is_empty(), "then nothing is offered")


func test_choose_applies_and_rests() -> void:
	var a := Arena.new(data, "campaign", 1)
	a.state = "pick"
	a.offers = a._make_offers()
	var id: String = a.offers[1]
	check(a.choose(1), "choose accepts an offer")
	check_eq(a.level_of(id), 1, "the graft applied")
	check_eq(a.state, "rest", "then a rest before the next wave")
	check(not a.choose(0), "no second choice")
