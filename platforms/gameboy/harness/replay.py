"""Headless Game Boy replay runner with read-only state observation.

    python harness/replay.py --rom ROM --script S.txt --out DIR --noi ROM.noi --fields dbgfields.txt
                             [--emu pyboy|mgba] [--model auto|dmg|cgb] [--core mgba_libretro.so]
                             [--solutions solutions.json] [--wav] [--json result.json] [--max-frames N]

Backends: PyBoy (default, pinned in the kit venv) and mGBA's libretro core driven through ctypes
(built by `kit setup`). Both run the same script. The ROM is copied into DIR first, so no save
or state file ever lands next to the original. The game's debug block is found through the linker
symbol `_dbg` in the .noi file and only ever read: this runner has no write path into emulated
memory.

Script language (one command per line, '#' comments; timing unit = emulated frames at ~59.73 Hz):
  wait N                      run N frames with no buttons
  hold N BTN[+BTN..]          hold buttons for N frames (A B SELECT START UP DOWN LEFT RIGHT)
  press BTN[+BTN..]           2 frames down, 1 frame up
  until FIELD OP VALUE [MAX]  run frames until true; fail and stop the script after MAX (default 600)
  idle FIELD OP VALUE         condition `moves` waits for after each step (e.g. idle busy == 0)
  moves UDLR...|@N            press each direction then wait for the idle condition (max 120 frames);
                              @N takes level N's shortest solution from --solutions
  expect FIELD OP VALUE       check; a failure is recorded and the script continues
  audio mark                  reset the audio peak meter (field audio.peak)
  shot NAME | shot3x NAME     save DIR/NAME.png (shot3x also NAME@3x.png, nearest neighbour)
  gif start NAME [EVERY] | gif stop   record an animated GIF (every EVERY frames, default 2)
  peek | log TEXT
FIELDS: debug-block names from dbgfields.txt, plus frames (frames run), screen.colors (distinct
colours on screen), screen.chroma (pixels with visible hue), audio.peak (0..32767 since mark).
OPS: == != < <= > >=. Exit 0 all checks passed, 2 a check failed, 1 setup error.
"""
import argparse
import ctypes
import json
import shutil
import sys
import time
import wave
from pathlib import Path

import numpy as np
from PIL import Image

BUTTONS = ("A", "B", "SELECT", "START", "UP", "DOWN", "LEFT", "RIGHT")
OPS = {"==": lambda a, b: a == b, "!=": lambda a, b: a != b, "<": lambda a, b: a < b,
       "<=": lambda a, b: a <= b, ">": lambda a, b: a > b, ">=": lambda a, b: a >= b}
DMG_GREYS = (0xFFFFFF, 0xAAAAAA, 0x555555, 0x000000)


class SetupError(Exception):
    pass


class NoDebugBlock(SetupError):
    """The game has not written its debug block yet (still booting)."""


# ---------------------------------------------------------------- PyBoy backend
class PyBoyBackend:
    name = "pyboy"

    def __init__(self, rom, model, out):
        import pyboy  # noqa: F401  (import here so --emu mgba works without it)
        from pyboy import PyBoy
        cgb = {"auto": None, "dmg": False, "cgb": True}[model]
        self.pb = PyBoy(str(rom), window="null", sound_emulated=True, cgb=cgb, log_level="ERROR",
                        color_palette=DMG_GREYS)
        self.held = set()
        self.version = getattr(pyboy, "__version__", None) or _pkg_version("pyboy")
        self.cgb = self.pb.memory[0x0143] in (0x80, 0xC0) if cgb is None else cgb
        self.sample_rate = self.pb.sound.sample_rate

    def frame(self, buttons):
        for b in buttons - self.held:
            self.pb.button_press(b.lower())
        for b in self.held - buttons:
            self.pb.button_release(b.lower())
        self.held = set(buttons)
        self.pb.tick(1, True)
        a = self.pb.sound.ndarray          # int8 stereo for this frame
        return (a.astype("int16") * 256).tobytes() if a.size else b""

    def read(self, addr):
        return self.pb.memory[addr]

    def image(self):
        return self.pb.screen.image.convert("RGB")

    def close(self):
        self.pb.stop(save=False)


def _pkg_version(name):
    try:
        from importlib.metadata import version
        return version(name)
    except Exception:
        return "?"


# ---------------------------------------------------------------- libretro (mGBA) backend
class GameInfo(ctypes.Structure):
    _fields_ = [("path", ctypes.c_char_p), ("data", ctypes.c_void_p), ("size", ctypes.c_size_t),
                ("meta", ctypes.c_char_p)]


class SystemInfo(ctypes.Structure):
    _fields_ = [("library_name", ctypes.c_char_p), ("library_version", ctypes.c_char_p),
                ("valid_extensions", ctypes.c_char_p), ("need_fullpath", ctypes.c_bool),
                ("block_extract", ctypes.c_bool)]


class Variable(ctypes.Structure):
    _fields_ = [("key", ctypes.c_char_p), ("value", ctypes.c_char_p)]


class MemDesc(ctypes.Structure):
    _fields_ = [("flags", ctypes.c_uint64), ("ptr", ctypes.c_void_p), ("offset", ctypes.c_size_t),
                ("start", ctypes.c_size_t), ("select", ctypes.c_size_t), ("disconnect", ctypes.c_size_t),
                ("len", ctypes.c_size_t), ("addrspace", ctypes.c_char_p)]


class MemMap(ctypes.Structure):
    _fields_ = [("descriptors", ctypes.POINTER(MemDesc)), ("num_descriptors", ctypes.c_uint)]


ENV_CB = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_uint, ctypes.c_void_p)
VIDEO_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_size_t)
AUDIO_CB = ctypes.CFUNCTYPE(None, ctypes.c_int16, ctypes.c_int16)
AUDIO_BATCH_CB = ctypes.CFUNCTYPE(ctypes.c_size_t, ctypes.POINTER(ctypes.c_int16), ctypes.c_size_t)
POLL_CB = ctypes.CFUNCTYPE(None)
STATE_CB = ctypes.CFUNCTYPE(ctypes.c_int16, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint)
RETRO_ID = {"B": 0, "SELECT": 2, "START": 3, "UP": 4, "DOWN": 5, "LEFT": 6, "RIGHT": 7, "A": 8}


class LibretroBackend:
    name = "mgba"

    def __init__(self, rom, model, out, core):
        if not core or not Path(core).is_file():
            raise SetupError(f"libretro core not found: {core}")
        self.lib = ctypes.CDLL(str(core))
        self.held = set()
        self.frame_bytes = None
        self.fmt = 0
        self.w = self.h = self.pitch = 0
        self.audio = bytearray()
        self.maps = []
        self.keep = []
        model_name = {"auto": b"Autodetect", "dmg": b"Game Boy", "cgb": b"Game Boy Color"}[model]
        self.vars = {b"mgba_gb_model": model_name, b"mgba_gb_colors": b"Grayscale",
                     b"mgba_sgb_borders": b"OFF", b"mgba_use_bios": b"OFF", b"mgba_skip_bios": b"OFF"}
        self.var_bufs = {k: ctypes.create_string_buffer(v) for k, v in self.vars.items()}
        self.sysdir = ctypes.create_string_buffer(str(out).encode())
        self.cbs = [ENV_CB(self._env), VIDEO_CB(self._video), AUDIO_CB(self._audio1),
                    AUDIO_BATCH_CB(self._audio), POLL_CB(lambda: None), STATE_CB(self._state)]
        L = self.lib
        L.retro_set_environment(self.cbs[0])
        L.retro_set_video_refresh(self.cbs[1])
        L.retro_set_audio_sample(self.cbs[2])
        L.retro_set_audio_sample_batch(self.cbs[3])
        L.retro_set_input_poll(self.cbs[4])
        L.retro_set_input_state(self.cbs[5])
        L.retro_init()
        si = SystemInfo()
        L.retro_get_system_info(ctypes.byref(si))
        self.version = f"{si.library_name.decode()} {si.library_version.decode()}"
        data = Path(rom).read_bytes()
        self.rom_buf = ctypes.create_string_buffer(data, len(data))
        self.rom_path = ctypes.create_string_buffer(str(rom).encode())
        gi = GameInfo(ctypes.cast(self.rom_path, ctypes.c_char_p), ctypes.cast(self.rom_buf, ctypes.c_void_p),
                      len(data), None)
        L.retro_load_game.restype = ctypes.c_bool
        if not L.retro_load_game(ctypes.byref(gi)):
            raise SetupError("retro_load_game failed")
        self.cgb = model == "cgb" or (model == "auto" and data[0x143] in (0x80, 0xC0))
        self.sample_rate = 32768

    def _env(self, cmd, data):
        cmd &= 0xFFFF
        if cmd == 10:      # SET_PIXEL_FORMAT
            self.fmt = ctypes.cast(data, ctypes.POINTER(ctypes.c_uint)).contents.value
            return True
        if cmd in (9, 31):  # GET_SYSTEM_DIRECTORY / GET_SAVE_DIRECTORY
            ctypes.cast(data, ctypes.POINTER(ctypes.c_void_p))[0] = ctypes.cast(self.sysdir, ctypes.c_void_p).value
            return True
        if cmd == 15:      # GET_VARIABLE
            v = ctypes.cast(data, ctypes.POINTER(Variable)).contents
            key = v.key
            if key in self.var_bufs:
                v.value = ctypes.cast(self.var_bufs[key], ctypes.c_char_p)
                return True
            return False
        if cmd == 17:      # GET_VARIABLE_UPDATE
            ctypes.cast(data, ctypes.POINTER(ctypes.c_bool))[0] = False
            return True
        if cmd == 3:       # GET_CAN_DUPE
            ctypes.cast(data, ctypes.POINTER(ctypes.c_bool))[0] = True
            return True
        if cmd == 36:      # SET_MEMORY_MAPS: remember where each address range lives
            mm = ctypes.cast(data, ctypes.POINTER(MemMap)).contents
            self.maps = []
            for i in range(mm.num_descriptors):
                d = mm.descriptors[i]
                if d.ptr and d.len:
                    self.maps.append((d.start, d.len, d.ptr + d.offset, d.select))
            return True
        return False

    def _video(self, data, w, h, pitch):
        if data:
            self.w, self.h, self.pitch = w, h, pitch
            self.frame_bytes = ctypes.string_at(data, pitch * h)

    def _audio1(self, l, r):
        self.audio += int(l).to_bytes(2, "little", signed=True) + int(r).to_bytes(2, "little", signed=True)

    def _audio(self, data, frames):
        self.audio += ctypes.string_at(data, frames * 4)
        return frames

    def _state(self, port, device, index, id_):
        if port != 0 or device != 1:
            return 0
        for b in self.held:
            if RETRO_ID[b] == id_:
                return 1
        return 0

    def frame(self, buttons):
        self.held = set(buttons)
        self.audio = bytearray()
        self.lib.retro_run()
        return bytes(self.audio)

    def read(self, addr):
        for start, length, ptr, select in self.maps:
            if start <= addr < start + length and (not select or (addr & select) == (start & select)):
                return ctypes.cast(ptr + (addr - start), ctypes.POINTER(ctypes.c_uint8))[0]
        raise SetupError(f"address 0x{addr:04X} not in the core's memory map")

    def image(self):
        if self.frame_bytes is None:
            raise SetupError("no video frame yet")
        if self.fmt == 1:  # XRGB8888
            return Image.frombuffer("RGB", (self.w, self.h), self.frame_bytes, "raw", "BGRX", self.pitch, 1).copy()
        a = np.frombuffer(self.frame_bytes, dtype="<u2").reshape(self.h, self.pitch // 2)[:, :self.w].astype("uint32")
        if self.fmt == 2:  # RGB565
            r, g, b = (a >> 11) & 31, (a >> 5) & 63, a & 31
            rgb = np.stack([r * 255 // 31, g * 255 // 63, b * 255 // 31], axis=-1)
        else:              # 0RGB1555
            r, g, b = (a >> 10) & 31, (a >> 5) & 31, a & 31
            rgb = np.stack([r * 255 // 31, g * 255 // 31, b * 255 // 31], axis=-1)
        return Image.fromarray(rgb.astype("uint8"), "RGB")

    def close(self):
        try:
            self.lib.retro_unload_game()
            self.lib.retro_deinit()
        except Exception:
            pass


def image_stats(img):
    """colors: distinct colours on screen; chroma: pixels whose channels differ by > 40 (visible hue)."""
    a = np.asarray(img.convert("RGB"), dtype="int16")
    chroma = int(((a.max(axis=2) - a.min(axis=2)) > 40).sum())
    return {"colors": len(img.getcolors(1 << 16) or []), "chroma": chroma}


# ---------------------------------------------------------------- script runner
def parse_noi(path):
    syms = {}
    for line in Path(path).read_text().splitlines():
        p = line.split()
        if len(p) == 3 and p[0] == "DEF":
            try:
                syms[p[1]] = int(p[2], 16)
            except ValueError:
                pass
    return syms


def parse_fields(path):
    magic, fields, off = None, {}, 0
    for line in Path(path).read_text().splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        p = line.split()
        if p[0] == "magic":
            magic = p[1].encode()
            off = len(magic)
            continue
        size = int(p[1]) if len(p) > 1 else 1
        if size not in (1, 2):
            raise SetupError(f"{path}: field {p[0]} size must be 1 or 2")
        fields[p[0]] = (off, size)
        off += size
    if magic is None:
        raise SetupError(f"{path}: no magic line")
    return magic, fields


class Runner:
    def __init__(self, emu, addr, magic, fields, out, solutions, want_wav, max_frames):
        self.emu, self.addr, self.magic, self.fields = emu, addr, magic, fields
        self.out, self.solutions, self.max_frames = out, solutions, max_frames
        self.frames = 0
        self.fails = []
        self.log = []
        self.captures = []
        self.last_good = None
        self.idle = None
        self.audio_peak = 0
        self.audio_peak_run = 0
        self.wav = bytearray() if want_wav else None
        self.gif = None
        self.aborted = False
        self.checks = 0
        self.stats = {}

    def out_line(self, s):
        self.log.append(s)
        print(s, flush=True)

    def step(self, buttons=()):
        if self.frames >= self.max_frames:
            raise SetupError(f"frame budget of {self.max_frames} exhausted")
        pcm = self.emu.frame(set(buttons))
        self.frames += 1
        if pcm:
            peak = int(np.abs(np.frombuffer(pcm, dtype="<i2").astype("int32")).max())
            self.audio_peak = max(self.audio_peak, peak)
            self.audio_peak_run = max(self.audio_peak_run, peak)
            if self.wav is not None:
                self.wav += pcm
        if self.gif and self.frames % self.gif[1] == 0:
            self.gif[2].append(self.emu.image())

    def dbg_ok(self):
        return bytes(self.emu.read(self.addr + i) for i in range(len(self.magic))) == self.magic

    def field(self, name):
        if name == "frames":
            return self.frames
        if name == "audio.peak":
            return self.audio_peak
        if name.startswith("screen."):
            st = image_stats(self.emu.image())
            if name in ("screen.colors", "screen.chroma"):
                return st[name.split(".")[1]]
        if name not in self.fields:
            raise SetupError(f"unknown field {name!r}")
        if not self.dbg_ok():
            raise NoDebugBlock(f"debug block magic {self.magic.decode()} not found at 0x{self.addr:04X}")
        off, size = self.fields[name]
        v = self.emu.read(self.addr + off)
        if size == 2:
            v |= self.emu.read(self.addr + off + 1) << 8
        return v

    def cond(self, text):
        p = text.split()
        if len(p) != 3 or p[1] not in OPS:
            raise SetupError(f"bad condition {text!r} (want FIELD OP VALUE)")
        want = int(p[2], 0)
        got = self.field(p[0])
        return OPS[p[1]](got, want), got

    def fail(self, lineno, msg):
        self.fails.append({"line": lineno, "detail": msg, "frame": self.frames})
        self.out_line(f"FAIL line {lineno}: {msg} @frame {self.frames}")

    def until(self, text, limit, lineno):
        start = self.frames
        while True:
            try:
                ok, got = self.cond(text)
            except NoDebugBlock:
                ok, got = False, "no debug block"
            if ok:
                return True
            if self.frames - start >= limit:
                self.fail(lineno, f"until {text}: still {got} after {limit} frames")
                return False
            self.step()

    def shot(self, name, scale):
        img = self.emu.image()
        p = self.out / f"{name}.png"
        img.save(p)
        self.captures.append(p.name)
        self.stats[p.name] = image_stats(img)
        if scale > 1:
            q = self.out / f"{name}@{scale}x.png"
            img.resize((img.width * scale, img.height * scale), Image.NEAREST).save(q)
            self.captures.append(q.name)
        if not self.fails:
            self.last_good = p.name
        self.out_line(f"shot {p.name} @frame {self.frames}")

    def press(self, btns):
        self.step(btns)
        self.step(btns)
        self.step()

    def run(self, script):
        for lineno, raw in enumerate(Path(script).read_text().splitlines(), 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            cmd, _, rest = line.partition(" ")
            rest = rest.strip()
            try:
                if cmd == "wait":
                    for _ in range(int(rest)):
                        self.step()
                elif cmd in ("hold", "press"):
                    if cmd == "hold":
                        n, _, rest = rest.partition(" ")
                    btns = [b.strip().upper() for b in rest.split("+")]
                    bad = [b for b in btns if b not in BUTTONS]
                    if bad:
                        raise SetupError(f"unknown button {bad[0]!r}")
                    if cmd == "hold":
                        for _ in range(int(n)):
                            self.step(btns)
                    else:
                        self.press(btns)
                elif cmd == "until":
                    p = rest.split()
                    limit = int(p[3]) if len(p) > 3 else 600
                    if not self.until(" ".join(p[:3]), limit, lineno):
                        self.aborted = True
                        self.out_line("script stopped: an until timed out, later steps would be meaningless")
                        break
                elif cmd == "idle":
                    p = rest.split()
                    if len(p) != 3 or p[1] not in OPS or (p[0] not in self.fields):
                        raise SetupError(f"bad idle condition {rest!r}")
                    self.idle = rest
                elif cmd == "moves":
                    seq = rest
                    if seq.startswith("@"):
                        key = seq[1:]
                        if not self.solutions or key not in self.solutions:
                            raise SetupError(f"no solution {seq} (pass --solutions)")
                        seq = self.solutions[key]
                    if not self.idle:
                        raise SetupError("moves needs an idle condition first")
                    names = {"U": "UP", "D": "DOWN", "L": "LEFT", "R": "RIGHT"}
                    stopped = False
                    for ch in seq.upper():
                        if ch not in names:
                            raise SetupError(f"bad move {ch!r}")
                        self.press([names[ch]])
                        if not self.until(self.idle, 120, lineno):
                            stopped = True
                            break
                    self.out_line(f"moves {rest} ({len(seq)} steps) done @frame {self.frames}")
                    if stopped:
                        self.aborted = True
                        break
                elif cmd == "expect":
                    self.checks += 1
                    ok, got = self.cond(rest)
                    if ok:
                        self.out_line(f"ok   expect {rest} (got {got}) @frame {self.frames}")
                    else:
                        self.fail(lineno, f"expect {rest} (got {got})")
                elif cmd == "audio" and rest == "mark":
                    self.audio_peak = 0
                elif cmd in ("shot", "shot3x"):
                    self.shot(rest, 3 if cmd == "shot3x" else 1)
                elif cmd == "gif":
                    p = rest.split()
                    if p[0] == "start":
                        self.gif = (p[1], int(p[2]) if len(p) > 2 else 2, [])
                    elif p[0] == "stop" and self.gif:
                        name, every, frames = self.gif
                        if frames:
                            g = self.out / f"{name}.gif"
                            frames[0].save(g, save_all=True, append_images=frames[1:], loop=0,
                                           duration=round(every * 1000 / 59.73), optimize=False)
                            self.captures.append(g.name)
                            self.out_line(f"gif {g.name} ({len(frames)} frames)")
                        self.gif = None
                elif cmd == "peek":
                    vals = " ".join(f"{k}={self.field(k)}" for k in self.fields)
                    self.out_line(f"peek @frame {self.frames}: {vals}")
                elif cmd == "log":
                    self.out_line(f"log: {rest}")
                else:
                    raise SetupError(f"unknown command {cmd!r}")
            except SetupError as e:
                self.fail(lineno, str(e))
                self.aborted = True
                break
            except ValueError as e:
                self.fail(lineno, f"bad argument: {e}")
                self.aborted = True
                break


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", required=True)
    ap.add_argument("--script", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--noi", required=True)
    ap.add_argument("--fields", required=True)
    ap.add_argument("--emu", choices=("pyboy", "mgba"), default="pyboy")
    ap.add_argument("--model", choices=("auto", "dmg", "cgb"), default="auto")
    ap.add_argument("--core")
    ap.add_argument("--solutions")
    ap.add_argument("--wav", action="store_true")
    ap.add_argument("--json")
    ap.add_argument("--max-frames", type=int, default=20000)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    emu = None
    try:
        rom = out / Path(a.rom).name
        if Path(a.rom).resolve() != rom.resolve():
            shutil.copyfile(a.rom, rom)
        syms = parse_noi(a.noi)
        if "_dbg" not in syms:
            raise SetupError(f"symbol _dbg not in {a.noi}")
        magic, fields = parse_fields(a.fields)
        sols = json.loads(Path(a.solutions).read_text())["solutions"] if a.solutions else None
        emu = PyBoyBackend(rom, a.model, out) if a.emu == "pyboy" else LibretroBackend(rom, a.model, out, a.core)
        r = Runner(emu, syms["_dbg"], magic, fields, out, sols, a.wav, a.max_frames)
        r.out_line(f"run {Path(a.script).name} on {a.emu} ({emu.version}), model {a.model}, "
                   f"rom {rom.name}, _dbg 0x{syms['_dbg']:04X}")
        r.run(a.script)
    except SetupError as e:
        print(f"replay: setup error: {e}", file=sys.stderr)
        if emu:
            emu.close()
        return 1
    if r.wav:
        with wave.open(str(out / "audio.wav"), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(emu.sample_rate)
            w.writeframes(bytes(r.wav))
        r.captures.append("audio.wav")
    emu.close()
    ok = not r.fails and not r.aborted
    summary = {"ok": ok, "emu": a.emu, "emu_version": emu.version, "model": a.model, "script": Path(a.script).name,
               "frames": r.frames, "checks": r.checks, "fails": r.fails, "aborted": r.aborted,
               "audio_peak_max": r.audio_peak_run, "captures": r.captures, "capture_stats": r.stats, "last_good_frame": r.last_good,
               "seconds": round(time.time() - t0, 2)}
    (out / "log.txt").write_text("\n".join(r.log) + "\n")
    if a.json:
        Path(a.json).write_text(json.dumps(summary, indent=1) + "\n")
    print(f"{'PASS' if ok else 'FAIL'} {Path(a.script).name} [{a.emu}/{a.model}] {r.frames} frames, "
          f"{r.checks} expects, {len(r.fails)} failed")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
