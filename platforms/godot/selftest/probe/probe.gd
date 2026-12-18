extends Node3D

var _n := 0


func _ready() -> void:
	var cam := Camera3D.new()
	cam.position = Vector3(0, 1.2, 3.5)
	cam.rotation_degrees = Vector3(-15, 0, 0)
	add_child(cam)
	var mesh := MeshInstance3D.new()
	mesh.mesh = BoxMesh.new()
	mesh.rotation_degrees = Vector3(0, 35, 0)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.9, 0.5, 0.2)
	mesh.material_override = mat
	add_child(mesh)
	var light := DirectionalLight3D.new()
	light.rotation_degrees = Vector3(-50, 40, 0)
	add_child(light)


func _process(_d: float) -> void:
	_n += 1
	if _n != 4:
		return
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var seen := {}
	for y in range(0, img.get_height(), 9):
		for x in range(0, img.get_width(), 9):
			seen[img.get_pixel(x, y).to_html(false)] = true
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--probe-out="):
			img.save_png(a.substr(12))
	print("PROBE renderer=%s distinct=%d" % [RenderingServer.get_video_adapter_name(), seen.size()])
	get_tree().quit(0)
