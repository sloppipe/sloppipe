extends GtTestCase
## Whole runs, headless: the autopilot (tests/autopilot.gd) plays the campaign from a fixed seed,
## reaches Mother Bloom on wave 10 and wins; endless goes past wave 10 and ends in a loss; and a
## drone that flies into enemies loses. The numbers are printed for tuning.

const AP := preload("res://tests/autopilot.gd")

var data: GameData = GameData.load_dir()


func _play(mode: String, sd: int, goal: String, max_frames: int) -> Arena:
	var a := Arena.new(data, mode, sd)
	var prev_dash := false
	while a.frames < max_frames and not (a.state in ["dead", "won"]):
		var out: Dictionary = AP.policy(a.snapshot(), goal)
		if a.state == "pick":
			a.choose(int(out["pick"]))
			continue
		var dash: bool = bool(out["dash"]) and not prev_dash
		prev_dash = dash
		a.step({"move": out["move"], "aim": out["aim"], "fire": out["fire"], "dash": dash})
	return a


func test_campaign_reaches_and_beats_the_boss() -> void:
	var a := _play("campaign", 1, "win", 20000)
	print("    campaign seed 1: %s at wave %d, %d frames, score %d, hits %d, grafts %s" % [a.state, a.wave_no, a.frames, a.score, a.hits_taken, a.picks])
	check(a.boss_seen, "Mother Bloom appears")
	check(a.boss_down, "Mother Bloom falls")
	check_eq(a.state, "won", "the campaign is won")
	check_eq(a.wave_no, 10, "on wave 10")
	check_eq(a.picks.size(), 9, "a graft after each of waves 1-9")


func test_endless_goes_on_and_ends() -> void:
	var a := _play("endless", 1, "over", 9000)
	check(a.wave_no > 10, "endless runs past wave 10 (wave %d)" % a.wave_no)
	var b := _play("endless", 2, "die", 4000)
	check_eq(b.state, "dead", "a drone that rams enemies loses")
	check(b.hits_taken >= data.ti("player_hp"), "after every heart")
