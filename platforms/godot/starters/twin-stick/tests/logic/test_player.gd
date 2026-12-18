extends GtTestCase
## The drone: dash invulnerability frames to the frame, hits and their grace frames, shield and
## bomb pickups, the score multiplier, and death.

var data: GameData = GameData.load_dir()


func _arena() -> Arena:
	var a := Arena.new(data, "campaign", 1)
	a.schedule.clear()          # an empty arena that never ends its rest: nothing in the way
	a.state = "rest"
	a.state_left = 1000000
	return a


## An enemy that sits on the drone and never moves.
func _sitter(a: Arena) -> Dictionary:
	var e := a.spawn_now("beetle", a.pos)
	e["spd"] = 0.0
	e["hp"] = 999.0
	e["mode"] = "recover"
	e["t"] = 100000
	return e


func test_dash_invulnerability_window() -> void:
	var a := _arena()
	a.step({"move": Vector2.RIGHT, "dash": true})
	check_eq(a.dashes, 1, "dashed")
	var n := data.ti("dash_iframes")
	var e := _sitter(a)
	var hit_at := -1
	for f in range(2, n + 6):
		e["pos"] = a.pos
		a.step({})
		if a.hits_taken > 0 and hit_at < 0:
			hit_at = f
	check_eq(hit_at, n + 1, "untouchable for frames 1..%d of the dash, hit on frame %d" % [n, n + 1])


func test_dash_cooldown_and_distance() -> void:
	var a := _arena()
	var x0 := a.pos.x
	a.step({"move": Vector2.RIGHT, "dash": true})
	for i in range(data.ti("dash_frames") - 1):
		a.step({"move": Vector2.RIGHT})
	check(a.pos.x - x0 >= data.t("dash_speed") * data.ti("dash_frames") * 0.95, "the dash covers its distance (%d px)" % int(a.pos.x - x0))
	a.step({"move": Vector2.RIGHT, "dash": true})
	check_eq(a.dashes, 1, "no second dash while cooling down")
	for i in range(data.ti("dash_cooldown")):
		a.step({})
	a.step({"move": Vector2.LEFT, "dash": true})
	check_eq(a.dashes, 2, "dash again after the cooldown")


func test_hit_grace_and_death() -> void:
	var a := _arena()
	var e := _sitter(a)
	a.step({})
	check_eq(a.hp, data.ti("player_hp") - 1, "a touch costs a heart")
	check(a.invulnerable(), "then grace frames")
	for i in range(data.ti("hurt_iframes") - 2):
		e["pos"] = a.pos
		a.step({})
	check_eq(a.hits_taken, 1, "no second hit during the grace frames")
	for i in range(data.ti("hurt_iframes") * 3):
		e["pos"] = a.pos
		a.step({})
	check_eq(a.state, "dead", "three hits and the drone falls")
	check_eq(a.hp, 0, "no hearts left")


func test_shield_absorbs_one_hit() -> void:
	var a := _arena()
	a.pickups.append({"kind": "shield", "pos": a.pos, "life": 100})
	a.step({})
	check(a.shield, "the shield pickup arms the shield")
	_sitter(a)
	a.step({})
	check(not a.shield, "a hit breaks the shield")
	check_eq(a.hp, data.ti("player_hp"), "and costs no heart")


func test_bomb_clears_the_screen() -> void:
	var a := _arena()
	for i in range(6):
		a.spawn_now("mite", Vector2(100 + i * 120, 90))
	a.spawn_now("spitter", Vector2(800, 480))
	a.spores.append({"pos": Vector2(300, 300), "vel": Vector2.ZERO, "r": 6.0, "dead": false})
	a.pickups.append({"kind": "bomb", "pos": a.pos, "life": 100})
	a.step({})
	check_eq(a.bombs, 1, "bomb collected")
	check_eq(a.enemies.size(), 0, "every enemy gone")
	check_eq(a.spores.size(), 0, "every spore gone")
	check_eq(a.kills, 7, "and each counts as a kill")
	var b := _arena()
	var boss := b.spawn_now("bloom", Vector2(480, 150))
	b.bomb()
	check_near(float(boss["hp"]), float(boss["max_hp"]) * 0.9, 0.01, "the boss only loses a tenth")


func test_multiplier_builds_and_breaks() -> void:
	var a := _arena()
	var per := data.ti("combo_per_mult")
	for i in range(per * 2):
		var m := a.spawn_now("mite", Vector2(100, 100))
		a._kill(m, true)
	check_eq(a.mult, 3, "x1 -> x3 after %d kills" % (per * 2))
	var s0 := a.score
	var m2 := a.spawn_now("mite", Vector2(100, 100))
	a._kill(m2, true)
	check_eq(a.score - s0, int(data.enemies["mite"]["score"]) * 3, "kills score base x multiplier")
	_sitter(a)
	a.step({})
	check_eq(a.mult, 1, "a hit resets the multiplier")
	check_eq(a.best_mult, 3, "best multiplier is kept for the results")


func test_charger_telegraphs_then_charges() -> void:
	var a := _arena()
	var e := a.spawn_now("beetle", a.pos + Vector2(200, 0))
	var seen := []
	for i in range(80):
		a.step({})
		if seen.is_empty() or seen[-1] != e["mode"]:
			seen.append(e["mode"])
	check(seen.has("windup") and seen.has("charge"), "walk, wind up, then charge (%s)" % [seen])
	check(seen.find("windup") < seen.find("charge"), "the wind-up comes first")
