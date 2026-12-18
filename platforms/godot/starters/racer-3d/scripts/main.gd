extends Node3D
## Hoverloop: a one-lap time trial round a lagoon. Pass the glowing gates in order, keep it on
## the causeway (no rails on the bridge!), R puts you back at the last gate. All gameplay runs in
## _physics_process on physics frames, so a replay of the same keys plays out the same way.

const COURSE_PATH := "res://course/course.json"
const GRID_BACK := 9.0                 # start this far behind the start/finish line
const RESET_LIFT := 0.6
const RESET_PAST_GATE := 11.0          # far enough that the chase camera clears the gate
const FALL_Y := -2.0
const CAM_DIST := 7.5
const CAM_HEIGHT := 3.2
const CAM_LOOK_AHEAD := 5.0

const GATE_NEXT := Color("#ffb347")
const GATE_DONE := Color("#5fd38d")
const GATE_LATER := Color("#e9edf2")

var course: CourseData
var rules: RaceRules
var kart: Kart
var gates: Array[Node3D] = []
var gate_mats: Array[StandardMaterial3D] = []
var frame := 0
var falling := 0
var wall_cooldown := 0
var reset_flash := 0
var prev_pos := Vector3.ZERO
var near_sample := 0
var sfx: Sfx
var cam_pos := Vector3.ZERO

@onready var cam: Camera3D = $Camera
@onready var hud: Hud = $Hud
@onready var track_root: Node3D = $Track


func _ready() -> void:
	add_to_group("gt_observable")
	course = CourseData.load_file(COURSE_PATH)
	if not course.errors.is_empty():
		push_error("course invalid: " + "; ".join(course.errors))
	rules = RaceRules.new(course.checkpoint_samples.size())
	TrackBuilder.build(course, track_root)
	gates = TrackBuilder.gates(course, track_root)
	for g: Node3D in gates:
		var banner := g.find_child("Banner", true, false) as MeshInstance3D
		var m := StandardMaterial3D.new()
		m.emission_enabled = true
		m.emission_energy_multiplier = 0.6
		if banner != null:
			banner.material_override = m
		gate_mats.append(m)
	kart = Kart.new()
	kart.name = "Kart"
	add_child(kart)
	sfx = Sfx.new()
	add_child(sfx)
	_place_on_grid()
	_snap_camera()
	_paint_gates()
	hud.show_title(course.course_name)


func _place_on_grid() -> void:
	var s := course.start_sample
	kart.place(course.samples[s] - course.tangents[s] * GRID_BACK + Vector3.UP * RESET_LIFT, course.yaw_at(s))
	prev_pos = kart.global_position
	near_sample = s


# ------------------------------------------------------------------ game loop

func _physics_process(dt: float) -> void:
	frame += 1
	var throttle := Input.get_action_strength("accelerate")
	var brake := Input.get_action_strength("brake")
	var steer := Input.get_axis("steer_right", "steer_left")
	match rules.phase:
		"title":
			throttle = 0.0
			brake = 0.0
			steer = 0.0
			if Input.is_action_just_pressed("confirm"):
				_start()
		"countdown":
			throttle = 0.0
			brake = 0.0
			steer = 0.0
			var before := rules.countdown_number()
			if rules.tick() == "go":
				sfx.play("go")
			elif rules.countdown_number() != before or frame == 0:
				sfx.play("beep")
		"racing":
			rules.tick()
			if Input.is_action_just_pressed("reset_checkpoint") and falling == 0:
				_reset_to_checkpoint()
		"finished":
			throttle = 0.0
			brake = 1.0
			if Input.is_action_just_pressed("confirm") or Input.is_action_just_pressed("reset_checkpoint"):
				_start()
	if falling > 0:
		throttle = 0.0
		brake = 0.0
		steer = 0.0
	var hit := kart.drive(throttle, brake, steer, dt)
	wall_cooldown = maxi(0, wall_cooldown - 1)
	if hit and rules.phase == "racing" and wall_cooldown == 0:
		wall_cooldown = 30
		rules.note_wall()
		sfx.play("bump")
		hud.flash("BUMP", Color("#ff6b6b"))
	near_sample = course.nearest(kart.global_position, near_sample)
	if rules.phase == "racing" and falling == 0:
		var k := rules.next_cp
		if k < course.checkpoint_samples.size() and course.crossed(k, prev_pos, kart.global_position):
			var res := rules.pass_checkpoint(k)
			if res == "finish":
				sfx.play("finish")
				hud.show_finish(rules)
			elif res == "cp":
				sfx.play("checkpoint")
				hud.flash("CHECKPOINT %d/%d" % [rules.next_cp, rules.checkpoints_total - 1], GATE_DONE)
			_paint_gates()
	# off the causeway into the lagoon
	if kart.global_position.y < FALL_Y and falling == 0 and rules.phase == "racing":
		falling = RaceRules.FALL_RESET_FRAMES
		sfx.play("splash")
		hud.flash("SPLASH!", Color("#62c6ff"))
	if falling > 0:
		falling -= 1
		if falling == 0:
			_reset_to_checkpoint()
	prev_pos = kart.global_position
	kart.animate(frame)
	sfx.engine(kart.speed / Kart.MAX_SPEED, rules.phase == "racing" or rules.phase == "countdown")
	_update_camera()
	reset_flash = maxi(0, reset_flash - 1)
	hud.update_bar(rules, kart.speed, frame, reset_flash)


func _start() -> void:
	rules.start_countdown()
	falling = 0
	_place_on_grid()
	_snap_camera()
	_paint_gates()
	hud.hide_panel()
	sfx.play("beep")


## Back on the road just past the last gate (RESET_PAST_GATE m) passed (or the grid), facing along the course.
func _reset_to_checkpoint() -> void:
	rules.note_reset()
	falling = 0
	reset_flash = 30
	if rules.last_cp < 0:
		_place_on_grid()
	else:
		var i := course.checkpoint_samples[rules.last_cp]
		kart.place(course.samples[i] + course.tangents[i] * RESET_PAST_GATE + Vector3.UP * RESET_LIFT, course.yaw_at(i))
		prev_pos = kart.global_position
		near_sample = i
	_snap_camera()
	sfx.play("reset")


func _paint_gates() -> void:
	for k in range(gate_mats.size()):
		var c := GATE_LATER
		if rules.phase != "title" and k < rules.next_cp:
			c = GATE_DONE
		elif k == rules.next_cp:
			c = GATE_NEXT
		gate_mats[k].albedo_color = c
		gate_mats[k].emission = c
		gate_mats[k].emission_energy_multiplier = 1.4 if k == rules.next_cp else 0.25


func _snap_camera() -> void:
	var fwd := -kart.global_transform.basis.z
	cam_pos = kart.global_position - fwd * CAM_DIST + Vector3.UP * CAM_HEIGHT
	cam.global_position = cam_pos
	cam.look_at(kart.global_position + fwd * CAM_LOOK_AHEAD + Vector3.UP * 0.8)


func _update_camera() -> void:
	var fwd := -kart.global_transform.basis.z
	var want := kart.global_position - fwd * (CAM_DIST + kart.speed * 0.06) + Vector3.UP * CAM_HEIGHT
	var look := kart.global_position + fwd * CAM_LOOK_AHEAD + Vector3.UP * 0.8
	if falling > 0:
		want = cam_pos
	elif rules.phase == "finished":
		# hero shot from ahead of the kart, away from the finish gate behind it
		var side := sin(frame * 0.01) * 3.0
		want = kart.global_position + fwd * 8.0 + kart.global_transform.basis.x * side + Vector3.UP * 2.6
		look = kart.global_position + Vector3.UP * 0.6
	cam_pos = cam_pos.lerp(want, 0.14)
	# keep the camera over the road so it never swings through gate pillars or barriers
	var ci := course.nearest(cam_pos, near_sample, 40)
	var lat := course.lateral(cam_pos, ci)
	var limit := course.width * 0.5 - 1.0
	if absf(lat) > limit:
		cam_pos -= course.right(ci) * (lat - clampf(lat, -limit, limit))
	cam.global_position = cam_pos
	cam.look_at(look)
	cam.fov = 70.0 + kart.speed * 0.25


# ------------------------------------------------------------------ read-only test hook

## Snapshot for the test driver. Values only; nothing here may change game state.
func gt_state() -> Dictionary:
	var p := kart.global_position
	return {
		"phase": rules.phase,
		"next_cp": rules.next_cp,
		"checkpoints": rules.checkpoints_total,
		"race_frames": rules.race_frames,
		"finish_frames": rules.finish_frames,
		"resets": rules.resets,
		"wall_hits": rules.wall_hits,
		"attempts": rules.attempts,
		"falling": falling > 0,
		"speed": snappedf(kart.speed, 0.001),
		"x": snappedf(p.x, 0.001),
		"y": snappedf(p.y, 0.001),
		"z": snappedf(p.z, 0.001),
		"yaw": snappedf(kart.heading, 0.0001),
		"sample": near_sample,
		"lateral": snappedf(course.lateral(p, near_sample), 0.001),
	}
