class_name TrackBuilder
extends RefCounted
## Builds the visible track, its collision and the scenery from CourseData.

const ROAD_Y := 0.0
const CAUSEWAY_DEPTH := 3.2
const BARRIER_H := 1.0
const BARRIER_OFFSET := 0.25
const CURB_W := 0.9
const GATE_SCENE := "res://assets/gate.gltf"

const COL_ROAD := Color("#3a3f4b")
const COL_DASH := Color("#e8e4d8")
const COL_CURB_A := Color("#d9534f")
const COL_CURB_B := Color("#f2efe6")
const COL_SIDE := Color("#c8b27a")
const COL_BARRIER_A := Color("#2f6fd6")
const COL_BARRIER_B := Color("#e8ecf2")


static func build(course: CourseData, parent: Node3D) -> Array[Node3D]:
	var road := SurfaceTool.new()
	road.begin(Mesh.PRIMITIVE_TRIANGLES)
	var walls := SurfaceTool.new()
	walls.begin(Mesh.PRIMITIVE_TRIANGLES)
	var floor_faces := PackedVector3Array()
	var wall_faces := PackedVector3Array()
	var n := course.count()
	var hw := course.width * 0.5
	for i in range(n):
		var j := (i + 1) % n
		var a := course.samples[i]
		var b := course.samples[j]
		var ra := course.right(i)
		var rb := course.right(j)
		# road surface
		_quad(road, a - ra * hw, b - rb * hw, b + rb * hw, a + ra * hw, Vector3.UP, COL_ROAD)
		floor_faces.append_array(PackedVector3Array([a - ra * hw, b - rb * hw, b + rb * hw, a - ra * hw, b + rb * hw, a + ra * hw]))
		# centre dashes and curbs (slightly raised to avoid z-fighting)
		var up := Vector3.UP * 0.015
		if i % 2 == 0:
			_quad(road, a - ra * 0.15 + up, b - rb * 0.15 + up, b + rb * 0.15 + up, a + ra * 0.15 + up, Vector3.UP, COL_DASH)
		var curb := COL_CURB_A if (i / 2) % 2 == 0 else COL_CURB_B
		for side: float in [-1.0, 1.0]:
			var ia := a + ra * side * (hw - CURB_W) + up
			var oa := a + ra * side * hw + up
			var ib := b + rb * side * (hw - CURB_W) + up
			var ob := b + rb * side * hw + up
			_quad(road, ia, ib, ob, oa, Vector3.UP, curb)
			# causeway side down to the water
			var down := Vector3.DOWN * CAUSEWAY_DEPTH
			_quad(road, a + ra * side * hw, b + rb * side * hw, b + rb * side * hw + down, a + ra * side * hw + down, ra * side, COL_SIDE)
			# barrier wall unless this span is open
			if course.is_open(i):
				continue
			var off := hw + BARRIER_OFFSET
			var wa := a + ra * side * off
			var wb := b + rb * side * off
			var h := Vector3.UP * BARRIER_H
			var bc := COL_BARRIER_A if (i / 3) % 2 == 0 else COL_BARRIER_B
			_quad(walls, wa, wb, wb + h, wa + h, -ra * side, bc)
			_quad(walls, wa + h, wb + h, wb + h + ra * side * 0.3, wa + h + ra * side * 0.3, Vector3.UP, bc.darkened(0.2))
			wall_faces.append_array(PackedVector3Array([wa, wb, wb + h, wa, wb + h, wa + h]))
	# start/finish checker across the road
	var s := course.start_sample
	var o := course.samples[s]
	var t := course.tangents[s]
	var r := course.right(s)
	for k in range(12):
		for row in range(2):
			var c := Color.WHITE if (k + row) % 2 == 0 else Color("#15171c")
			var p0 := o - r * hw + r * (course.width / 12.0) * k + t * (row * 1.0 - 1.0) + Vector3.UP * 0.02
			_quad(road, p0, p0 + t, p0 + t + r * (course.width / 12.0), p0 + r * (course.width / 12.0), Vector3.UP, c)
	var made: Array[Node3D] = []
	made.append(_mesh_node("Road", road, parent))
	made.append(_mesh_node("Barriers", walls, parent))
	var body := StaticBody3D.new()
	body.name = "TrackCollision"
	parent.add_child(body)
	var fcs := CollisionShape3D.new()
	var fshape := ConcavePolygonShape3D.new()
	fshape.set_faces(floor_faces)
	fshape.backface_collision = true
	fcs.shape = fshape
	body.add_child(fcs)
	var wcs := CollisionShape3D.new()
	var wshape := ConcavePolygonShape3D.new()
	wshape.set_faces(wall_faces)
	wshape.backface_collision = true
	wcs.shape = wshape
	body.add_child(wcs)
	_water(parent)
	_scenery(course, parent)
	return made


static func gates(course: CourseData, parent: Node3D) -> Array[Node3D]:
	var scene: PackedScene = load(GATE_SCENE)
	var out: Array[Node3D] = []
	for k in range(course.checkpoint_samples.size()):
		var i := course.checkpoint_samples[k]
		var g: Node3D = scene.instantiate()
		g.name = "Gate%d" % k
		parent.add_child(g)
		g.position = course.samples[i]
		# gate spans its local X and is driven through along local Z
		g.rotation = Vector3(0, course.yaw_at(i), 0)
		var shape_body := StaticBody3D.new()
		for side: float in [-1.0, 1.0]:
			var cs := CollisionShape3D.new()
			var box := BoxShape3D.new()
			box.size = Vector3(0.7, 4.6, 0.7)
			cs.shape = box
			cs.position = Vector3(side * (course.width * 0.5 + 0.35), 2.3, 0)
			shape_body.add_child(cs)
		g.add_child(shape_body)
		out.append(g)
	return out


static func _quad(st: SurfaceTool, a: Vector3, b: Vector3, c: Vector3, d: Vector3, normal: Vector3, color: Color) -> void:
	for v: Vector3 in [a, b, c, a, c, d]:
		st.set_normal(normal)
		st.set_color(color)
		st.add_vertex(v)


static func _mesh_node(node_name: String, st: SurfaceTool, parent: Node3D) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.name = node_name
	mi.mesh = st.commit()
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.roughness = 0.85
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mi.material_override = mat
	parent.add_child(mi)
	return mi


static func _water(parent: Node3D) -> void:
	var w := MeshInstance3D.new()
	w.name = "Lagoon"
	var pm := PlaneMesh.new()
	pm.size = Vector2(900, 900)
	w.mesh = pm
	w.position = Vector3(50, -CAUSEWAY_DEPTH + 0.4, -40)
	var m := StandardMaterial3D.new()
	m.albedo_color = Color("#1f6f99")
	m.metallic = 0.0
	m.roughness = 0.55
	w.material_override = m
	parent.add_child(w)


## Sandy islets with low-poly palms, placed by a seeded RNG away from the road.
static func _scenery(course: CourseData, parent: Node3D) -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = course.seed_value
	var sand := StandardMaterial3D.new()
	sand.albedo_color = Color("#e3cf94")
	sand.roughness = 1.0
	var trunk := StandardMaterial3D.new()
	trunk.albedo_color = Color("#8a5a3b")
	var leaf := StandardMaterial3D.new()
	leaf.albedo_color = Color("#2f9e58")
	var placed := 0
	var tries := 0
	while placed < 26 and tries < 400:
		tries += 1
		var p := Vector3(rng.randf_range(-70, 180), 0, rng.randf_range(-190, 110))
		var i := course.nearest(p)
		if course.samples[i].distance_to(p) < course.width + 10.0:
			continue
		placed += 1
		var isle := MeshInstance3D.new()
		var cm := CylinderMesh.new()
		var rad := rng.randf_range(4.0, 9.0)
		cm.top_radius = rad
		cm.bottom_radius = rad + 1.5
		cm.height = 1.2
		isle.mesh = cm
		isle.material_override = sand
		isle.position = p + Vector3(0, -CAUSEWAY_DEPTH + 0.6, 0)
		parent.add_child(isle)
		for k in range(rng.randi_range(1, 3)):
			var tp := isle.position + Vector3(rng.randf_range(-rad * 0.5, rad * 0.5), 0.6, rng.randf_range(-rad * 0.5, rad * 0.5))
			var tr := MeshInstance3D.new()
			var tm := CylinderMesh.new()
			tm.top_radius = 0.18
			tm.bottom_radius = 0.3
			var th := rng.randf_range(3.5, 6.0)
			tm.height = th
			tr.mesh = tm
			tr.material_override = trunk
			tr.position = tp + Vector3(0, th * 0.5, 0)
			parent.add_child(tr)
			var top := MeshInstance3D.new()
			var lm := CylinderMesh.new()
			lm.top_radius = 0.0
			lm.bottom_radius = rng.randf_range(1.6, 2.4)
			lm.height = 1.6
			top.mesh = lm
			top.material_override = leaf
			top.position = tp + Vector3(0, th + 0.4, 0)
			parent.add_child(top)
