"""Headless NES replay runner with read-only state observation (libretro cores through ctypes).

    python harness/replay.py --rom ROM.nes --labels ROM.labels --fields dbgfields.txt --script S.txt
                             --out DIR --core fceumm_libretro.so [--wav] [--json summary.json]
                             [--max-frames N]

Adapted from the gameboy kit's libretro host (platforms/gameboy/harness/replay.py), kept separate
from it. Any NES libretro core works; the kit pins FCEUmm and Mesen and runs every script on both.
The ROM is copied into DIR first and the core's system/save directory is DIR, so nothing lands
next to the original. The game's debug block is found through the ld65 label file (`-Ln`, symbol
`_dbg`), checked by its magic, and only ever read from CPU RAM (retro_get_memory_data): this
runner has no write path into emulated memory.

Script language (one command per line, '#' comments; timing unit = emulated frames, NTSC 60.1 Hz):
  wait N                         run N frames with no buttons
  hold N BTN[+BTN..]             hold buttons for N frames (A B SELECT START UP DOWN LEFT RIGHT)
  press BTN[+BTN..]              2 frames down, 1 frame up
  holdu BTN[+BTN..] FIELD OP V [MAX]   hold buttons until the condition is true (MAX default 300)
  until FIELD OP V [MAX]         run frames until true (MAX default 600); a timeout stops the script
  expect FIELD OP V              check; a failure is recorded and the script continues
  audio mark                     reset audio.peak and audio.clip
  shot NAME | shot3x NAME        save DIR/NAME.png (shot3x also NAME@3x.png, nearest neighbour)
  gif start NAME [EVERY] | gif stop
  peek | log TEXT
FIELDS: debug-block names from dbgfields.txt (`name size[s]`), plus frames (frames run),
screen.colors (distinct colours on screen), audio.peak (0..32767 since mark), audio.clip
(samples at full scale since mark), oam.line (most sprites on one scanline in shadow OAM now),
ram:ADDR (one raw CPU RAM byte, e.g. ram:0x0200; for debugging, prefer debug-block fields).
OPS: == != < <= > >=. Exit 0 all checks passed, 2 a check failed, 1 setup error.
Every frame the runner also measures sprites per scanline from shadow OAM ($0200) and reports the
run's maximum; the kit fails a run above 8 (the NES drops the 9th sprite on a line).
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
RETRO_ID = {"B": 0, "SELECT": 2, "START": 3, "UP": 4, "DOWN": 5, "LEFT": 6, "RIGHT": 7, "A": 8}
OPS = {"==": lambda a, b: a == b, "!=": lambda a, b: a != b, "<": lambda a, b: a < b,
       "<=": lambda a, b: a <= b, ">": lambda a, b: a > b, ">=": lambda a, b: a >= b}
OAM_ADDR = 0x0200

# Core options: full 256x240 picture (no overscan crop), fixed power-on RAM, default palette.
CORE_VARS = {
    b"fceumm_overscan": b"disabled", b"fceumm_overscan_h_left": b"0", b"fceumm_overscan_h_right": b"0",
    b"fceumm_overscan_v_top": b"0", b"fceumm_overscan_v_bottom": b"0", b"fceumm_ramstate": b"fill $ff",
    b"fceumm_palette": b"default", b"fceumm_nospritelimit": b"disabled", b"fceumm_region": b"NTSC",
    b"fceumm_sndrate_hint": b"48000",
    b"mesen_overscan_up": b"None", b"mesen_overscan_down": b"None", b"mesen_overscan_left": b"None",
    b"mesen_overscan_right": b"None", b"mesen_ramstate": b"All 0s (Default)", b"mesen_palette": b"Default",
    b"mesen_nospritelimit": b"disabled", b"mesen_region": b"NTSC", b"mesen_audio_sample_rate": b"48000",
    b"mesen_ntsc_filter": b"Disabled", b"mesen_hdpacks": b"disabled",
}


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
    """Minimal libretro frontend: no window, no audio device, joypad 1 only."""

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
        L.retro_init()                                       # before the other callbacks, as RetroArch does:
        L.retro_set_video_refresh(self.cbs[1])              # Mesen only creates its console in retro_init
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
        L.retro_set_controller_port_device(0, 1)            # RETRO_DEVICE_JOYPAD
        av = AVInfo()
        L.retro_get_system_av_info(ctypes.byref(av))
        self.sample_rate = int(round(av.timing.sample_rate))
        self.fps = av.timing.fps
        L.retro_get_memory_data.restype = ctypes.c_void_p
        L.retro_get_memory_size.restype = ctypes.c_size_t
        self.ram = L.retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)
        self.ram_size = L.retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)
        if not self.ram or self.ram_size < 0x800:
            raise SetupError(f"{self.name}: no 2 KiB system RAM via retro_get_memory_data")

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

    def read(self, addr):
        if not 0 <= addr < 0x800:
            raise SetupError(f"address 0x{addr:04X} is outside the 2 KiB CPU RAM")
        return ctypes.cast(self.ram + addr, ctypes.POINTER(ctypes.c_uint8))[0]

    def read_block(self, addr, n):
        return ctypes.string_at(self.ram + addr, n)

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


def oam_max_line(oam):
    """Most sprites (8x8 mode) on any visible scanline, from 256 bytes of shadow OAM."""
    lines = np.zeros(256, dtype=np.int16)
    for i in range(0, 256, 4):
        y = oam[i]
        if y < 0xEF:
            lines[y + 1:y + 9] += 1
    return int(lines[:240].max())


def parse_labels(path):
    """ld65 -Ln label file: 'al 000370 ._dbg'."""
    syms = {}
    for line in Path(path).read_text().splitlines():
        p = line.split()
        if len(p) == 3 and p[0] == "al":
            syms[p[2].lstrip(".")] = int(p[1], 16)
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
        spec = p[1] if len(p) > 1 else "1"
        signed = spec.endswith("s")
        size = int(spec.rstrip("s"))
        if size not in (1, 2):
            raise SetupError(f"{path}: field {p[0]} size must be 1 or 2")
        fields[p[0]] = (off, size, signed)
        off += size
    if magic is None:
        raise SetupError(f"{path}: no magic line")
    return magic, fields


class Runner:
    def __init__(self, emu, addr, magic, fields, out, want_wav, max_frames):
        self.emu, self.addr, self.magic, self.fields = emu, addr, magic, fields
        self.out, self.max_frames = out, max_frames
        self.frames = 0
        self.fails = []
        self.log = []
        self.captures = []
        self.last_good = None
        self.audio_peak = self.audio_peak_run = 0
        self.audio_clip = self.audio_clip_run = 0
        self.audio_samples = 0
        self.oam_line = self.oam_line_run = 0
        self.oam_over_frame = None
        self.wav = bytearray() if want_wav else None
        self.gif = None
        self.aborted = False
        self.checks = 0
        self.stats = {}
        self.fail_shot = None

    def out_line(self, s):
        self.log.append(s)
        print(s, flush=True)

    def step(self, buttons=()):
        if self.frames >= self.max_frames:
            raise SetupError(f"frame budget of {self.max_frames} exhausted")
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
        if self.dbg_ok():                  # only once the game has booted (power-on RAM is not OAM)
            self.oam_line = oam_max_line(self.emu.read_block(OAM_ADDR, 256))
            if self.oam_line > max(8, self.oam_line_run):
                self.out_line(f"warn: {self.oam_line} sprites on one scanline @frame {self.frames} "
                              f"(scene {self.field('scene') if 'scene' in self.fields else '?'}); the NES shows 8")
                self.oam_over_frame = self.oam_over_frame or self.frames
                try:
                    self.emu.image().save(self.out / f"oam_over_{self.frames}.png")
                    self.captures.append(f"oam_over_{self.frames}.png")
                except SetupError:
                    pass
            self.oam_line_run = max(self.oam_line_run, self.oam_line)
        if self.gif and self.frames % self.gif[1] == 0:
            self.gif[2].append(self.emu.image())

    def dbg_ok(self):
        return self.emu.read_block(self.addr, len(self.magic)) == self.magic

    def field(self, name):
        if name == "frames":
            return self.frames
        if name == "audio.peak":
            return self.audio_peak
        if name == "audio.clip":
            return self.audio_clip
        if name == "oam.line":
            return self.oam_line
        if name == "screen.colors":
            return image_stats(self.emu.image())["colors"]
        if name.startswith("ram:"):                  # raw CPU RAM byte, e.g. ram:0x0203 (read-only)
            return self.emu.read(int(name[4:], 0))
        if name not in self.fields:
            raise SetupError(f"unknown field {name!r}")
        if not self.dbg_ok():
            raise NoDebugBlock(f"debug block magic {self.magic.decode()} not found at 0x{self.addr:04X}")
        off, size, signed = self.fields[name]
        raw = self.emu.read_block(self.addr + off, size)
        return int.from_bytes(raw, "little", signed=signed)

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

    def until(self, text, limit, lineno, buttons=()):
        start = self.frames
        while True:
            try:
                ok, got = self.cond(text)
            except NoDebugBlock:
                ok, got = False, "no debug block"
            if ok:
                return True
            if self.frames - start >= limit:
                self.fail(lineno, f"{'holdu' if buttons else 'until'} {text}: still {got} after {limit} frames")
                return False
            self.step(buttons)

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
                elif cmd in ("until", "holdu"):
                    p = rest.split()
                    btns = ()
                    if cmd == "holdu":
                        btns, p = self.buttons(p[0]), p[1:]
                    limit = int(p[3]) if len(p) > 3 else (300 if cmd == "holdu" else 600)
                    if not self.until(" ".join(p[:3]), limit, lineno, btns):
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
                                           duration=round(every * 1000 / 60.1), optimize=False)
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
    ap.add_argument("--labels", required=True)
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
        syms = parse_labels(a.labels)
        if "_dbg" not in syms:
            raise SetupError(f"symbol _dbg not in {a.labels}")
        if not 0 <= syms["_dbg"] < 0x800:
            raise SetupError(f"_dbg at 0x{syms['_dbg']:04X} is not in CPU RAM")
        magic, fields = parse_fields(a.fields)
        emu = Core(rom, a.core, out)
        r = Runner(emu, syms["_dbg"], magic, fields, out, a.wav, a.max_frames)
        r.out_line(f"run {Path(a.script).name} on {emu.version} ({emu.sample_rate} Hz, {emu.fps:.3f} fps), "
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
    summary = {"ok": ok, "core": emu.name, "emu_version": emu.version, "script": Path(a.script).name,
               "frames": r.frames, "checks": r.checks, "fails": r.fails, "aborted": r.aborted,
               "audio_peak_max": r.audio_peak_run, "audio_clip_samples": r.audio_clip_run,
               "audio_samples": r.audio_samples, "oam_max_line": r.oam_line_run, "oam_over_frame": r.oam_over_frame,
               "captures": r.captures, "capture_stats": r.stats, "last_good_frame": r.last_good,
               "seconds": round(time.time() - t0, 2)}
    (out / "log.txt").write_text("\n".join(r.log) + "\n")
    if a.json:
        Path(a.json).write_text(json.dumps(summary, indent=1) + "\n")
    print(f"{'PASS' if ok else 'FAIL'} {Path(a.script).name} [{emu.name}] {r.frames} frames, "
          f"{r.checks} expects, {len(r.fails)} failed, max {r.oam_line_run} sprites/line, audio peak {r.audio_peak_run}")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
