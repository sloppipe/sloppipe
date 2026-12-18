class_name DeliveryRules
extends RefCounted
## Pure game rules for the delivery loop: timer, parcels, scoring, win/fail. No nodes, no input,
## counted in physics frames (60 per second) so it is deterministic and headless-testable.

const FPS := 60
const TIME_LIMIT_FRAMES := 45 * FPS
const PARCELS_TO_WIN := 5
const BASE_POINTS := 100
const SPEED_BONUS_MAX := 100        # full bonus for an instant delivery, decays to 0
const SPEED_BONUS_FRAMES := 10 * FPS
const TIME_BONUS_PER_SECOND := 10

var phase := "title"                # title | playing | won | failed
var time_left := TIME_LIMIT_FRAMES
var delivered := 0
var score := 0
var carrying := -1                  # door id of the parcel in hand, -1 = empty-handed
var frames := 0
var hits := 0
var wrong_doors := 0
var attempts := 0
var seed_base := 1
var order: Array[int] = []

var _doors: Array[int] = []
var _picked_at := 0
var _rng := RandomNumberGenerator.new()


func _init(door_ids: Array[int], seed_value: int = 1) -> void:
	_doors = door_ids.duplicate()
	seed_base = seed_value


func start() -> void:
	attempts += 1
	phase = "playing"
	time_left = TIME_LIMIT_FRAMES
	delivered = 0
	score = 0
	carrying = -1
	frames = 0
	hits = 0
	wrong_doors = 0
	_rng.seed = seed_base * 1000003 + attempts
	order = []
	var last := -1
	while order.size() < PARCELS_TO_WIN:
		var pick: int = _doors[_rng.randi_range(0, _doors.size() - 1)]
		if pick != last or _doors.size() == 1:
			order.append(pick)
			last = pick


## One physics frame of play.
func tick() -> void:
	if phase != "playing":
		return
	frames += 1
	time_left -= 1
	if time_left <= 0:
		time_left = 0
		phase = "failed"
		carrying = -1


## Door the next parcel is for (also the one a dropped parcel goes back to).
func next_door() -> int:
	return order[delivered] if delivered < order.size() else -1


func pick_up() -> bool:
	if phase != "playing" or carrying >= 0:
		return false
	carrying = next_door()
	_picked_at = frames
	return true


## Returns points scored (> 0), 0 when there is nothing to deliver, -1 for the wrong door.
func deliver(door: int) -> int:
	if phase != "playing" or carrying < 0:
		return 0
	if door != carrying:
		wrong_doors += 1
		return -1
	var age := frames - _picked_at
	var bonus := maxi(0, int(SPEED_BONUS_MAX * (1.0 - float(age) / SPEED_BONUS_FRAMES)))
	var pts := BASE_POINTS + bonus
	score += pts
	delivered += 1
	carrying = -1
	if delivered >= PARCELS_TO_WIN:
		phase = "won"
		score += time_bonus()
	return pts


func time_bonus() -> int:
	return (time_left / FPS) * TIME_BONUS_PER_SECOND


## A car hit drops the parcel (it returns to the depot). Returns true if a parcel was dropped.
func hit() -> bool:
	if phase != "playing":
		return false
	hits += 1
	var dropped := carrying >= 0
	carrying = -1
	return dropped


## 0-3 stars for the result screen.
func stars() -> int:
	if phase != "won":
		return 0
	var secs := time_left / FPS
	return 3 if secs >= 15 else (2 if secs >= 7 else 1)
