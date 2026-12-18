class_name GtTestCase
extends RefCounted
## Base class for headless logic tests in res://tests/logic/test_*.gd.
## Every method named test_* runs once; record failures with check()/check_eq()/check_near().

var failures: PackedStringArray = PackedStringArray()
var checks := 0


func check(cond: bool, msg: String = "") -> void:
	checks += 1
	if not cond:
		failures.append(msg if msg != "" else "check failed")


func check_eq(actual: Variant, expected: Variant, msg: String = "") -> void:
	checks += 1
	if typeof(actual) != typeof(expected) or actual != expected:
		failures.append("%s: expected %s, got %s" % [msg if msg != "" else "check_eq", str(expected), str(actual)])


func check_near(actual: float, expected: float, tolerance: float, msg: String = "") -> void:
	checks += 1
	if absf(actual - expected) > tolerance:
		failures.append("%s: expected %s +/- %s, got %s" % [msg if msg != "" else "check_near", expected, tolerance, actual])
