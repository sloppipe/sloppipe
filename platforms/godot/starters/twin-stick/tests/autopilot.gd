extends RefCounted
## Closed-loop player for `auto` lines in test plans (tests/replays/plans/*.plan). It reads only
## the driver's state snapshot (its `arena` value copy) and answers with the left stick (move),
## the right stick (aim and fire), the dash key and the 1/2/3 pick keys, like a person with a
## pad. The policy is a plain function of the snapshot (`policy()`), so the logic tests can run
## the same player headless against an Arena. The game is deterministic, so `kit record` turns
## what it did into a fixed replay.
##
## Goals:
##   auto wave N within F     play until wave N has started (picking grafts on the way)
##   auto win within F        play the campaign until the results screen says it is won
##   auto boss within F       play until Mother Bloom has appeared
##   auto pick within F       play until a wave is cleared and the graft choice is up
##   auto for N within F      play for N frames (to capture the middle of a fight)
##   auto hit within F        fly into the nearest enemy until a hit lands (no dash, no fire)
##   auto die within F        keep flying into enemies until the run is lost
##   auto over within F       play as well as it can until the run ends (endless: the loss)

## Graft preference (the first offered in this order is taken).
const PREFER := ["twin", "rapid", "heavy", "pierce", "homing", "tailwind", "burst", "bounce"]
const DANGER := 150.0
const WALL := 70.0

var _start: Dictionary = {}
var _prev_dash := false
var _prev_pick := false


func step(args: PackedStringArray, s: Dictionary) -> Dictionary:
	var goal := args[0]
	if _start.is_empty():
		_start = {"hits": int(s["hits_taken"]), "runs": int(s["runs"]), "frames": int(s["frames"])}
	var done := false
	match goal:
		"wave":
			done = int(s["wave"]) >= int(args[1]) and s["state"] == "wave" and s["phase"] == "playing"
		"win":
			done = s["phase"] == "results" and bool(s["won"])
		"boss":
			done = bool(s["boss_seen"])
		"pick":
			done = s["phase"] == "pick"
		"for":
			done = int(s["frames"]) - int(_start["frames"]) >= int(args[1])
		"hit":
			done = int(s["hits_taken"]) > int(_start["hits"])
		"die", "over":
			done = s["phase"] == "results"
		_:
			push_error("autopilot: unknown goal " + goal)
			done = true
	if done or s["phase"] in ["results", "title", "settings", "paused"]:
		if done:
			_start = {}
		return {"keys": PackedStringArray(), "axes": {0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0}, "done": done}
	var a: Dictionary = s["arena"]
	var out := policy(a, goal)
	var keys := PackedStringArray()
	if s["phase"] == "pick":
		var want := "%d" % (int(out["pick"]) + 1)
		if not _prev_pick:
			keys.append(want)
		_prev_pick = not _prev_pick
		return {"keys": keys, "axes": {0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0}, "done": false}
	_prev_pick = false
	var dash: bool = out["dash"] and not _prev_dash
	_prev_dash = dash
	if dash:
		keys.append("Space")
	var mv: Vector2 = out["move"]
	var am: Vector2 = out["aim"] if bool(out["fire"]) else Vector2.ZERO
	return {"keys": keys, "axes": {0: mv.x, 1: mv.y, 2: am.x, 3: am.y}, "done": false}


## What to do in arena snapshot `a`: {"move", "aim", "fire", "dash", "pick"}.
static func policy(a: Dictionary, goal: String) -> Dictionary:
	var p: Vector2 = a["pos"]
	var out := {"move": Vector2.ZERO, "aim": Vector2.RIGHT, "fire": false, "dash": false, "pick": 0}
	if str(a["state"]) == "pick":
		var offers: Array = a["offers"]
		var best := 99
		for i in range(offers.size()):
			var rank := PREFER.find(str(offers[i]))
			if rank >= 0 and rank < best:
				best = rank
				out["pick"] = i
		return out
	var enemies: Array = a["enemies"]
	var nearest: Dictionary = {}
	var nd := 1e9
	for e: Dictionary in enemies:
		var d := p.distance_to(e["pos"]) - float(e["r"])
		if d < nd:
			nd = d
			nearest = e
	if goal in ["hit", "die"]:
		if not nearest.is_empty():
			out["move"] = (Vector2(nearest["pos"]) - p).normalized()
		return out
	# aim: the nearest enemy, led by its velocity; the boss when nothing is close
	var target := nearest
	for e: Dictionary in enemies:
		if str(e["b"]) == "boss" and nd > 140.0:
			target = e
	if not target.is_empty():
		var tp: Vector2 = target["pos"]
		var t := p.distance_to(tp) / maxf(1.0, float(a["shot_speed"]))
		var lead: Vector2 = tp + Vector2(target["vel"]) * t
		out["aim"] = (lead - p).normalized()
		out["fire"] = true
	elif not (a["warnings"] as Array).is_empty():
		var w: Dictionary = a["warnings"][0]
		out["aim"] = (Vector2(w["pos"]) - p).normalized()
		out["fire"] = true
	# move: away from what is close, along spore paths' normals, off the walls, toward pickups
	var push := Vector2.ZERO
	var urgent := false
	for e: Dictionary in enemies:
		var ep: Vector2 = e["pos"]
		var d := p.distance_to(ep) - float(e["r"])
		var reach := DANGER
		if str(e["b"]) == "charger" and str(e["mode"]) in ["windup", "charge"]:
			var dir: Vector2 = e["dir"]
			var rel := p - ep
			var side := rel - dir * rel.dot(dir)
			if rel.dot(dir) > 0.0 and side.length() < float(e["r"]) + 30.0:
				push += (side.normalized() if side.length() > 0.1 else dir.orthogonal()) * 3.0
				if str(e["mode"]) == "charge" and rel.length() < 110.0:
					urgent = true
			reach = 90.0
		if str(e["b"]) == "boss":
			reach = 230.0
		if d < reach:
			var k := (reach - d) / reach
			push += (p - ep).normalized() * k * k * 2.5
		if d < 16.0:
			urgent = true
	for s: Dictionary in a["spores"]:
		var sp: Vector2 = s["pos"]
		var sv: Vector2 = s["vel"]
		var rel := p - sp
		var ahead := rel.dot(sv.normalized())
		if ahead > -10.0 and ahead < 160.0:
			var side := rel - sv.normalized() * ahead
			var gap := side.length() - float(s["r"]) - 10.0
			if gap < 26.0:
				var away := side.normalized() if side.length() > 0.1 else sv.orthogonal().normalized()
				push += away * (26.0 - gap) / 26.0 * 2.0
				if ahead < 30.0 and gap < 6.0:
					urgent = true
	push += Vector2(maxf(0.0, Arena.LEFT + WALL - p.x) - maxf(0.0, p.x - (Arena.RIGHT - WALL)),
		maxf(0.0, Arena.TOP + WALL - p.y) - maxf(0.0, p.y - (Arena.BOTTOM - WALL))) / WALL * 1.5
	for c: Vector2 in Arena.PLANTERS:
		var d := p.distance_to(c) - Arena.PLANTER_R
		if d < 30.0:
			push += (p - c).normalized() * (30.0 - d) / 30.0
	if push.length() < 0.6:
		var pull := Vector2.ZERO
		for k: Dictionary in a["pickups"]:
			pull = (Vector2(k["pos"]) - p).normalized()
			break
		if pull == Vector2.ZERO:
			pull = (Arena.CENTER - p) / 300.0
		push += pull * 0.6
	out["move"] = push.limit_length(1.0) if push.length() > 0.08 else Vector2.ZERO
	out["dash"] = urgent and int(a["dash_cool"]) == 0 and push.length() > 0.2
	return out
