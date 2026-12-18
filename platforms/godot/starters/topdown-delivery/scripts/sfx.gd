class_name Sfx
extends Node
## Tiny procedural sound bank: every effect is synthesized at startup into an AudioStreamWAV
## (16-bit mono), so the starter ships no audio files. Edit the recipes in _ready() to retune.

const RATE := 22050
const VOICES := 6

var _bank: Dictionary = {}
var _players: Array[AudioStreamPlayer] = []
var _next := 0


func _ready() -> void:
	for i in range(VOICES):
		var p := AudioStreamPlayer.new()
		p.volume_db = -8.0
		add_child(p)
		_players.append(p)
	_bank["pickup"] = notes([660.0, 990.0], 0.06, "square", 0.5)
	_bank["deliver"] = notes([523.3, 659.3, 784.0, 1046.5], 0.07, "triangle", 0.8)
	_bank["wrong"] = notes([155.0, 130.0], 0.1, "square", 0.45)
	_bank["hit"] = noise(0.22, 0.9)
	_bank["tick"] = notes([1400.0], 0.03, "square", 0.3)
	_bank["start"] = notes([392.0, 523.3, 659.3], 0.06, "square", 0.45)
	_bank["win"] = notes([523.3, 659.3, 784.0, 1046.5, 784.0, 1046.5], 0.11, "triangle", 0.9)
	_bank["fail"] = notes([392.0, 311.1, 261.6, 196.0], 0.14, "square", 0.45)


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
