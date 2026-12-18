class_name Tuning
extends RefCounted
## Every movement and timing number, by name. Defaults live here; `data/tuning.json` overrides
## them (an unknown key is an error, so a typo never silently does nothing). Units: pixels and
## physics frames at 60 per second. Tiles are 24 px.

const TILE := 24

# running
var run_speed := 3.0              # px/frame top speed
var ground_accel := 0.45          # px/frame^2 toward the stick
var ground_decel := 0.6           # px/frame^2 with no input
var air_accel := 0.3
var air_decel := 0.12
# jumping
var jump_velocity := -8.0         # take-off speed (up is negative)
var gravity_rise := 0.42          # while rising with jump held: long, floaty rise
var gravity_fall := 0.85          # otherwise: snappy fall, short hops
var jump_cut_velocity := -3.0     # releasing jump while rising faster than this clamps to it
var max_fall := 9.0               # below the tile size, so nothing tunnels
var coyote_frames := 6            # a jump still works this many frames after walking off a ledge
var jump_buffer_frames := 6       # a press this many frames before landing jumps on landing
# dash (unlocked by the dash gem)
var dash_speed := 7.5
var dash_frames := 12
var dash_cooldown_frames := 18
# enemies and death
var stomp_bounce := -6.0          # bounce after a stomp
var stomp_bounce_held := -8.6     # bounce when jump is held during the stomp
var respawn_frames := 32          # the death beat before respawning at the checkpoint
var shard_bonus_frames := 60      # each clock shard takes this much off the level time
# world
var mover_speed := 1.2            # moving platforms, px/frame
var mover_wait_frames := 30       # pause at each end of the track
var icicle_trigger_tiles := 1.4   # an icicle shakes when you pass within this many tiles below it
var icicle_shake_frames := 22
var icicle_gravity := 0.5
var icicle_max_fall := 10.0
var pit_margin := 24.0            # fall this far below the level to die
# body
var body_w := 14.0
var body_h := 20.0

var errors: PackedStringArray = PackedStringArray()


static func load_file(path: String) -> Tuning:
	var t := Tuning.new()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		t.errors.append("cannot open " + path)
		return t
	t.apply(JSON.parse_string(f.get_as_text()))
	return t


func apply(data: Variant) -> void:
	if typeof(data) != TYPE_DICTIONARY:
		errors.append("tuning must be a JSON object")
		return
	var known: Dictionary = {}
	for p: Dictionary in get_property_list():
		if int(p["usage"]) & PROPERTY_USAGE_SCRIPT_VARIABLE and p["name"] != "errors":
			known[p["name"]] = int(p["type"])
	for key: String in (data as Dictionary).keys():
		if key.begins_with("_"):
			continue   # "_comment" style notes
		if not known.has(key):
			errors.append("unknown tuning key '%s'" % key)
			continue
		var v: Variant = data[key]
		if typeof(v) != TYPE_FLOAT and typeof(v) != TYPE_INT:
			errors.append("tuning '%s' must be a number" % key)
			continue
		set(key, int(v) if int(known[key]) == TYPE_INT else float(v))


## Highest a full-hold jump rises (px), from the numbers above.
func full_jump_height() -> float:
	return jump_velocity * jump_velocity / (2.0 * gravity_rise)
