class_name RaceRules
extends RefCounted
## Pure race rules: countdown, ordered checkpoints, timing, resets, finish. Counted in physics
## frames (60 per second); no nodes, so it is deterministic and headless-testable.

const FPS := 60
const COUNTDOWN_FRAMES := 3 * FPS
const FALL_RESET_FRAMES := 40       # time spent "in the lagoon" before the kart is put back

var phase := "title"                # title | countdown | racing | finished
var checkpoints_total := 0
var next_cp := 0                    # index of the checkpoint to pass next
var countdown := 0
var race_frames := 0
var finish_frames := 0
var best_frames := 0                # best finish this session (0 = none yet)
var resets := 0
var wall_hits := 0
var attempts := 0
var last_cp := -1                   # last checkpoint passed (-1 = the start grid)


func _init(total: int) -> void:
	checkpoints_total = total


func start_countdown() -> void:
	attempts += 1
	phase = "countdown"
	countdown = COUNTDOWN_FRAMES
	next_cp = 0
	last_cp = -1
	race_frames = 0
	finish_frames = 0
	resets = 0
	wall_hits = 0


## One physics frame. Returns "go" on the frame the race starts, else "".
func tick() -> String:
	match phase:
		"countdown":
			countdown -= 1
			if countdown <= 0:
				phase = "racing"
				return "go"
		"racing":
			race_frames += 1
	return ""


## Seconds left on the countdown display (3, 2, 1), 0 once racing.
func countdown_number() -> int:
	return ceili(countdown / float(FPS)) if phase == "countdown" else 0


## The kart crossed checkpoint k (forwards). Only the expected one counts.
## Returns "cp", "finish" or "" (ignored).
func pass_checkpoint(k: int) -> String:
	if phase != "racing" or k != next_cp:
		return ""
	last_cp = k
	next_cp += 1
	if next_cp >= checkpoints_total:
		phase = "finished"
		finish_frames = race_frames
		if best_frames == 0 or finish_frames < best_frames:
			best_frames = finish_frames
		return "finish"
	return "cp"


func note_reset() -> void:
	if phase == "racing":
		resets += 1


func note_wall() -> void:
	if phase == "racing":
		wall_hits += 1


static func format_time(frames: int) -> String:
	var cs := int(round(frames * 100.0 / FPS))
	return "%d:%02d.%02d" % [cs / 6000, (cs / 100) % 60, cs % 100]
