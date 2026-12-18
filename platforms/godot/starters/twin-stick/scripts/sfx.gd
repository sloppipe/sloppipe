class_name Sfx
extends Node
## Procedural sound: every effect and the music loop are synthesized at startup into
## AudioStreamWAVs (16-bit mono), so the starter ships no audio files. Retune the recipes in
## _ready() and the tune in MELODY/BASS.

const RATE := 22050
const VOICES := 8
const BPM := 128.0
## One bar per row, 8 steps per bar; 0 = rest. MIDI note numbers (A minor, driving).
const MELODY := [
	[69, 0, 72, 76, 0, 74, 72, 71], [69, 0, 72, 74, 0, 76, 77, 0],
	[76, 0, 74, 72, 0, 71, 69, 0], [71, 0, 72, 74, 0, 71, 68, 0],
]
const BASS := [[45, 45, 52, 45], [41, 41, 48, 41], [43, 43, 50, 43], [40, 40, 47, 44]]

var _bank: Dictionary = {}
var _players: Array[AudioStreamPlayer] = []
var _next := 0
var _music: AudioStreamPlayer


func _ready() -> void:
	for i in range(VOICES):
		var p := AudioStreamPlayer.new()
		p.volume_db = -10.0
		add_child(p)
		_players.append(p)
	_bank["shoot"] = sweep(1250.0, 820.0, 0.04, "square", 0.16)
	_bank["hit"] = notes([520.0], 0.025, "square", 0.22)
	_bank["kill"] = sweep(700.0, 1400.0, 0.07, "triangle", 0.5)
	_bank["pop"] = noise(0.09, 0.45)
	_bank["hurt"] = sweep(420.0, 70.0, 0.32, "square", 0.5)
	_bank["dead"] = sweep(500.0, 40.0, 0.9, "square", 0.5)
	_bank["dash"] = noise(0.12, 0.4)
	_bank["spawn"] = sweep(180.0, 360.0, 0.1, "sine", 0.3)
	_bank["spit"] = sweep(300.0, 160.0, 0.09, "triangle", 0.4)
	_bank["windup"] = sweep(110.0, 220.0, 0.3, "square", 0.25)
	_bank["thud"] = noise(0.15, 0.55)
	_bank["bounce"] = notes([1568.0], 0.02, "triangle", 0.25)
	_bank["drop"] = notes([988.0, 1319.0], 0.05, "triangle", 0.4)
	_bank["shield"] = notes([660.0, 880.0, 1175.0], 0.06, "triangle", 0.55)
	_bank["shield_break"] = sweep(1200.0, 300.0, 0.25, "triangle", 0.5)
	_bank["bomb"] = sweep(90.0, 30.0, 0.6, "square", 0.55)
	_bank["wave_start"] = notes([392.0, 523.3], 0.08, "triangle", 0.5)
	_bank["wave_clear"] = notes([523.3, 659.3, 784.0, 1046.5], 0.08, "triangle", 0.65)
	_bank["upgrade"] = notes([659.3, 830.6, 987.8, 1318.5], 0.07, "square", 0.35)
	_bank["boss"] = sweep(60.0, 140.0, 0.8, "square", 0.45)
	_bank["volley"] = sweep(240.0, 120.0, 0.16, "triangle", 0.35)
	_bank["summon"] = sweep(160.0, 320.0, 0.2, "sine", 0.35)
	_bank["enrage"] = notes([110.0, 98.0, 87.3], 0.12, "square", 0.45)
	_bank["boss_down"] = notes([392.0, 523.3, 659.3, 784.0, 1046.5, 1318.5], 0.09, "triangle", 0.8)
	_bank["won"] = notes([523.3, 659.3, 784.0, 1046.5, 784.0, 1046.5, 1318.5], 0.11, "triangle", 0.8)
	_bank["move"] = notes([880.0], 0.025, "square", 0.22)
	_bank["ok"] = notes([660.0, 990.0], 0.05, "square", 0.32)
	_bank["pause"] = notes([660.0, 440.0], 0.06, "triangle", 0.42)
	_music = AudioStreamPlayer.new()
	_music.stream = music_loop()
	_music.volume_db = -18.0
	add_child(_music)


func play(sound: String, pitch: float = 1.0) -> void:
	if not _bank.has(sound):
		return
	var p := _players[_next]
	_next = (_next + 1) % _players.size()
	p.stream = _bank[sound]
	p.pitch_scale = pitch
	p.play()


func music(on: bool) -> void:
	if on and not _music.playing:
		_music.play()
	elif not on and _music.playing:
		_music.stop()


static func midi(n: int) -> float:
	return 440.0 * pow(2.0, (n - 69) / 12.0)


## The looping tune: triangle lead over a square bass, four bars.
static func music_loop() -> AudioStreamWAV:
	var step := int(RATE * 60.0 / BPM / 2.0)          # eighth notes
	var total := step * 8 * MELODY.size()
	var data := PackedByteArray()
	data.resize(total * 2)
	var ph_m := 0.0
	var ph_b := 0.0
	for n in range(total):
		var s_i := n / step
		var in_step := n % step
		var bar := s_i / 8
		var m: int = MELODY[bar][s_i % 8]
		var b: int = BASS[bar][(s_i % 8) / 2]
		var s := 0.0
		if m > 0:
			ph_m = fmod(ph_m + midi(m) / RATE, 1.0)
			var env := minf(1.0, in_step / 120.0) * maxf(0.0, 1.0 - float(in_step) / step * 0.8)
			s += (4.0 * absf(ph_m - 0.5) - 1.0) * 0.32 * env
		ph_b = fmod(ph_b + midi(b) / RATE, 1.0)
		var benv := maxf(0.0, 1.0 - float((n % (step * 2))) / (step * 2) * 0.7)
		s += (0.5 if ph_b < 0.5 else -0.5) * 0.22 * benv
		data.encode_s16(n * 2, int(clampf(s, -1.0, 1.0) * 26000.0))
	var w := _wav(data)
	w.loop_mode = AudioStreamWAV.LOOP_FORWARD
	w.loop_begin = 0
	w.loop_end = total
	return w


## A sequence of notes, each `length` seconds, with a short attack/release envelope.
static func notes(freqs: Array[float], length: float, wave: String, gain: float) -> AudioStreamWAV:
	var per := int(RATE * length)
	var data := PackedByteArray()
	data.resize(per * freqs.size() * 2)
	var i := 0
	for f: float in freqs:
		var phase := 0.0
		for n in range(per):
			phase = fmod(phase + f / RATE, 1.0)
			var env := minf(1.0, n / (RATE * 0.004)) * minf(1.0, float(per - n) / (RATE * 0.02))
			data.encode_s16(i * 2, int(clampf(_wave(wave, phase) * env * gain, -1.0, 1.0) * 26000.0))
			i += 1
	return _wav(data)


## A pitch glide from f0 to f1 over `length` seconds.
static func sweep(f0: float, f1: float, length: float, wave: String, gain: float) -> AudioStreamWAV:
	var count := int(RATE * length)
	var data := PackedByteArray()
	data.resize(count * 2)
	var phase := 0.0
	for n in range(count):
		var k := float(n) / count
		phase = fmod(phase + lerpf(f0, f1, k) / RATE, 1.0)
		var env := minf(1.0, n / (RATE * 0.004)) * (1.0 - k)
		data.encode_s16(n * 2, int(clampf(_wave(wave, phase) * env * gain, -1.0, 1.0) * 26000.0))
	return _wav(data)


## Decaying noise burst (deterministic LCG so the bytes never change).
static func noise(length: float, gain: float) -> AudioStreamWAV:
	var count := int(RATE * length)
	var data := PackedByteArray()
	data.resize(count * 2)
	var x := 12345
	var held := 0.0
	for n in range(count):
		if n % 3 == 0:
			x = (x * 1103515245 + 12345) & 0x7fffffff
			held = float(x) / 0x7fffffff * 2.0 - 1.0
		var env := pow(1.0 - float(n) / count, 2.0)
		data.encode_s16(n * 2, int(clampf(held * env * gain, -1.0, 1.0) * 26000.0))
	return _wav(data)


static func _wave(wave: String, phase: float) -> float:
	match wave:
		"square":
			return 1.0 if phase < 0.5 else -1.0
		"triangle":
			return 4.0 * absf(phase - 0.5) - 1.0
	return sin(TAU * phase)


static func _wav(data: PackedByteArray) -> AudioStreamWAV:
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = RATE
	w.stereo = false
	w.data = data
	return w
