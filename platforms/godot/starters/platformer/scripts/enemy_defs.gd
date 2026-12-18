class_name EnemyDefs
extends RefCounted
## Enemy kinds from data/enemies.json. Each entry names a behaviour the world knows
## (walker, flyer, boss), the level glyph that places it, its size and its numbers. A new enemy
## is a new entry: pick a behaviour, a free glyph and colours; no code change.

const BEHAVIOURS := {
	"walker": ["speed"],
	"flyer": ["speed", "range_tiles", "bob_px", "bob_frames"],
	"boss": ["hp", "idle_frames", "telegraph_frames", "leap_speed", "leap_velocity", "daze_frames", "wave_speed"],
}
const RESERVED := "#.=X^vPGCoDH~V|"

var defs: Dictionary = {}
var errors: PackedStringArray = PackedStringArray()


static func load_file(path: String) -> EnemyDefs:
	var d := EnemyDefs.new()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		d.errors.append("cannot open " + path)
		return d
	d.apply(JSON.parse_string(f.get_as_text()))
	return d


func apply(data: Variant) -> void:
	if typeof(data) != TYPE_DICTIONARY:
		errors.append("enemies must be a JSON object")
		return
	var seen: Dictionary = {}
	for id: String in (data as Dictionary).keys():
		if id.begins_with("_"):
			continue
		var e: Variant = data[id]
		if typeof(e) != TYPE_DICTIONARY:
			errors.append("enemy %s must be an object" % id)
			continue
		var ed: Dictionary = e
		var beh := str(ed.get("behaviour", ""))
		if not BEHAVIOURS.has(beh):
			errors.append("enemy %s: unknown behaviour '%s' (have %s)" % [id, beh, ", ".join(PackedStringArray(BEHAVIOURS.keys()))])
			continue
		var glyph := str(ed.get("glyph", ""))
		if glyph.length() != 1 or RESERVED.contains(glyph):
			errors.append("enemy %s: glyph must be one character not used by tiles" % id)
		elif seen.has(glyph):
			errors.append("enemy %s: glyph '%s' already used by %s" % [id, glyph, seen[glyph]])
		seen[glyph] = id
		for key: String in ["w", "h"] + Array(BEHAVIOURS[beh]):
			if typeof(ed.get(key)) != TYPE_FLOAT and typeof(ed.get(key)) != TYPE_INT:
				errors.append("enemy %s: '%s' must be a number" % [id, key])
		defs[id] = ed


func by_glyph() -> Dictionary:
	var out: Dictionary = {}
	for id: String in defs.keys():
		out[str(defs[id].get("glyph", ""))] = id
	return out


func behaviour(id: String) -> String:
	return str(defs[id]["behaviour"]) if defs.has(id) else ""


func num(id: String, key: String, fallback: float = 0.0) -> float:
	return float(defs[id].get(key, fallback)) if defs.has(id) else fallback


func color(id: String, key: String = "color") -> Color:
	return Color(str(defs[id].get(key, "#ff00ff"))) if defs.has(id) else Color.MAGENTA
