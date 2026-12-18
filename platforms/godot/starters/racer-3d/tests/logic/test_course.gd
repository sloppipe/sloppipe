extends GtTestCase
## Course content: the shipped course is closed, wide enough apart, and its gates line up.


func _course() -> CourseData:
	return CourseData.load_file("res://course/course.json")


func test_course_loads() -> void:
	var c := _course()
	check_eq(c.errors, PackedStringArray(), "course errors")
	check(c.length() > 350.0 and c.length() < 900.0, "lap length %.0f m suits a 20-60 s lap" % c.length())
	check_eq(c.checkpoint_samples[-1], c.start_sample, "finish is the start line")


func test_track_never_overlaps_itself() -> void:
	var c := _course()
	var n := c.count()
	var worst := INF
	for i in range(n):
		for j in range(i + 25, i + n - 25):
			worst = minf(worst, c.samples[i].distance_to(c.samples[j % n]))
	check(worst > c.width * 1.6, "closest non-adjacent stretches %.1f m apart" % worst)


func test_checkpoint_crossing_is_directional() -> void:
	var c := _course()
	var i := c.checkpoint_samples[0]
	var o := c.samples[i]
	var t := c.tangents[i]
	check(c.crossed(0, o - t, o + t), "forward crossing counts")
	check(not c.crossed(0, o + t, o - t), "backward crossing ignored")
	var r := c.right(i)
	check(not c.crossed(0, o - t + r * 20.0, o + t + r * 20.0), "crossing outside the road ignored")


func test_open_span_exists_without_rails() -> void:
	var c := _course()
	check(not c.open_spans.is_empty(), "course has a rail-less stretch")
	check(c.is_open(c.open_spans[0].x), "span start is open")
	check(not c.is_open(c.start_sample), "start straight has rails")
