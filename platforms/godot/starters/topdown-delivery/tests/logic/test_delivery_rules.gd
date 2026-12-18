extends GtTestCase
## Rules: timer, pickup/deliver, wrong door, car hits, win/fail, seeded order.


func _rules() -> DeliveryRules:
	var ids: Array[int] = [1, 2, 3, 4, 5]
	var r := DeliveryRules.new(ids, 7)
	r.start()
	return r


func test_start_state() -> void:
	var r := _rules()
	check_eq(r.phase, "playing", "phase")
	check_eq(r.time_left, DeliveryRules.TIME_LIMIT_FRAMES, "time")
	check_eq(r.order.size(), DeliveryRules.PARCELS_TO_WIN, "order size")
	for i in range(1, r.order.size()):
		check(r.order[i] != r.order[i - 1], "no back-to-back repeat at %d" % i)


func test_seeded_order_is_deterministic() -> void:
	check_eq(_rules().order, _rules().order, "same seed, same order")


func test_deliver_scores_and_wrong_door() -> void:
	var r := _rules()
	check_eq(r.deliver(r.next_door()), 0, "nothing carried yet")
	check(r.pick_up(), "pick up")
	check(not r.pick_up(), "one parcel at a time")
	var target := r.carrying
	var wrong := 1 if target != 1 else 2
	check_eq(r.deliver(wrong), -1, "wrong door")
	check_eq(r.wrong_doors, 1, "wrong door counted")
	check_eq(r.carrying, target, "still carrying after wrong door")
	var pts := r.deliver(target)
	check_eq(pts, DeliveryRules.BASE_POINTS + DeliveryRules.SPEED_BONUS_MAX, "instant delivery gets full bonus")
	check_eq(r.delivered, 1, "delivered")


func test_hit_drops_parcel_and_keeps_target() -> void:
	var r := _rules()
	r.pick_up()
	var target := r.carrying
	check(r.hit(), "dropped")
	check_eq(r.carrying, -1, "empty-handed")
	r.pick_up()
	check_eq(r.carrying, target, "same parcel again")


func test_win_after_five() -> void:
	var r := _rules()
	for i in range(DeliveryRules.PARCELS_TO_WIN):
		r.pick_up()
		r.deliver(r.carrying)
	check_eq(r.phase, "won", "won")
	check(r.score > DeliveryRules.PARCELS_TO_WIN * DeliveryRules.BASE_POINTS, "time bonus added")
	check_eq(r.stars(), 3, "fast win = 3 stars")


func test_timer_fails() -> void:
	var r := _rules()
	r.pick_up()
	for i in range(DeliveryRules.TIME_LIMIT_FRAMES):
		r.tick()
	check_eq(r.phase, "failed", "failed at zero")
	check_eq(r.time_left, 0, "clamped")
	check_eq(r.deliver(r.next_door()), 0, "no scoring after fail")
