class_name CourseData
extends RefCounted
## A closed course from course/course.json: Catmull-Rom smoothed centerline on the ground plane
## (x, z in metres; y = 0 is the road surface), checkpoints, and spans without barriers.

var course_name := ""
var width := 12.0
var samples: PackedVector3Array = PackedVector3Array()   # centerline, closed (last joins first)
var tangents: PackedVector3Array = PackedVector3Array()  # unit, along the driving direction
var open_spans: Array[Vector2i] = []                      # sample index ranges with no barriers
var checkpoint_samples: Array[int] = []                   # in passing order; last one is the finish
var start_sample := 0
var seed_value := 1
var errors: PackedStringArray = PackedStringArray()
var per_segment := 12


static func load_file(path: String) -> CourseData:
	var c := CourseData.new()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		c.errors.append("cannot open " + path)
		return c
	var data: Variant = JSON.parse_string(f.get_as_text())
	if typeof(data) != TYPE_DICTIONARY:
		c.errors.append("course is not a JSON object")
		return c
	c.build(data)
	return c


func build(d: Dictionary) -> void:
	course_name = str(d.get("name", "Course"))
	width = float(d.get("width", 12.0))
	per_segment = int(d.get("samples_per_segment", 12))
	seed_value = int(d.get("seed", 1))
	var pts: Array[Vector3] = []
	for p: Variant in d.get("points", []):
		var a: Array = p
		pts.append(Vector3(float(a[0]), 0.0, float(a[1])))
	var n := pts.size()
	if n < 4:
		errors.append("need at least 4 points")
		return
	samples = PackedVector3Array()
	for i in range(n):
		var p0 := pts[(i - 1 + n) % n]
		var p1 := pts[i]
		var p2 := pts[(i + 1) % n]
		var p3 := pts[(i + 2) % n]
		for s in range(per_segment):
			var t := float(s) / per_segment
			samples.append(_catmull(p0, p1, p2, p3, t))
	var m := samples.size()
	tangents = PackedVector3Array()
	tangents.resize(m)
	for i in range(m):
		tangents[i] = (samples[(i + 1) % m] - samples[(i - 1 + m) % m]).normalized()
	start_sample = int(d.get("start", 0)) * per_segment
	checkpoint_samples = []
	for cp: Variant in d.get("checkpoints", []):
		var ci := int(cp)
		if ci < 0 or ci >= n:
			errors.append("checkpoint %d out of range" % ci)
		checkpoint_samples.append((ci % n) * per_segment)
	if checkpoint_samples.size() < 2:
		errors.append("need at least 2 checkpoints")
	elif checkpoint_samples[-1] != start_sample:
		errors.append("last checkpoint must be the start/finish point")
	open_spans = []
	for span: Variant in d.get("open", []):
		var a: Array = span
		open_spans.append(Vector2i(int(a[0]) * per_segment, int(a[1]) * per_segment))


static func _catmull(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, t: float) -> Vector3:
	var t2 := t * t
	var t3 := t2 * t
	return 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)


func count() -> int:
	return samples.size()


## Unit vector pointing to the driver's right at sample i (y up, so right = tangent x up).
func right(i: int) -> Vector3:
	return tangents[wrapi(i, 0, count())].cross(Vector3.UP).normalized()


func length() -> float:
	var total := 0.0
	for i in range(count()):
		total += samples[i].distance_to(samples[(i + 1) % count()])
	return total


func is_open(i: int) -> bool:
	var w := wrapi(i, 0, count())
	for span: Vector2i in open_spans:
		if w >= span.x and w < span.y:
			return true
	return false


## Index of the centerline sample nearest to a world position (xz).
func nearest(p: Vector3, hint: int = -1, window: int = 30) -> int:
	var best := 0
	var best_d := INF
	var from := 0
	var to := count()
	if hint >= 0:
		from = hint - window
		to = hint + window
	for k in range(from, to):
		var i := wrapi(k, 0, count())
		var q := samples[i]
		var d := (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z)
		if d < best_d:
			best_d = d
			best = i
	return best


## Signed lateral offset from the centerline (positive = right of the driving direction).
func lateral(p: Vector3, i: int) -> float:
	var q := samples[wrapi(i, 0, count())]
	return Vector3(p.x - q.x, 0.0, p.z - q.z).dot(right(i))


## Did the segment prev -> now cross checkpoint k forwards, inside the road?
func crossed(k: int, prev: Vector3, now: Vector3) -> bool:
	var i := checkpoint_samples[k]
	var o := samples[i]
	var t := tangents[i]
	var a := Vector3(prev.x - o.x, 0.0, prev.z - o.z).dot(t)
	var b := Vector3(now.x - o.x, 0.0, now.z - o.z).dot(t)
	if not (a < 0.0 and b >= 0.0):
		return false
	return absf(lateral(now, i)) <= width * 0.5 + 1.5


## Yaw (rotation.y) that faces along the tangent at sample i (Godot forward is -Z).
func yaw_at(i: int) -> float:
	var t := tangents[wrapi(i, 0, count())]
	return atan2(-t.x, -t.z)
