class_name Settings
extends RefCounted
## Player settings, saved to user://settings.cfg: volume, screen shake, reduced motion and
## colour-safe cues. Reduced motion also turns shake off and stills flashes, trails and popups.

const PATH := "user://settings.cfg"

var volume := 8                   # 0-10
var shake := true
var reduced_motion := false
var colour_safe := false


static func load_saved() -> Settings:
	var s := Settings.new()
	var cf := ConfigFile.new()
	if cf.load(PATH) == OK:
		s.volume = clampi(int(cf.get_value("audio", "volume", s.volume)), 0, 10)
		s.shake = bool(cf.get_value("motion", "shake", s.shake))
		s.reduced_motion = bool(cf.get_value("motion", "reduced", s.reduced_motion))
		s.colour_safe = bool(cf.get_value("display", "colour_safe", s.colour_safe))
	return s


func save() -> void:
	var cf := ConfigFile.new()
	cf.set_value("audio", "volume", volume)
	cf.set_value("motion", "shake", shake)
	cf.set_value("motion", "reduced", reduced_motion)
	cf.set_value("display", "colour_safe", colour_safe)
	cf.save(PATH)


func apply_audio() -> void:
	var bus := AudioServer.get_bus_index("Master")
	AudioServer.set_bus_mute(bus, volume == 0)
	AudioServer.set_bus_volume_db(bus, linear_to_db(maxf(volume, 1) / 10.0))


## Shake strength multiplier for the camera (0 when shake is off or motion is reduced).
func shake_scale() -> float:
	return 0.0 if (not shake or reduced_motion) else 1.0


## The settings menu rows, as shown and as changed by left/right/confirm.
func rows() -> Array[String]:
	return ["Volume  < %d >" % volume, "Screen shake  %s" % _on(shake), "Reduced motion  %s" % _on(reduced_motion),
		"Colour-safe cues  %s" % _on(colour_safe), "Back"]


## Change row `i` by `dir` (-1 left, +1 right, 0 confirm). Returns true when the row was "Back".
func change(i: int, dir: int) -> bool:
	match i:
		0:
			if dir == 0:
				volume = 0 if volume >= 10 else volume + 1
			else:
				volume = clampi(volume + dir, 0, 10)
			apply_audio()
		1:
			shake = not shake
		2:
			reduced_motion = not reduced_motion
		3:
			colour_safe = not colour_safe
		4:
			return dir == 0
	save()
	return false


func _on(v: bool) -> String:
	return "On" if v else "Off"
