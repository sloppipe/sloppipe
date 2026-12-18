extends SceneTree
## Headless logic test runner: `godot --headless --path GAME --script res://addons/gametime_test/logic_runner.gd -- --gt-out=FILE`
## Runs every test_* method of every res://tests/logic/test_*.gd (each extends GtTestCase),
## prints a line per test, writes JSON to --gt-out, and quits 0 only if all pass.

const TEST_DIR := "res://tests/logic"


func _initialize() -> void:
	var out := ""
	var only := ""
	for a: String in OS.get_cmdline_user_args():
		if a.begins_with("--gt-out="):
			out = a.substr(9)
		elif a.begins_with("--gt-only="):
			only = a.substr(10)
	var results: Array[Dictionary] = []
	var failed := 0
	var files := DirAccess.get_files_at(TEST_DIR)
	files.sort()
	for file: String in files:
		if not (file.begins_with("test_") and file.ends_with(".gd")):
			continue
		var script: GDScript = load(TEST_DIR.path_join(file))
		if script == null:
			results.append({"name": file, "ok": false, "detail": "failed to load (parse error?)"})
			failed += 1
			continue
		for m: Dictionary in script.get_script_method_list():
			var mname: String = m["name"]
			if not mname.begins_with("test_"):
				continue
			if only != "" and not (file + ":" + mname).contains(only):
				continue
			var inst: GtTestCase = script.new()
			inst.call(mname)
			var ok := inst.failures.is_empty() and inst.checks > 0
			var detail := "; ".join(inst.failures) if not inst.failures.is_empty() else ("%d checks" % inst.checks if inst.checks > 0 else "no checks ran")
			results.append({"name": file.get_basename() + "." + mname, "ok": ok, "detail": detail})
			print("%s %s.%s  %s" % ["PASS" if ok else "FAIL", file.get_basename(), mname, detail])
			if not ok:
				failed += 1
	if results.is_empty():
		results.append({"name": "discovery", "ok": false, "detail": "no tests found in " + TEST_DIR})
		failed += 1
	if out != "":
		var f := FileAccess.open(out, FileAccess.WRITE)
		if f != null:
			f.store_string(JSON.stringify({"ok": failed == 0, "failed": failed, "tests": results}, "  "))
	print("logic tests: %d run, %d failed" % [results.size(), failed])
	quit(1 if failed > 0 else 0)
