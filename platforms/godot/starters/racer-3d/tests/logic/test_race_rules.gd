extends GtTestCase
## Rules: countdown, ordered gates, finish time, best time, resets only while racing.


func test_countdown_then_race() -> void:
	var r := RaceRules.new(5)
	r.start_countdown()
	check_eq(r.countdown_number(), 3, "shows 3")
	var go := ""
	for i in range(RaceRules.COUNTDOWN_FRAMES):
		go = r.tick()
	check_eq(go, "go", "go on the last countdown frame")
	check_eq(r.phase, "racing", "racing")


func test_gates_in_order_and_finish() -> void:
	var r := RaceRules.new(3)
	r.start_countdown()
	for i in range(RaceRules.COUNTDOWN_FRAMES):
		r.tick()
	check_eq(r.pass_checkpoint(1), "", "out of order ignored")
	r.tick()
	check_eq(r.pass_checkpoint(0), "cp", "first gate")
	check_eq(r.pass_checkpoint(1), "cp", "second gate")
	for i in range(59):
		r.tick()
	check_eq(r.pass_checkpoint(2), "finish", "finish")
	check_eq(r.finish_frames, 60, "time = frames raced")
	check_eq(r.best_frames, 60, "first finish is best")
	check_eq(RaceRules.format_time(r.finish_frames), "0:01.00", "formatted")


func test_resets_counted_only_racing() -> void:
	var r := RaceRules.new(3)
	r.note_reset()
	check_eq(r.resets, 0, "not racing yet")
	r.start_countdown()
	for i in range(RaceRules.COUNTDOWN_FRAMES):
		r.tick()
	r.note_reset()
	r.note_wall()
	check_eq(r.resets, 1, "reset counted")
	check_eq(r.wall_hits, 1, "wall counted")


func test_kart_speed_model() -> void:
	var v := 0.0
	var frames := 0
	while v < Kart.MAX_SPEED * 0.9 and frames < 1200:
		v = Kart.step_speed(v, 1.0, 0.0, 1.0 / 60.0)
		frames += 1
	check(frames > 120 and frames < 600, "0 to 90%% top speed in %d frames (2-10 s)" % frames)
	var stop := 0
	while v > 0.0 and stop < 600:
		v = Kart.step_speed(v, 0.0, 1.0, 1.0 / 60.0)
		stop += 1
	check(stop < 90, "brakes to a stop in %d frames" % stop)
	check(Kart.step_speed(0.0, 0.0, 1.0, 1.0) < 0.0, "brake from rest reverses")
