extends GtTestCase
## The imported glTF gate (art/make_gate.py -> assets/gate.gltf): scale, orientation, origin,
## node names and materials as the game expects them.


func _aabb_of(n: Node, xf: Transform3D, acc: Array[AABB]) -> void:
	var t := xf
	if n is Node3D:
		t = xf * (n as Node3D).transform
	if n is MeshInstance3D and (n as MeshInstance3D).mesh != null:
		var box := t * (n as MeshInstance3D).mesh.get_aabb()
		acc[0] = box if acc[0].size == Vector3.ZERO else acc[0].merge(box)
	for c: Node in n.get_children():
		_aabb_of(c, t, acc)


func test_gate_dimensions_and_orientation() -> void:
	var scene: PackedScene = load("res://assets/gate.gltf")
	check(scene != null, "gate imports")
	if scene == null:
		return
	var g: Node3D = scene.instantiate()
	var acc: Array[AABB] = [AABB()]
	_aabb_of(g, Transform3D.IDENTITY, acc)
	var box := acc[0]
	var width := CourseData.load_file("res://course/course.json").width
	check_near(box.position.y, 0.0, 0.01, "base sits on the road (y=0)")
	check(box.size.x > width + 1.0 and box.size.x < width + 4.0, "spans the road on X: %.2f m" % box.size.x)
	check(box.size.y > 4.0 and box.size.y < 6.5, "about 5 m tall: %.2f" % box.size.y)
	check(box.size.z < 1.0, "thin along Z (driven through): %.2f" % box.size.z)
	check_near(box.get_center().x, 0.0, 0.01, "centred on X")
	check(g.find_child("Banner", true, false) is MeshInstance3D, "Banner node present")
	check(g.find_child("PillarL", true, false) is MeshInstance3D, "PillarL node present")
	var lamp := g.find_child("LampL", true, false) as MeshInstance3D
	var mat := lamp.get_active_material(0) as StandardMaterial3D if lamp != null else null
	check(mat != null and mat.emission_enabled, "lamp material is emissive")
	g.free()
