class_name Sfx
extends Node
## Tiny procedural sound bank (racer variant: adds a looping engine hum): every effect is synthesized at startup into an AudioStreamWAV
## (16-bit mono), so the starter ships no audio files. Edit the recipes in _ready() to retune.

const RATE := 22050
const VOICES := 6

var _bank: Dictionary = {}
var _players: Array[AudioStreamPlayer] = []
var _next := 0
var _engine: AudioStreamPlayer


func _ready() -> void:
	for i in range(VOICES):
		var p := AudioStreamPlayer.new()
		p.volume_db = -8.0
		add_child(p)
		_players.append(p)
	_bank["beep"] = notes([660.0], 0.12, "square", 0.45)
	_bank["go"] = notes([1320.0], 0.35, "square", 0.45)
	_bank["checkpoint"] = notes([880.0, 1174.7], 0.08, "triangle", 0.8)
	_bank["finish"] = notes([523.3, 659.3, 784.0, 1046.5, 1318.5], 0.11, "triangle", 0.9)
	_bank["bump"] = noise(0.16, 0.8)
	_bank["splash"] = noise(0.6, 0.7)
	_bank["reset"] = notes([392.0, 587.3], 0.07, "triangle", 0.6)
	_engine = AudioStreamPlayer.new()
	_engine.stream = engine_loop()
	_engine.volume_db = -14.0
	add_child(_engine)


## Continuous engine hum: pitch follows speed (0..1); silent when not racing.
func engine(level: float, on: bool) -> void:
	if not on:
		if _engine.playing:
			_engine.stop()
		return
	if not _engine.playing:
		_engine.play()
	_engine.pitch_scale = 0.7 + absf(level) * 1.3


## One second of a buzzy two-oscillator hum, looped.
static func engine_loop() -> AudioStreamWAV:
	var data := PackedByteArray()
	data.resize(RATE * 2)
	for n in range(RATE):
		var t := float(n) / RATE
		var s := 0.55 * (fmod(t * 110.0, 1.0) * 2.0 - 1.0) + 0.35 * sin(TAU * 55.0 * t) + 0.1 * sin(TAU * 220.0 * t)
		data.encode_s16(n * 2, int(clampf(s * 0.5, -1.0, 1.0) * 26000.0))
	var w := _wav(data)
	w.loop_mode = AudioStreamWAV.LOOP_FORWARD
	w.loop_begin = 0
	w.loop_end = RATE
	return w


func play(sound: String, pitch: float = 1.0) -> void:
	if not _bank.has(sound):
		push_warning("unknown sfx " + sound)
		return
	var p := _players[_next]
	_next = (_next + 1) % _players.size()
	p.stream = _bank[sound]
	p.pitch_scale = pitch
	p.play()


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
			var s := 0.0
			match wave:
				"square":
					s = 1.0 if phase < 0.5 else -1.0
				"triangle":
					s = 4.0 * absf(phase - 0.5) - 1.0
				_:
					s = sin(TAU * phase)
			var env := minf(1.0, n / (RATE * 0.004)) * minf(1.0, float(per - n) / (RATE * 0.02))
			data.encode_s16(i * 2, int(clampf(s * env * gain, -1.0, 1.0) * 26000.0))
			i += 1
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


static func _wav(data: PackedByteArray) -> AudioStreamWAV:
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = RATE
	w.stereo = false
	w.data = data
	return w
