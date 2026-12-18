class_name Kart
extends CharacterBody3D
## Kinematic hover-kart: arcade speed model + yaw steering, moved with move_and_slide so the
## physics engine handles road, barriers and gate pillars. Visual body is built in code.

const MAX_SPEED := 30.0            # m/s (~108 km/h)
const ACCEL := 16.0
const BRAKE := 34.0
const REVERSE_MAX := 8.0
const DRAG := 0.08                 # per second, proportional
const ROLL_FRICTION := 2.0         # m/s^2 when coasting
const STEER_RATE := 2.1            # rad/s at speed
const STEER_FULL_SPEED := 7.0      # below this, steering scales down
const GRAVITY := 24.0
const WALL_SPEED_KEEP := 0.55

var speed := 0.0
var heading := 0.0
var steer_visual := 0.0
var hit_wall := false              # set for the frame a barrier was struck
var _body: Node3D


func _ready() -> void:
	floor_snap_length = 0.6
	floor_max_angle = deg_to_rad(40.0)
	safe_margin = 0.02
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(1.7, 0.7, 2.7)
	shape.shape = box
	shape.position = Vector3(0, 0.35, 0)
	add_child(shape)
	_body = _build_body()
	add_child(_body)


## Pure speed model (also used by the logic tests): one step of throttle/brake/drag.
static func step_speed(v: float, throttle: float, brake: float, dt: float) -> float:
	if throttle > 0.0:
		v += ACCEL * throttle * dt * (1.0 - pow(clampf(v / MAX_SPEED, 0.0, 1.0), 2.0)) + (BRAKE * dt if v < 0.0 else 0.0)
	if brake > 0.0:
		if v > 0.0:
			v = maxf(0.0, v - BRAKE * brake * dt)
		else:
			v = maxf(-REVERSE_MAX, v - ACCEL * 0.6 * brake * dt)
	if throttle == 0.0 and brake == 0.0:
		v -= signf(v) * minf(absf(v), ROLL_FRICTION * dt)
	v -= v * DRAG * dt
	return clampf(v, -REVERSE_MAX, MAX_SPEED)


## One physics step with the player's input. Returns true when a barrier was hit this frame.
func drive(throttle: float, brake: float, steer: float, dt: float) -> bool:
	speed = step_speed(speed, throttle, brake, dt)
	var grip := clampf(absf(speed) / STEER_FULL_SPEED, 0.0, 1.0)
	heading += steer * STEER_RATE * grip * signf(speed) * dt
	rotation = Vector3(0, heading, 0)
	var fwd := -global_transform.basis.z
	var vy := velocity.y
	if is_on_floor():
		vy = -0.5
	else:
		vy -= GRAVITY * dt
	velocity = Vector3(fwd.x * speed, vy, fwd.z * speed)
	move_and_slide()
	hit_wall = false
	for i in range(get_slide_collision_count()):
		var n := get_slide_collision(i).get_normal()
		if absf(n.y) < 0.5 and fwd.dot(n) < -0.2 and absf(speed) > 3.0:
			hit_wall = true
	if hit_wall:
		speed *= WALL_SPEED_KEEP
	steer_visual = lerpf(steer_visual, steer * grip, 0.15)
	return hit_wall


## Put the kart at rest on a spot (checkpoint reset, retry). Game logic, not a test hook.
func place(pos: Vector3, yaw: float) -> void:
	global_position = pos
	heading = yaw
	rotation = Vector3(0, yaw, 0)
	velocity = Vector3.ZERO
	speed = 0.0


func animate(frame: int) -> void:
	_body.position.y = 0.42 + sin(frame * 0.12) * 0.05
	_body.rotation = Vector3(-speed * 0.002, 0, -steer_visual * 0.22)


func _build_body() -> Node3D:
	var root := Node3D.new()
	root.name = "Body"
	var teal := _mat(Color("#1fb5a8"), 0.25, 0.35)
	var dark := _mat(Color("#1d2430"), 0.4, 0.6)
	var glow := _mat(Color("#ff9e3d"), 0.0, 0.5, Color("#ff7b1c"), 2.2)
	var hull := MeshInstance3D.new()
	var hb := BoxMesh.new()
	hb.size = Vector3(1.5, 0.32, 2.5)
	hull.mesh = hb
	hull.material_override = teal
	root.add_child(hull)
	var nose := MeshInstance3D.new()
	var pr := PrismMesh.new()
	pr.size = Vector3(1.5, 0.32, 0.7)
	nose.mesh = pr
	nose.rotation_degrees = Vector3(-90, 0, 0)
	nose.position = Vector3(0, 0, -1.6)
	nose.material_override = teal
	root.add_child(nose)
	var seat := MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = 0.42
	sm.height = 0.6
	seat.mesh = sm
	seat.position = Vector3(0, 0.3, 0.25)
	seat.material_override = dark
	root.add_child(seat)
	for side: float in [-1.0, 1.0]:
		var pod := MeshInstance3D.new()
		var cm := CylinderMesh.new()
		cm.top_radius = 0.24
		cm.bottom_radius = 0.24
		cm.height = 2.3
		pod.mesh = cm
		pod.rotation_degrees = Vector3(90, 0, 0)
		pod.position = Vector3(0.88 * side, -0.05, 0.1)
		pod.material_override = dark
		root.add_child(pod)
		var jet := MeshInstance3D.new()
		var js := SphereMesh.new()
		js.radius = 0.2
		js.height = 0.4
		jet.mesh = js
		jet.position = Vector3(0.88 * side, -0.05, 1.27)
		jet.material_override = glow
		root.add_child(jet)
	var fin := MeshInstance3D.new()
	var fb := BoxMesh.new()
	fb.size = Vector3(0.08, 0.5, 0.6)
	fin.mesh = fb
	fin.position = Vector3(0, 0.38, 1.0)
	fin.material_override = glow
	root.add_child(fin)
	return root


static func _mat(c: Color, metal: float, rough: float, emit: Color = Color.BLACK, energy: float = 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.metallic = metal
	m.roughness = rough
	if energy > 0.0:
		m.emission_enabled = true
		m.emission = emit
		m.emission_energy_multiplier = energy
	return m
