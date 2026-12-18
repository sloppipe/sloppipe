"""Headless TIC-80 replay runner with read-only state observation (the TIC-80 libretro core via ctypes).

    python harness/replay.py --cart GAME.tic --fields dbgfields.txt --script S.txt --out DIR
                             --core tic80_libretro.so [--wav] [--json summary.json] [--max-frames N]

Adapted from the NES kit's libretro host (platforms/nes/harness/replay.py), kept separate from it.
The cart is copied into DIR and the core's system/save directory is DIR, so nothing (pmem saves)
lands next to the original. The game writes a debug block into free RAM at the address named in
dbgfields.txt (`addr 0x17F00`, inside TIC-80's free RAM 0x14EA4-0x17FFF) and this runner only ever
reads it through retro_get_memory_data(SYSTEM_RAM): it has no write path into emulated memory.
The frontend offers no frame-time callback, so the core advances its clock by exactly 1/60 s per
retro_run: time() and music timing are deterministic per frame.

Script language (one command per line, '#' comments; timing unit = emulated frames, 60 per second):
  wait N                         run N frames with no buttons
  hold N BTN[+BTN..]             hold buttons for N frames (A B X Y UP DOWN LEFT RIGHT; A = Z key)
  press BTN[+BTN..]              2 frames down, 1 frame up
  holdu BTN[+BTN..] FIELD OP V [MAX]   hold buttons until the condition is true (MAX default 300)
  until FIELD OP V [MAX]         run frames until true (MAX default 600); a timeout stops the script
  chase FX FY FIELD OP V [MAX]   steer the d-pad toward the point (FX, FY) read from the debug
                                 block each frame (0xFFFF = no target: no input) until the condition
                                 holds (MAX default 900). Input comes from observation; nothing is written.
  dodge FX FY FIELD OP V [MAX]   like chase, but steer away from the hazard at fields (mx, my) while
                                 it is closer than 20 px
  expect FIELD OP V              check; a failure is recorded and the script continues
  audio mark                     reset audio.peak and audio.clip
  shot NAME | shot3x NAME        save DIR/NAME.png (shot3x also NAME@3x.png, nearest neighbour)
  gif start NAME [EVERY] | gif stop
  peek | log TEXT
FIELDS: debug-block names from dbgfields.txt (`name size[s]`, size 1, 2 or 4), plus frames,
screen.colors (distinct colours on screen), audio.peak (0..32767 since mark), audio.clip (samples
at full scale since mark), ram:ADDR (one raw RAM byte; prefer debug-block fields).
OPS: == != < <= > >=. Exit 0 all checks passed, 2 a check failed, 1 setup error.
The summary carries a run digest (sha256 over every frame's picture, audio and debug block):
two runs of the same cart and script must give the same digest.
"""
import argparse
import ctypes
import hashlib
import json
import shutil
import sys
import time
import wave
from pathlib import Path

import numpy as np
from PIL import Image

BUTTONS = ("A", "B", "X", "Y", "UP", "DOWN", "LEFT", "RIGHT")
# The core maps TIC-80 A <- RETRO_DEVICE_ID_JOYPAD_B (0), B <- JOYPAD_A (8), X <- JOYPAD_Y (1), Y <- JOYPAD_X (9).
RETRO_ID = {"A": 0, "X": 1, "UP": 4, "DOWN": 5, "LEFT": 6, "RIGHT": 7, "B": 8, "Y": 9}
OPS = {"==": lambda a, b: a == b, "!=": lambda a, b: a != b, "<": lambda a, b: a < b,
       "<=": lambda a, b: a <= b, ">": lambda a, b: a > b, ">=": lambda a, b: a >= b}
RAM_SIZE = 0x18000
FREE_RAM = (0x14EA4, 0x18000)
NONE = 0xFFFF

# Core options: crop the decorative border (240x136 picture), no software mouse cursor.
CORE_VARS = {b"tic80_crop_border": b"enabled", b"tic80_mouse_cursor": b"disabled",
             b"tic80_pointer_device": b"mouse"}


class SetupError(Exception):
    pass


class NoDebugBlock(SetupError):
    """The game has not written its debug block yet (still booting)."""


class GameInfo(ctypes.Structure):
    _fields_ = [("path", ctypes.c_char_p), ("data", ctypes.c_void_p), ("size", ctypes.c_size_t),
                ("meta", ctypes.c_char_p)]


class SystemInfo(ctypes.Structure):
    _fields_ = [("library_name", ctypes.c_char_p), ("library_version", ctypes.c_char_p),
                ("valid_extensions", ctypes.c_char_p), ("need_fullpath", ctypes.c_bool),
                ("block_extract", ctypes.c_bool)]


class Geometry(ctypes.Structure):
    _fields_ = [("base_width", ctypes.c_uint), ("base_height", ctypes.c_uint), ("max_width", ctypes.c_uint),
                ("max_height", ctypes.c_uint), ("aspect_ratio", ctypes.c_float)]


class Timing(ctypes.Structure):
    _fields_ = [("fps", ctypes.c_double), ("sample_rate", ctypes.c_double)]


class AVInfo(ctypes.Structure):
    _fields_ = [("geometry", Geometry), ("timing", Timing)]


class Variable(ctypes.Structure):
    _fields_ = [("key", ctypes.c_char_p), ("value", ctypes.c_char_p)]


ENV_CB = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_uint, ctypes.c_void_p)
VIDEO_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_size_t)
AUDIO_CB = ctypes.CFUNCTYPE(None, ctypes.c_int16, ctypes.c_int16)
AUDIO_BATCH_CB = ctypes.CFUNCTYPE(ctypes.c_size_t, ctypes.POINTER(ctypes.c_int16), ctypes.c_size_t)
POLL_CB = ctypes.CFUNCTYPE(None)
STATE_CB = ctypes.CFUNCTYPE(ctypes.c_int16, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint)
RETRO_MEMORY_SYSTEM_RAM = 2


class Core:
    """Minimal libretro frontend: no window, no audio device, joypad 1 only, no frame-time callback."""

    def __init__(self, cart, core, out):
        if not core or not Path(core).is_file():
            raise SetupError(f"libretro core not found: {core}")
        self.lib = ctypes.CDLL(str(core))
        self.held = set()
        self.frame_bytes = None
        self.fmt = 0
        self.w = self.h = self.pitch = 0
        self.audio = bytearray()
        self.shutdown = False
        self.var_bufs = {k: ctypes.create_string_buffer(v) for k, v in CORE_VARS.items()}
        self.sysdir = ctypes.create_string_buffer(str(out).encode())
        self.cbs = [ENV_CB(self._env), VIDEO_CB(self._video), AUDIO_CB(self._audio1),
                    AUDIO_BATCH_CB(self._audio), POLL_CB(lambda: None), STATE_CB(self._state)]
        L = self.lib
        L.retro_set_environment(self.cbs[0])
        L.retro_init()
        L.retro_set_video_refresh(self.cbs[1])
        L.retro_set_audio_sample(self.cbs[2])
        L.retro_set_audio_sample_batch(self.cbs[3])
        L.retro_set_input_poll(self.cbs[4])
        L.retro_set_input_state(self.cbs[5])
        si = SystemInfo()
        L.retro_get_system_info(ctypes.byref(si))
        self.name = si.library_name.decode()
        self.version = f"{self.name} {si.library_version.decode().strip()}"
        data = Path(cart).read_bytes()
        self.cart_buf = ctypes.create_string_buffer(data, len(data))
        self.cart_path = ctypes.create_string_buffer(str(cart).encode())
        gi = GameInfo(ctypes.cast(self.cart_path, ctypes.c_char_p), ctypes.cast(self.cart_buf, ctypes.c_void_p),
                      len(data), None)
        L.retro_load_game.restype = ctypes.c_bool
        if not L.retro_load_game(ctypes.byref(gi)):
            raise SetupError("retro_load_game failed (not a valid .tic cart?)")
        L.retro_set_controller_port_device(0, 1)            # RETRO_DEVICE_JOYPAD
        av = AVInfo()
        L.retro_get_system_av_info(ctypes.byref(av))
        self.sample_rate = int(round(av.timing.sample_rate))
        self.fps = av.timing.fps
        L.retro_get_memory_data.restype = ctypes.c_void_p
        L.retro_get_memory_size.restype = ctypes.c_size_t

    def ram(self):
        # Asked every read: the core owns this memory and the pointer is only valid while the cart is loaded.
        p = self.lib.retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)
        n = self.lib.retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)
        if not p or n < RAM_SIZE:
            raise SetupError(f"{self.name}: no {RAM_SIZE} byte system RAM via retro_get_memory_data (got {n})")
        return p

    def _env(self, cmd, data):
        if cmd == 10:      # SET_PIXEL_FORMAT
            self.fmt = ctypes.cast(data, ctypes.POINTER(ctypes.c_uint)).contents.value
            return True
        if cmd in (9, 31):  # GET_SYSTEM_DIRECTORY / GET_SAVE_DIRECTORY
            ctypes.cast(data, ctypes.POINTER(ctypes.c_void_p))[0] = ctypes.cast(self.sysdir, ctypes.c_void_p).value
            return True
        if cmd == 15:      # GET_VARIABLE
            v = ctypes.cast(data, ctypes.POINTER(Variable)).contents
            if v.key in self.var_bufs:
                v.value = ctypes.cast(self.var_bufs[v.key], ctypes.c_char_p)
                return True
            return False
        if cmd == 17:      # GET_VARIABLE_UPDATE
            ctypes.cast(data, ctypes.POINTER(ctypes.c_bool))[0] = False
            return True
        if cmd == 3:       # GET_CAN_DUPE
            ctypes.cast(data, ctypes.POINTER(ctypes.c_bool))[0] = True
            return True
        if cmd == 7:       # SHUTDOWN (the cart called exit())
            self.shutdown = True
            return True
        return False       # incl. SET_FRAME_TIME_CALLBACK (21): the core then uses a fixed 1/60 s clock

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
        return 1 if any(RETRO_ID[b] == id_ for b in self.held) else 0

    def frame(self, buttons):
        self.held = set(buttons)
        self.audio = bytearray()
        self.lib.retro_run()
        return bytes(self.audio)

    def read(self, addr, n=1):
        if not (0 <= addr and addr + n <= RAM_SIZE):
            raise SetupError(f"address 0x{addr:05X} is outside the {RAM_SIZE} byte TIC-80 RAM")
        return ctypes.string_at(self.ram() + addr, n)

    def image(self):
        if self.frame_bytes is None:
            raise SetupError("no video frame yet")
        if self.fmt != 1:
            raise SetupError(f"unexpected pixel format {self.fmt} (the TIC-80 core asks for XRGB8888)")
        return Image.frombuffer("RGB", (self.w, self.h), self.frame_bytes, "raw", "BGRX", self.pitch, 1).copy()

    def close(self):
        try:
            self.lib.retro_unload_game()
            self.lib.retro_deinit()
        except Exception:
            pass


def image_stats(img):
    a = np.asarray(img.convert("RGB"))
    return {"colors": len(img.getcolors(1 << 16) or []), "mean": round(float(a.mean()), 1),
            "size": [img.width, img.height]}


def parse_fields(path):
    magic, addr, fields, off = None, None, {}, 0
    for line in Path(path).read_text().splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        p = line.split()
        if p[0] == "magic":
            magic = p[1].encode()
            off = len(magic)
            continue
        if p[0] == "addr":
            addr = int(p[1], 0)
            continue
        spec = p[1] if len(p) > 1 else "1"
        signed = spec.endswith("s")
        size = int(spec.rstrip("s"))
        if size not in (1, 2, 4):
            raise SetupError(f"{path}: field {p[0]} size must be 1, 2 or 4")
        fields[p[0]] = (off, size, signed)
        off += size
    if magic is None or addr is None:
        raise SetupError(f"{path}: needs a 'magic' and an 'addr' line")
    if not (FREE_RAM[0] <= addr and addr + off <= FREE_RAM[1]):
        raise SetupError(f"{path}: block 0x{addr:05X}+{off} is outside TIC-80 free RAM "
                         f"0x{FREE_RAM[0]:05X}-0x{FREE_RAM[1] - 1:05X}")
    return magic, addr, fields, off


class Runner:
    def __init__(self, emu, addr, magic, fields, size, out, want_wav, max_frames):
        self.emu, self.addr, self.magic, self.fields, self.size = emu, addr, magic, fields, size
        self.out, self.max_frames = out, max_frames
        self.frames = 0
        self.fails = []
        self.log = []
        self.captures = []
        self.last_good = None
        self.audio_peak = self.audio_peak_run = 0
        self.audio_clip = self.audio_clip_run = 0
        self.audio_samples = 0
        self.wav = bytearray() if want_wav else None
        self.gif = None
        self.aborted = False
        self.checks = 0
        self.stats = {}
        self.fail_shot = None
        self.digest = hashlib.sha256()
        self.trace = None                  # list of per-frame (video, audio, debug block) hashes with --trace

    def out_line(self, s):
        self.log.append(s)
        print(s, flush=True)

    def step(self, buttons=()):
        if self.frames >= self.max_frames:
            raise SetupError(f"frame budget of {self.max_frames} exhausted")
        if self.emu.shutdown:
            raise SetupError("the cart asked the frontend to shut down (exit())")
        pcm = self.emu.frame(set(buttons))
        self.frames += 1
        if pcm:
            a = np.abs(np.frombuffer(pcm, dtype="<i2").astype("int32"))
            peak = int(a.max())
            clip = int((a >= 32767).sum())
            self.audio_peak = max(self.audio_peak, peak)
            self.audio_peak_run = max(self.audio_peak_run, peak)
            self.audio_clip += clip
            self.audio_clip_run += clip
            self.audio_samples += a.size
            if self.wav is not None:
                self.wav += pcm
        parts = (self.emu.frame_bytes or b"", pcm, self.emu.read(self.addr, self.size))
        for x in parts:
            self.digest.update(x)
        if self.trace is not None:
            self.trace.append(" ".join(hashlib.sha256(x).hexdigest()[:10] for x in parts))
        if self.gif and self.frames % self.gif[1] == 0:
            self.gif[2].append(self.emu.image())

    def dbg_ok(self):
        return self.emu.read(self.addr, len(self.magic)) == self.magic

    def field(self, name):
        if name == "frames":
            return self.frames
        if name == "audio.peak":
            return self.audio_peak
        if name == "audio.clip":
            return self.audio_clip
        if name == "screen.colors":
            return image_stats(self.emu.image())["colors"]
        if name.startswith("ram:"):                  # raw RAM byte, e.g. ram:0x0FF80 (read-only)
            return self.emu.read(int(name[4:], 0))[0]
        if name not in self.fields:
            raise SetupError(f"unknown field {name!r}")
        if not self.dbg_ok():
            raise NoDebugBlock(f"debug block magic {self.magic.decode()} not found at 0x{self.addr:05X}")
        off, size, signed = self.fields[name]
        return int.from_bytes(self.emu.read(self.addr + off, size), "little", signed=signed)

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
        if self.fail_shot is None:
            try:
                p = self.out / f"fail_line{lineno}.png"
                self.emu.image().save(p)
                self.fail_shot = p.name
                self.captures.append(p.name)
            except SetupError:
                pass

    def until(self, text, limit, lineno, buttons=(), chase=None, avoid=0):
        start = self.frames
        while True:
            try:
                ok, got = self.cond(text)
            except NoDebugBlock:
                ok, got = False, "no debug block"
            if ok:
                return True
            if self.frames - start >= limit:
                kind = ("dodge" if avoid else "chase") if chase else ("holdu" if buttons else "until")
                self.fail(lineno, f"{kind} {text}: still {got} after {limit} frames")
                return False
            if chase:
                buttons = self.steer(*chase, avoid=avoid)
            self.step(buttons)

    def steer(self, fx, fy, avoid=0):
        """D-pad toward the observed target; dead zone of 1 px so the player doesn't jitter.
        With avoid > 0 (the `dodge` command) a hazard at (mx, my) closer than `avoid` px wins: steer
        straight away from it instead."""
        tx, ty, px, py = self.field(fx), self.field(fy), self.field("px"), self.field("py")
        if avoid:
            mx, my = self.field("mx"), self.field("my")
            if mx != NONE and (mx - px) ** 2 + (my - py) ** 2 < avoid * avoid:
                tx, ty = px - (mx - px) * 4, py - (my - py) * 4
        if tx == NONE or ty == NONE:
            return ()
        b = []
        if tx < px - 1:
            b.append("LEFT")
        elif tx > px + 1:
            b.append("RIGHT")
        if ty < py - 1:
            b.append("UP")
        elif ty > py + 1:
            b.append("DOWN")
        return tuple(b)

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

    def buttons(self, text):
        btns = [b.strip().upper() for b in text.split("+")]
        bad = [b for b in btns if b not in BUTTONS]
        if bad:
            raise SetupError(f"unknown button {bad[0]!r}")
        return btns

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
                elif cmd == "hold":
                    n, _, b = rest.partition(" ")
                    btns = self.buttons(b)
                    for _ in range(int(n)):
                        self.step(btns)
                elif cmd == "press":
                    btns = self.buttons(rest)
                    self.step(btns)
                    self.step(btns)
                    self.step()
                elif cmd in ("until", "holdu", "chase", "dodge"):
                    p = rest.split()
                    btns, chase = (), None
                    if cmd == "holdu":
                        btns, p = self.buttons(p[0]), p[1:]
                    if cmd in ("chase", "dodge"):
                        chase, p = (p[0], p[1]), p[2:]
                    default = {"holdu": 300, "until": 600, "chase": 900, "dodge": 900}[cmd]
                    limit = int(p[3]) if len(p) > 3 else default
                    if not self.until(" ".join(p[:3]), limit, lineno, btns, chase, 20 if cmd == "dodge" else 0):
                        self.aborted = True
                        self.out_line("script stopped: a wait timed out, later steps would be meaningless")
                        break
                elif cmd == "expect":
                    self.checks += 1
                    ok, got = self.cond(rest)
                    if ok:
                        self.out_line(f"ok   expect {rest} (got {got}) @frame {self.frames}")
                    else:
                        self.fail(lineno, f"expect {rest} (got {got})")
                elif cmd == "audio" and rest == "mark":
                    self.audio_peak = self.audio_clip = 0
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
                                           duration=round(every * 1000 / 60), optimize=False)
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
            except (ValueError, IndexError) as e:
                self.fail(lineno, f"bad argument: {e}")
                self.aborted = True
                break


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cart", required=True)
    ap.add_argument("--fields", required=True)
    ap.add_argument("--script", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--core", required=True)
    ap.add_argument("--wav", action="store_true")
    ap.add_argument("--json")
    ap.add_argument("--max-frames", type=int, default=20000)
    ap.add_argument("--trace", help="write one line per frame: hashes of picture, audio, debug block "
                                    "(diff two traces to find where runs diverge)")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    emu = None
    try:
        cart = out / Path(a.cart).name
        if Path(a.cart).resolve() != cart.resolve():
            shutil.copyfile(a.cart, cart)
        magic, addr, fields, size = parse_fields(a.fields)
        emu = Core(cart, a.core, out)
        r = Runner(emu, addr, magic, fields, size, out, a.wav, a.max_frames)
        if a.trace:
            r.trace = []
        r.out_line(f"run {Path(a.script).name} on {emu.version} ({emu.sample_rate} Hz, {emu.fps:.3f} fps), "
                   f"cart {cart.name}, debug block 0x{addr:05X} ({size} bytes)")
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
    summary = {"ok": ok, "core": emu.name, "emu_version": emu.version, "script": Path(a.script).name,
               "frames": r.frames, "checks": r.checks, "fails": r.fails, "aborted": r.aborted,
               "audio_peak_max": r.audio_peak_run, "audio_clip_samples": r.audio_clip_run,
               "audio_samples": r.audio_samples, "captures": r.captures, "capture_stats": r.stats,
               "last_good_frame": r.last_good, "digest": r.digest.hexdigest(),
               "seconds": round(time.time() - t0, 2)}
    (out / "log.txt").write_text("\n".join(r.log) + "\n")
    if a.trace:
        Path(a.trace).write_text("".join(f"{i + 1} {t}\n" for i, t in enumerate(r.trace)))
    if a.json:
        Path(a.json).write_text(json.dumps(summary, indent=1) + "\n")
    print(f"{'PASS' if ok else 'FAIL'} {Path(a.script).name} [{emu.name}] {r.frames} frames, "
          f"{r.checks} expects, {len(r.fails)} failed, audio peak {r.audio_peak_run}, digest {r.digest.hexdigest()[:12]}")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
