"""Headless Atari 2600 replay runner with read-only RAM observation (Stella libretro cores via ctypes).

    python harness/replay.py --rom GAME.bin --sym GAME.sym --fields dbgfields.txt --script S.txt
                             --out DIR --core stella_libretro.so [--wav] [--json summary.json]
                             [--max-frames N]

Adapted from the NES kit's libretro host (platforms/nes/harness/replay.py), kept separate from it.
Any Atari 2600 libretro core works; the kit pins Stella 7.0 and stella2014 and runs every script
on both. The ROM is copied into DIR first and the core's system/save directory is DIR.

Observation: the 2600 has 128 bytes of RAM ($80-$FF) and no room for a debug block, so fields are
the game's own variables, named in dbgfields.txt and resolved through the DASM symbol file (-s).
They are read with retro_get_memory_data(SYSTEM_RAM) + ctypes.string_at only: this runner has no
write path into emulated memory. (Stella 7's core copies RAM out after each frame and back in
before the next, so a frontend that wrote into that buffer would change the game. We never do.)

Script language (one command per line, '#' comments; timing unit = emulated frames, NTSC ~60 Hz):
  wait N                         run N frames with nothing pressed
  hold N BTN[+BTN..]             hold for N frames. BTN: UP DOWN LEFT RIGHT FIRE (joystick 1),
                                 RESET SELECT (console switches, held like the real levers)
  press BTN[+BTN..]              2 frames down, 1 frame up
  holdu BTN[+BTN..] FIELD OP V [MAX]   hold until the condition is true (MAX default 300)
  until FIELD OP V [MAX]         run frames until true (MAX default 600); a timeout stops the script
  dodge FIELD OP V [MAX]         steer the joystick away from the falling hazards declared in
                                 dbgfields.txt until the condition holds (MAX default 1800)
  chase FIELD OP V [MAX]         steer toward the lowest falling hazard (walk into it on purpose)
  expect FIELD OP V              check; a failure is recorded and the script continues
  audio mark                     reset audio.peak and audio.clip
  shot NAME | shot3x NAME        save DIR/NAME.png (shot3x also NAME@3x.png: 3x tall, 6x wide,
                                 because 2600 pixels are about twice as wide as tall)
  gif start NAME [EVERY] | gif stop
  peek | log TEXT
FIELDS: names from dbgfields.txt, plus frames (frames run), screen.colors (distinct colours on
screen), audio.peak (0..32767 since mark), audio.clip (samples at full scale since mark),
ram:ADDR (one raw RAM byte, e.g. ram:0xD4).
OPS: == != < <= > >=. Exit 0 all checks passed, 2 a check failed, 1 setup error.
The summary carries a run digest: sha256 over the RAM, audio and picture of every frame from the
first frame the magic byte is set (power-on RAM is random in Stella, so earlier frames are not
comparable). Two runs of the same ROM and script on the same core must give the same digest. A game
whose first frame waits on the power-on RIOT timer starts 0-13 frames late at random under Stella 7
and fails that; the starter sets TIM64T in its init for this reason.

dbgfields.txt:
  magic SYMBOL VALUE             the game sets SYMBOL to VALUE once its init ran; fields read as
                                 "not booted" until then (power-on RAM is random in Stella)
  NAME [SYMBOL] [TYPE]           TYPE u8 (default), s8, u16 (little-endian), bcd3 (3 bytes BCD,
                                 most significant first, as the bB score); SYMBOL defaults to NAME
  player XFIELD WIDTH [MIN MAX]  the player's left edge and walk range (default 0..152), for dodge/chase
  hazard XFIELD YFIELD WIDTH [NUSIZFIELD]   a falling object; NUSIZFIELD holds its NUSIZ copies
  ground Y                       hazards at y >= Y are on the ground (no longer a threat)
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

# RetroPad ids as both Stella cores map them: B = joystick fire, SELECT/START = console Select/Reset.
RETRO_ID = {"FIRE": 0, "SELECT": 2, "RESET": 3, "UP": 4, "DOWN": 5, "LEFT": 6, "RIGHT": 7}
BUTTONS = tuple(RETRO_ID)
OPS = {"==": lambda a, b: a == b, "!=": lambda a, b: a != b, "<": lambda a, b: a < b,
       "<=": lambda a, b: a <= b, ">": lambda a, b: a > b, ">=": lambda a, b: a >= b}
TYPES = {"u8": 1, "s8": 1, "u16": 2, "bcd3": 3}
# NUSIZ low 3 bits -> copy offsets in pixels (one copy, two close/medium/wide, three close/medium).
NUSIZ_COPIES = {0: (0,), 1: (0, 16), 2: (0, 32), 3: (0, 16, 32), 4: (0, 64), 5: (0,), 6: (0, 32, 64), 7: (0,)}

# Core options: NTSC, standard palette, no TV filter, no phosphor blending, no overscan crop, mono.
CORE_VARS = {
    b"stella_console": b"ntsc", b"stella_palette": b"standard", b"stella_filter": b"disabled",
    b"stella_crop_hoverscan": b"disabled", b"stella_stereo": b"off", b"stella_phosphor": b"off",
    b"stella2014_color_depth": b"24bit", b"stella2014_palette": b"standard",
    b"stella2014_mix_frames": b"disabled", b"stella2014_low_pass_filter": b"disabled",
}


class SetupError(Exception):
    pass


class NotBooted(SetupError):
    """The game has not set its magic byte yet (still booting)."""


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
    """Minimal libretro frontend: no window, no audio device, joystick 1 + console switches."""

    def __init__(self, rom, core, out):
        if not core or not Path(core).is_file():
            raise SetupError(f"libretro core not found: {core}")
        self.lib = ctypes.CDLL(str(core))
        self.held = set()
        self.frame_bytes = None
        self.fmt = 0
        self.w = self.h = self.pitch = 0
        self.audio = bytearray()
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
        data = Path(rom).read_bytes()
        self.rom_buf = ctypes.create_string_buffer(data, len(data))
        self.rom_path = ctypes.create_string_buffer(str(rom).encode())
        gi = GameInfo(ctypes.cast(self.rom_path, ctypes.c_char_p), ctypes.cast(self.rom_buf, ctypes.c_void_p),
                      len(data), None)
        L.retro_load_game.restype = ctypes.c_bool
        if not L.retro_load_game(ctypes.byref(gi)):
            raise SetupError("retro_load_game failed")
        L.retro_set_controller_port_device(0, 1)            # RETRO_DEVICE_JOYPAD (joystick)
        av = AVInfo()
        L.retro_get_system_av_info(ctypes.byref(av))
        self.sample_rate = int(round(av.timing.sample_rate))
        self.fps = av.timing.fps
        L.retro_get_memory_data.restype = ctypes.c_void_p
        L.retro_get_memory_size.restype = ctypes.c_size_t
        self.ram = L.retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)
        self.ram_size = L.retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)
        if not self.ram or self.ram_size != 128:
            raise SetupError(f"{self.name}: no 128-byte RIOT RAM via retro_get_memory_data (got {self.ram_size})")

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
        return 1 if any(RETRO_ID[b] == id_ for b in self.held) else 0

    def frame(self, buttons):
        self.held = set(buttons)
        self.audio = bytearray()
        self.lib.retro_run()
        return bytes(self.audio)

    def ram_bytes(self):
        """A copy of the 128 bytes of RIOT RAM ($80-$FF). Read only."""
        return ctypes.string_at(self.ram, 128)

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
    a = np.asarray(img.convert("RGB"))
    return {"colors": len(img.getcolors(1 << 16) or []), "mean": round(float(a.mean()), 1)}


def scale3x(img):
    """3x tall, 6x wide: 2600 pixels are about twice as wide as tall on a TV (Stella cores emit
    160 columns per line; a core that already doubles the width gets 3x both ways)."""
    sx = 6 if img.width <= 200 else 3
    return img.resize((img.width * sx, img.height * 3), Image.NEAREST)


def parse_sym(path):
    """DASM -s symbol file: 'name   00d4   (R )'."""
    syms = {}
    for line in Path(path).read_text().splitlines():
        p = line.split()
        if len(p) >= 2 and not line.startswith("---"):
            try:
                syms[p[0]] = int(p[1], 16)
            except ValueError:
                pass
    return syms


def parse_fields(path, syms):
    magic, fields, player, hazards, ground = None, {}, None, [], 255
    for n, line in enumerate(Path(path).read_text().splitlines(), 1):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        p = line.split()

        def addr(sym):
            if sym.lower().startswith("0x") or sym.startswith("$"):
                return int(sym.replace("$", "0x"), 16)
            if sym not in syms:
                raise SetupError(f"{path}:{n}: symbol {sym!r} is not in the DASM symbol file")
            return syms[sym]

        if p[0] == "magic":
            magic = (addr(p[1]), int(p[2], 0))
        elif p[0] == "player":
            player = (p[1], int(p[2]), int(p[3]) if len(p) > 4 else 0, int(p[4]) if len(p) > 4 else 152)
        elif p[0] == "hazard":
            hazards.append((p[1], p[2], int(p[3]), p[4] if len(p) > 4 else None))
        elif p[0] == "ground":
            ground = int(p[1])
        else:
            sym = p[1] if len(p) > 1 and p[1] not in TYPES else p[0]
            typ = p[-1] if p[-1] in TYPES else "u8"
            a = addr(sym)
            if not (0x80 <= a and a + TYPES[typ] - 1 <= 0xFF):
                raise SetupError(f"{path}:{n}: {sym} = ${a:04X} is not in RIOT RAM ($80-$FF)")
            fields[p[0]] = (a, typ)
    if magic is None:
        raise SetupError(f"{path}: no magic line")
    for name in [x for h in hazards for x in h[:2]] + ([player[0]] if player else []):
        if name not in fields:
            raise SetupError(f"{path}: player/hazard field {name!r} is not declared")
    return magic, fields, player, hazards, ground


class Runner:
    def __init__(self, emu, fieldspec, out, want_wav, max_frames):
        self.emu = emu
        self.magic, self.fields, self.player, self.hazards, self.ground = fieldspec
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
        self.digest_from = None
        self.ram = bytes(128)

    def out_line(self, s):
        self.log.append(s)
        print(s, flush=True)

    def step(self, buttons=()):
        if self.frames >= self.max_frames:
            raise SetupError(f"frame budget of {self.max_frames} exhausted")
        pcm = self.emu.frame(set(buttons))
        self.frames += 1
        self.ram = self.emu.ram_bytes()
        if self.digest_from is None and self.booted():
            self.digest_from = self.frames
        if self.digest_from is not None:
            self.digest.update(self.ram)
            self.digest.update(pcm)
            if self.emu.frame_bytes:
                self.digest.update(self.emu.frame_bytes)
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
        if self.gif and self.frames % self.gif[1] == 0:
            self.gif[2].append(scale3x(self.emu.image()))

    def booted(self):
        addr, val = self.magic
        return self.ram[addr - 0x80] == val

    def field(self, name):
        if name == "frames":
            return self.frames
        if name == "audio.peak":
            return self.audio_peak
        if name == "audio.clip":
            return self.audio_clip
        if name == "screen.colors":
            return image_stats(self.emu.image())["colors"]
        if name.startswith("ram:"):                  # raw RIOT RAM byte, e.g. ram:0xD4 (read-only)
            a = int(name[4:], 0)
            if not 0x80 <= a <= 0xFF:
                raise SetupError(f"ram:{name[4:]} is outside RIOT RAM $80-$FF")
            return self.ram[a - 0x80]
        if name not in self.fields:
            raise SetupError(f"unknown field {name!r}")
        if not self.booted():
            raise NotBooted(f"magic byte not set yet (${self.magic[0]:02X} != ${self.magic[1]:02X})")
        a, typ = self.fields[name]
        raw = self.ram[a - 0x80:a - 0x80 + TYPES[typ]]
        if typ == "u8":
            return raw[0]
        if typ == "s8":
            return int.from_bytes(raw, "little", signed=True)
        if typ == "u16":
            return int.from_bytes(raw, "little")
        return int(raw.hex()) if raw.hex().isdigit() else -1    # bcd3: 0x00 0x12 0x34 -> 1234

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
                scale3x(self.emu.image()).save(p)
                self.fail_shot = p.name
                self.captures.append(p.name)
            except SetupError:
                pass

    def threats(self):
        """Falling hazard copies as (left, right, y), lowest (closest to the ground) first."""
        out = []
        for xf, yf, w, nf in self.hazards:
            x, y = self.field(xf), self.field(yf)
            if y <= 0 or y >= self.ground:
                continue
            for off in NUSIZ_COPIES[(self.field(nf) & 7) if nf else 0]:
                out.append((x + off, x + off + w, y))
        return sorted(out, key=lambda t: -t[2])

    def steer(self, mode):
        if not self.player:
            raise SetupError("dodge/chase need a `player` line in dbgfields.txt")
        px = self.field(self.player[0])
        pw = self.player[1]
        hz = self.threats()
        if mode == "chase":
            if not hz:
                return ()
            c = (hz[0][0] + hz[0][1]) / 2
            return ("LEFT",) if c < px + pw / 2 - 1 else (("RIGHT",) if c > px + pw / 2 + 1 else ())
        # dodge: the danger is any copy overlapping [px - m, px + pw + m]; walk to the nearest
        # side that is clear of every copy that is coming down.
        m = 6
        danger = [h for h in hz if h[0] < px + pw + m and h[1] > px - m and h[2] > self.ground // 3]
        if not danger:
            return ()
        lo = min(h[0] for h in danger)
        hi = max(h[1] for h in danger)
        left_target, right_target = lo - pw - m, hi + m
        go_left = (px - left_target) <= (right_target - px)
        if left_target < self.player[2]:
            go_left = False
        if right_target > self.player[3]:
            go_left = True
        return ("LEFT",) if go_left else ("RIGHT",)

    def until(self, text, limit, lineno, buttons=(), mode=None):
        start = self.frames
        while True:
            try:
                ok, got = self.cond(text)
            except NotBooted:
                ok, got = False, "not booted"
            if ok:
                return True
            if self.frames - start >= limit:
                self.fail(lineno, f"{mode or ('holdu' if buttons else 'until')} {text}: still {got} after {limit} frames")
                return False
            if mode:
                try:
                    buttons = self.steer(mode)
                except NotBooted:
                    buttons = ()
            self.step(buttons)

    def shot(self, name, scale):
        img = self.emu.image()
        p = self.out / f"{name}.png"
        img.save(p)
        self.captures.append(p.name)
        self.stats[p.name] = image_stats(img)
        if scale > 1:
            q = self.out / f"{name}@3x.png"
            scale3x(img).save(q)
            self.captures.append(q.name)
        if not self.fails:
            self.last_good = p.name
        self.out_line(f"shot {p.name} @frame {self.frames}")

    def buttons(self, text):
        btns = [b.strip().upper() for b in text.split("+")]
        bad = [b for b in btns if b not in BUTTONS]
        if bad:
            raise SetupError(f"unknown button {bad[0]!r} (have {', '.join(BUTTONS)})")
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
                elif cmd in ("until", "holdu", "dodge", "chase"):
                    p = rest.split()
                    btns = ()
                    if cmd == "holdu":
                        btns, p = self.buttons(p[0]), p[1:]
                    default = {"holdu": 300, "until": 600, "dodge": 1800, "chase": 900}[cmd]
                    limit = int(p[3]) if len(p) > 3 else default
                    mode = cmd if cmd in ("dodge", "chase") else None
                    if not self.until(" ".join(p[:3]), limit, lineno, btns, mode):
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
    ap.add_argument("--rom", required=True)
    ap.add_argument("--sym", required=True)
    ap.add_argument("--fields", required=True)
    ap.add_argument("--script", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--core", required=True)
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
        spec = parse_fields(a.fields, parse_sym(a.sym))
        emu = Core(rom, a.core, out)
        r = Runner(emu, spec, out, a.wav, a.max_frames)
        r.out_line(f"run {Path(a.script).name} on {emu.version} ({emu.sample_rate} Hz, {emu.fps:.3f} fps), "
                   f"rom {rom.name}, magic ${spec[0][0]:02X}=${spec[0][1]:02X}, {len(spec[1])} fields")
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
               "audio_samples": r.audio_samples, "video": [emu.w, emu.h], "sample_rate": emu.sample_rate,
               "captures": r.captures, "capture_stats": r.stats,
               "last_good_frame": r.last_good, "digest": r.digest.hexdigest(), "digest_from_frame": r.digest_from,
               "seconds": round(time.time() - t0, 2)}
    (out / "log.txt").write_text("\n".join(r.log) + "\n")
    if a.json:
        Path(a.json).write_text(json.dumps(summary, indent=1) + "\n")
    print(f"{'PASS' if ok else 'FAIL'} {Path(a.script).name} [{emu.name}] {r.frames} frames, "
          f"{r.checks} expects, {len(r.fails)} failed, audio peak {r.audio_peak_run}, digest {r.digest.hexdigest()[:12]}")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
