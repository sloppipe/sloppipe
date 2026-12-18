extends GtTestCase
## World rules: death and checkpoint respawn, shards and the time bonus, the dash unlock and
## cracked ice, stomps versus side hits, movers carrying the ember, and the boss.

var tuning: Tuning = Tuning.load_file("res://data/tuning.json")
var defs: EnemyDefs = EnemyDefs.load_file("res://data/enemies.json")


## 40x22 room, floor top at row 18, walls at both ends; `things` maps cells to glyphs.
func _room(things: Dictionary, has_dash: bool = false) -> World:
	var rows: Array[String] = []
	for y in range(22):
		var r := ""
		for x in range(40):
			var ch := "#" if (y == 0 or y >= 18 or x == 0 or x == 39) else "."
			if things.has(Vector2i(x, y)):
				ch = things[Vector2i(x, y)]
			r += ch
		rows.append(r)
	var lvl := LevelData.new()
	lvl.parse("\n".join(rows), defs)
	return World.new(lvl, tuning, defs, has_dash)


func _run(w: World, frames: int, x: float, jump: bool = false) -> void:
	for i in range(frames):
		w.step({"x": x, "jump": jump, "jump_pressed": jump and i == 0, "dash_pressed": false})


## Walk in direction x until the first death, then wait out the respawn.
func _until_death(w: World, x: float) -> void:
	var f := 0
	while w.deaths == 0 and f < 400:
		_run(w, 1, x)
		f += 1
	_run(w, tuning.respawn_frames + 2, 0)


func test_spikes_kill_and_respawn_at_checkpoint() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(8, 17): "C", Vector2i(14, 17): "^", Vector2i(36, 17): "G"})
	_until_death(w, 1)
	check_eq(w.checkpoints_hit, 1, "passed the checkpoint")
	check_eq(w.checkpoint, Vector2i(8, 17), "checkpoint moved")
	check_eq(w.deaths, 1, "walked into the spikes")
	check_eq(w.death_cause, "spikes", "cause")
	check_eq(w.state, "play", "respawned after the beat")
	check_eq(w.cell_of(w.center()).x, 8, "respawned at the checkpoint, not the start")


func test_death_beat_lasts_respawn_frames() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(4, 17): "^", Vector2i(36, 17): "G"})
	var f := 0
	while w.state != "dead" and f < 100:
		w.step({"x": 1.0, "jump": false, "jump_pressed": false, "dash_pressed": false})
		f += 1
	var dead_frames := 0
	while w.state == "dead" and dead_frames < 200:
		w.step({"x": 0.0, "jump": false, "jump_pressed": false, "dash_pressed": false})
		dead_frames += 1
	check_eq(dead_frames, tuning.respawn_frames, "death beat length")


func test_shards_count_once_and_take_time_off() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(6, 17): "o", Vector2i(9, 17): "o", Vector2i(36, 17): "G"})
	_run(w, 60, 1)
	_run(w, 60, -1)
	check_eq(w.shards_got(), 2, "two shards, each once")
	check_eq(w.result_frames(), w.frames - 2 * tuning.shard_bonus_frames, "time bonus")


func test_goal_clears() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(10, 17): "G"})
	_run(w, 120, 1)
	check_eq(w.state, "clear", "touching the flame clears the stage")
	var f := w.frames
	_run(w, 10, 1)
	check_eq(w.frames, f, "the clock stops on clear")


func test_dash_is_locked_until_the_gem() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(6, 17): "D", Vector2i(12, 17): "X", Vector2i(12, 16): "X", Vector2i(36, 17): "G"})
	w.step({"x": 1.0, "jump": false, "jump_pressed": false, "dash_pressed": true})
	check_eq(w.dashes, 0, "no dash before the gem")
	_run(w, 40, 1)
	check(w.has_dash, "the gem unlocks the dash")
	_run(w, 80, 1)
	check(w.pos.x + tuning.body_w <= 12 * World.TILE + 0.01, "cracked ice blocks a walk")
	_run(w, 12, -1)
	_run(w, 12, 1)
	w.step({"x": 1.0, "jump": false, "jump_pressed": false, "dash_pressed": true})
	check_eq(w.dashes, 1, "dash fired")
	_run(w, tuning.dash_frames + 30, 1)
	check(w.smashed >= 1, "the dash smashed the ice")
	check(w.pos.x > 12 * World.TILE, "and went through")


func test_one_air_dash_per_jump() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(36, 17): "G"}, true)
	w.step({"x": 1.0, "jump": true, "jump_pressed": true, "dash_pressed": false})
	_run(w, 8, 1, true)
	w.step({"x": 1.0, "jump": true, "jump_pressed": false, "dash_pressed": true})
	_run(w, tuning.dash_frames + tuning.dash_cooldown_frames + 2, 1, true)
	if not w.grounded:
		w.step({"x": 1.0, "jump": true, "jump_pressed": false, "dash_pressed": true})
		check_eq(w.dashes, 1, "second air dash refused")
	_run(w, 120, 0)
	w.step({"x": 1.0, "jump": false, "jump_pressed": false, "dash_pressed": true})
	check_eq(w.dashes, 2, "landing restores the dash")


func test_stomp_kills_side_hit_kills_you() -> void:
	var w := _room({Vector2i(2, 17): "P", Vector2i(9, 17): "b", Vector2i(36, 17): "G"})
	_until_death(w, 1)
	check_eq(w.deaths, 1, "walking into a beetle is a death")
	check_eq(w.death_cause, "beetle", "cause names the enemy")
	var s := _room({Vector2i(2, 17): "P", Vector2i(36, 17): "G"})
	s.enemies.append({"id": "beetle", "kind": "walker", "pos": Vector2(2 * 24 + 2, 18 * 24 - 14), "home": Vector2.ZERO,
		"vel": Vector2.ZERO, "w": 20.0, "h": 14.0, "alive": true, "dir": 1, "phase": 0.0, "t": 0, "hp": 1, "mode": "idle",
		"timer": 0, "grounded": true})
	s.pos.y -= 60.0
	s.grounded = false
	_run(s, 30, 0)
	check_eq(s.stomps, 1, "landing on it is a stomp")
	check(not bool(s.enemies[0]["alive"]), "the beetle is gone")
	check_eq(s.deaths, 0, "and the ember is fine")


func test_mover_carries_the_ember() -> void:
	var things := {Vector2i(2, 17): "P", Vector2i(36, 17): "G", Vector2i(5, 14): "H"}
	for x in range(6, 16):
		things[Vector2i(x, 14)] = "~"
	var w := _room(things)
	w.pos = Vector2(5 * World.TILE + 30, 14 * World.TILE - tuning.body_h - 1.0)
	w.grounded = false
	_run(w, 3, 0)
	check(w.riding >= 0, "standing on the platform")
	var x0 := w.pos.x
	_run(w, tuning.mover_wait_frames + 40, 0)
	check(w.pos.x > x0 + 20.0, "carried right by the platform (%.1f px)" % (w.pos.x - x0))


func test_boss_takes_three_stomps_then_the_goal_lights() -> void:
	var w := _room({Vector2i(4, 17): "P", Vector2i(26, 17): "K", Vector2i(36, 17): "G"}, true)
	check(not w.goal_open(), "goal is cold while the boss stands")
	var boss: Dictionary = w.enemies[0]
	for hit in range(3):
		boss["mode"] = "daze"
		boss["timer"] = 200
		w.pos = Vector2(boss["pos"]) + Vector2(float(boss["w"]) * 0.5 - tuning.body_w * 0.5, -tuning.body_h - 30.0)
		w.vel = Vector2.ZERO
		w.grounded = false
		w.waves.clear()
		_run(w, 20, 0)
	check_eq(w.deaths, 0, "no deaths")
	check(w.boss_beaten, "boss beaten after three stomps")
	check(w.goal_open(), "the goal lights")


func test_boss_cycle_slams_and_dazes() -> void:
	var w := _room({Vector2i(4, 17): "P", Vector2i(26, 17): "K", Vector2i(36, 17): "G"})
	var seen: Dictionary = {}
	for i in range(400):
		w.step({"x": 0.0, "jump": false, "jump_pressed": false, "dash_pressed": false})
		seen[str(w.enemies[0]["mode"])] = true
		if w.state == "dead":
			break
	check(seen.has("tele") and seen.has("leap"), "telegraphs, then leaps: %s" % [seen.keys()])
	check(seen.has("daze") or w.state == "dead", "lands dazed or flattens a player who stands still")
