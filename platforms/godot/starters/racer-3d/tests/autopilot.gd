extends RefCounted
## Closed-loop input policy for `auto` lines in test plans. Pure pursuit on the course centerline
## using only the driver's state snapshot and course.json; answers which keys to hold.
## `kit record` turns a plan into a fixed, frame-exact replay of those key presses.
##
## Goals:
##   auto race within N           drive until the finish
##   auto gate K within N         drive until next_cp > K (gate K passed)
##   auto wall within N           swerve into the barrier until wall_hits goes up
##   auto fall within N           drive to the rail-less bridge and off its edge until a reset

var course: CourseData = CourseData.load_file("res://course/course.json")
var _start_walls := -1
var _start_resets := -1


func step(args: PackedStringArray, s: Dictionary) -> Dictionary:
	var goal := args[0]
	if _start_walls < 0:
		_start_walls = int(s["wall_hits"])
		_start_resets = int(s["resets"])
	var done := false
	var keys := PackedStringArray()
	match goal:
		"race":
			done = s["phase"] == "finished"
			keys = _pursue(s, 0.0)
		"gate":
			done = int(s["next_cp"]) > int(args[1]) or s["phase"] == "finished"
			keys = _pursue(s, 0.0)
		"wall":
			done = int(s["wall_hits"]) > _start_walls
			keys = _pursue(s, course.width * 0.5 + 3.0)
		"fall":
			done = int(s["resets"]) > _start_resets
			var i := int(s["sample"])
			var span := course.open_spans[0]
			var in_reach := wrapi(span.x - i, 0, course.count()) < 30 or course.is_open(i)
			keys = _pursue(s, course.width * 0.5 + 4.0 if in_reach else 0.0)
			if bool(s["falling"]):
				keys = PackedStringArray()
		_:
			push_error("autopilot: unknown goal " + goal)
			done = true
	if done:
		_start_walls = -1
		_start_resets = -1
		keys = PackedStringArray()
	return {"keys": keys, "done": done}


## Steer toward a point ahead on the line `offset` metres right of the centerline.
func _pursue(s: Dictionary, offset: float) -> PackedStringArray:
	var keys := PackedStringArray()
	if s["phase"] != "racing":
		return keys
	var pos := Vector3(float(s["x"]), 0.0, float(s["z"]))
	var speed := float(s["speed"])
	var i := int(s["sample"])
	var ahead := 4 + int(speed * 0.33)
	var j := wrapi(i + ahead, 0, course.count())
	var target := course.samples[j] + course.right(j) * offset
	var yaw := float(s["yaw"])
	var fwd := Vector3(-sin(yaw), 0.0, -cos(yaw))
	var to := (target - pos).normalized()
	var err := fwd.signed_angle_to(to, Vector3.UP)   # > 0: target is to the left
	if err > 0.035:
		keys.append("Left")
	elif err < -0.035:
		keys.append("Right")
	# slow for bends: compare tangents a little further ahead
	var k := wrapi(i + 14 + int(speed * 0.4), 0, course.count())
	var bend := absf(course.tangents[i].signed_angle_to(course.tangents[k], Vector3.UP))
	var target_speed := clampf(28.0 - bend * 22.0, 13.0, 28.0)
	if offset != 0.0:
		target_speed = 18.0
	if speed > target_speed + 2.0:
		keys.append("Down")
	elif speed < target_speed:
		keys.append("Up")
	return keys
