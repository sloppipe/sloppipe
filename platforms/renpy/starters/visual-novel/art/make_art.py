"""Generate every picture in the game from code: characters, backgrounds, title art and the GUI skin.

    python art/make_art.py GAME_DIR            # writes GAME_DIR/game/images/gen/ and GAME_DIR/game/gui/
    python art/make_art.py GAME_DIR --contact  # also GAME_DIR/build/art-contact.png (review sheet)

This file (plus paint.py and gui_skin.py) is the editable source. The PNGs it writes are generated:
never hand-edit them; change the code and rebuild (`kit build` runs this every time). To use a
hand-painted image instead, drop it in game/images/ (not gen/) with the same image name and delete
the matching entry from SPRITES/BACKGROUNDS below.

Characters: Mira (station engineer, orange beanie, goggles) and Bo (retired lighthouse keeper,
yellow sou'wester). Expressions are layered: one body, several faces.
"""
import argparse
import math
import random
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from paint import Layer, mix, rgba, save_png  # noqa: E402
import gui_skin  # noqa: E402

W, H = 1280, 720
INK = "#1b1626"

# ---------------------------------------------------------------- characters (420 x 650 sprites)
SW, SH = 420, 650


def mira_body(L):
    skin, skin_d = "#a8694a", "#8a5238"
    # jacket
    L.rect((70, 400, 350, 720), fill="#2f7f7b", outline=INK, width=4, radius=80)
    L.poly([(150, 400), (210, 470), (270, 400), (250, 392), (210, 440), (170, 392)], fill="#6fc3b8", outline=INK, width=3)
    L.line([(210, 470), (210, 650)], fill="#1f5552", width=4)
    L.rect((262, 520, 312, 560), fill="#f0a63a", outline=INK, width=3, radius=8)       # patch
    L.line([(272, 540), (302, 540)], fill=INK, width=3)
    L.circle(287, 540, 7, outline=INK, width=3)
    # neck + head
    L.rect((185, 330, 235, 410), fill=skin_d, outline=INK, width=3)
    L.ellipse((112, 228, 138, 278), fill=skin, outline=INK, width=3)
    L.ellipse((282, 228, 308, 278), fill=skin, outline=INK, width=3)
    for cx, cy in ((122, 200), (116, 232), (126, 262), (298, 200), (304, 232), (294, 262)):   # curls
        L.circle(cx, cy, 20, fill="#2a1c1c", outline=INK, width=3)
    L.ellipse((120, 140, 300, 352), fill=skin, outline=INK, width=4)
    for x, y in ((158, 300), (168, 306), (150, 308), (262, 300), (252, 306), (270, 308)):     # freckles
        L.circle(x, y, 2.5, fill=skin_d)
    L.ellipse((140, 290, 176, 312), fill=(240, 120, 110, 70))
    L.ellipse((244, 290, 280, 312), fill=(240, 120, 110, 70))
    # beanie, pompom, goggles
    L.chord((108, 62, 312, 260), 180, 360, fill="#f08a24", outline=INK, width=4)
    for x in range(126, 300, 18):
        L.line([(x, 100 + abs(x - 210) * 0.35), (x, 160)], fill="#d26d12", width=3)
    L.rect((104, 150, 316, 196), fill="#d26d12", outline=INK, width=4, radius=18)
    L.circle(210, 62, 24, fill="#ffd08a", outline=INK, width=4)
    for cx in (166, 254):
        L.circle(cx, 172, 24, fill="#3b3b4f", outline=INK, width=4)
        L.circle(cx, 172, 15, fill="#9fe3ff")
        L.circle(cx - 5, 166, 5, fill="#ffffff")
    L.rect((188, 166, 232, 178), fill="#3b3b4f", outline=INK, width=2)


def mira_face(L, mood):
    if mood == "grin":
        for cx in (176, 244):
            L.arc((cx - 18, 246, cx + 18, 276), 200, 340, fill=INK, width=5)
        L.line([(158, 228), (192, 222)], fill="#2a1c1c", width=6)
        L.line([(228, 222), (262, 228)], fill="#2a1c1c", width=6)
        L.chord((180, 300, 240, 340), 0, 180, fill="#5a1e2a", outline=INK, width=4)
        L.rect((190, 318, 230, 326), fill="#ffffff")
    else:
        for cx in (176, 244):
            L.ellipse((cx - 16, 244, cx + 16, 282), fill="#ffffff", outline=INK, width=3)
            L.ellipse((cx - 10, 250, cx + 10, 280), fill="#3a2218")
            L.circle(cx + 3, 257, 4, fill="#ffffff")
            L.arc((cx - 18, 240, cx + 18, 280), 200, 340, fill=INK, width=5)
        if mood == "worried":
            L.line([(156, 232), (194, 220)], fill="#2a1c1c", width=6)
            L.line([(226, 220), (264, 232)], fill="#2a1c1c", width=6)
            L.ellipse((201, 308, 219, 330), fill="#5a1e2a", outline=INK, width=3)
            L.line([(278, 214), (284, 232)], fill="#9fe3ff", width=4)                      # sweat drop
            L.circle(284, 236, 6, fill="#9fe3ff")
        else:
            L.line([(158, 226), (192, 224)], fill="#2a1c1c", width=6)
            L.line([(228, 224), (262, 226)], fill="#2a1c1c", width=6)
            L.arc((192, 298, 228, 322), 20, 160, fill=INK, width=4)
    L.arc((202, 280, 218, 296), 0, 180, fill="#6b3a26", width=3)                            # nose


def bo_body(L, rng):
    coat, coat_d = "#f2c230", "#c99a12"
    L.rect((50, 410, 370, 740), fill=coat, outline=INK, width=4, radius=90)
    L.line([(210, 430), (210, 650)], fill=coat_d, width=5)
    for y in (480, 540, 600):
        L.circle(232, y, 8, fill="#7a5a10", outline=INK, width=2)
    L.poly([(130, 420), (210, 470), (290, 420), (270, 404), (210, 440), (150, 404)], fill=coat_d, outline=INK, width=3)
    L.ellipse((128, 160, 292, 362), fill="#f0c4a0", outline=INK, width=4)
    # beard: a cloud of circles
    for cx, cy, r in ((150, 320, 34), (180, 360, 40), (210, 380, 44), (240, 360, 40), (270, 320, 34),
                      (165, 400, 30), (210, 418, 34), (255, 400, 30), (210, 345, 40)):
        L.circle(cx, cy, r + 3, fill=INK)
    for cx, cy, r in ((150, 320, 34), (180, 360, 40), (210, 380, 44), (240, 360, 40), (270, 320, 34),
                      (165, 400, 30), (210, 418, 34), (255, 400, 30), (210, 345, 40)):
        L.circle(cx, cy, r, fill="#f4f1ea")
    for _ in range(14):
        x, y = rng.uniform(150, 270), rng.uniform(340, 430)
        L.arc((x - 10, y - 6, x + 10, y + 6), 20, 160, fill="#cfc9bd", width=2)
    # sou'wester hat
    L.chord((126, 70, 294, 250), 180, 360, fill=coat, outline=INK, width=4)
    L.poly([(70, 200), (350, 200), (372, 236), (300, 222), (210, 228), (120, 222), (48, 236)], fill=coat_d, outline=INK, width=4)
    L.rect((128, 150, 292, 172), fill=coat_d, outline=INK, width=3, radius=8)
    for x, y in ((100, 520), (300, 470), (330, 600), (90, 640), (160, 110), (260, 96)):   # raindrops
        L.ellipse((x - 4, y - 7, x + 4, y + 7), fill=(200, 235, 255, 200))
    L.ellipse((193, 262, 227, 298), fill="#e0907a", outline=INK, width=3)                 # nose


def bo_face(L, mood):
    if mood == "smile":
        for cx in (172, 248):
            L.arc((cx - 12, 236, cx + 12, 256), 200, 340, fill=INK, width=5)
    else:
        for cx in (172, 248):
            L.circle(cx, 246, 7, fill=INK)
            L.circle(cx + 2, 243, 2, fill="#ffffff")
    if mood == "sad":
        L.line([(152, 222), (190, 230)], fill="#e8e4dc", width=10)
        L.line([(230, 230), (268, 222)], fill="#e8e4dc", width=10)
    else:
        L.line([(152, 226), (190, 220)], fill="#e8e4dc", width=10)
        L.line([(230, 220), (268, 226)], fill="#e8e4dc", width=10)
    L.ellipse((168, 296, 212, 322), fill="#ffffff", outline="#bdb6aa", width=2)         # moustache
    L.ellipse((208, 296, 252, 322), fill="#ffffff", outline="#bdb6aa", width=2)
    if mood == "sad":
        L.arc((196, 330, 224, 350), 200, 340, fill="#7a3a30", width=4)
    else:
        L.arc((192, 318, 228, 344), 20, 160, fill="#7a3a30", width=4)


SPRITES = {
    "mira_neutral": ("mira", "neutral"), "mira_grin": ("mira", "grin"), "mira_worried": ("mira", "worried"),
    "bo_neutral": ("bo", "neutral"), "bo_smile": ("bo", "smile"), "bo_sad": ("bo", "sad"),
}


def sprite(who, mood):
    L = Layer(SW, SH)
    if who == "mira":
        mira_body(L)
        mira_face(L, mood)
    else:
        bo_body(L, random.Random(7))
        bo_face(L, mood)
    return L.final()


# ---------------------------------------------------------------- backgrounds (1280 x 720)
def rain(L, rng, n, color, length=(18, 40), slant=0.25, box=(0, 0, W, H)):
    x0, y0, x1, y1 = box
    for _ in range(n):
        x, y, ln = rng.uniform(x0, x1), rng.uniform(y0, y1), rng.uniform(*length)
        L.line([(x, y), (x - ln * slant, y + ln)], fill=color, width=1.2)


def mast(L, x, base_y, top_y, color, beacon=True):
    w0, w1 = 34, 6
    left = [(x - w0, base_y), (x - w1, top_y)]
    right = [(x + w0, base_y), (x + w1, top_y)]
    L.line(left, fill=color, width=4)
    L.line(right, fill=color, width=4)
    steps = 12
    for i in range(steps):
        t0, t1 = i / steps, (i + 1) / steps
        ya, yb = base_y + (top_y - base_y) * t0, base_y + (top_y - base_y) * t1
        wa, wb = w0 + (w1 - w0) * t0, w0 + (w1 - w0) * t1
        L.line([(x - wa, ya), (x + wb, yb)], fill=color, width=2)
        L.line([(x + wa, ya), (x - wb, yb)], fill=color, width=2)
        L.line([(x - wa, ya), (x + wa, ya)], fill=color, width=2)
    if beacon:
        L.glow(x, top_y - 8, 26, (255, 70, 60, 230))
        L.circle(x, top_y - 8, 7, fill="#ff5a4a")


def lighthouse(L, x, base_y, h, body, beam=None):
    L.poly([(x - 22, base_y), (x + 22, base_y), (x + 14, base_y - h), (x - 14, base_y - h)], fill=body)
    for i in range(1, 4):
        y = base_y - h * i / 4
        L.rect((x - 22 + 8 * i / 4, y - 6, x + 22 - 8 * i / 4, y + 6), fill="#c0392b")
    L.rect((x - 16, base_y - h - 26, x + 16, base_y - h), fill="#2b2b3a")
    L.glow(x, base_y - h - 14, 22, (255, 230, 150, 255))
    if beam:
        b = Layer(W, H)
        b.poly([(x, base_y - h - 14), beam[0], beam[1]], fill=(255, 236, 170, 46))
        L.paste(b, blur=16)


def sea(L, y, top, bottom, rng, sparkle):
    L.vgradient((0, y, W, H), top, bottom)
    for _ in range(90):
        sx, sy = rng.uniform(0, W), rng.uniform(y + 4, H)
        ln = rng.uniform(10, 40) * (sy - y) / (H - y) + 4
        L.line([(sx, sy), (sx + ln, sy)], fill=sparkle, width=1.5)


def cliff(L, color, pts):
    L.poly(pts, fill=color)


def bg_mast():
    rng = random.Random(11)
    L = Layer(W, H)
    L.vgradient((0, 0, W, 470), "#0d1022", "#2a3352")
    clouds = Layer(W, H)                                                                   # storm clouds
    for _ in range(7):
        cx, cy = rng.uniform(0, W), rng.uniform(30, 200)
        for _ in range(8):
            clouds.circle(cx + rng.uniform(-150, 150), cy + rng.uniform(-30, 40), rng.uniform(40, 80),
                          fill=(58, 66, 96, 150))
    L.paste(clouds, blur=14)
    L.line([(930, 40), (900, 150), (940, 150), (890, 300)], fill=(220, 230, 255, 230), width=4)   # lightning
    L.glow(915, 160, 120, (180, 200, 255, 70))
    sea(L, 470, "#18203a", "#0a0e1c", rng, (120, 140, 190, 120))
    lighthouse(L, 1120, 470, 120, "#d9d4c7", beam=((700, 250), (720, 400)))
    cliff(L, "#11131d", [(0, 720), (0, 520), (220, 500), (520, 470), (760, 520), (860, 600), (900, 720)])
    L.rect((120, 400, 330, 520), fill="#1d2130")                                           # station hut
    L.poly([(105, 405), (225, 340), (345, 405)], fill="#262b3d")
    L.rect((150, 430, 210, 480), fill="#ffb454")
    L.glow(180, 455, 60, (255, 180, 84, 120))
    mast(L, 560, 480, 80, "#3a4058")
    rain(L, rng, 650, (170, 190, 230, 120))
    return L.final()


def bg_dawn():
    rng = random.Random(12)
    L = Layer(W, H)
    L.vgradient((0, 0, W, 470), "#3b3f7a", "#ffb18a")
    L.glow(640, 470, 130, (255, 214, 140, 255))
    L.circle(640, 470, 60, fill="#ffe0a3")
    sea(L, 470, "#ff9f7a", "#3a3f6e", rng, (255, 230, 190, 160))
    lighthouse(L, 1120, 470, 120, "#efe9dc")
    # the ferry, coming home
    L.poly([(760, 470), (900, 470), (880, 492), (780, 492)], fill="#2c2340")
    L.rect((800, 446, 870, 470), fill="#2c2340")
    L.rect((820, 432, 836, 446), fill="#2c2340")
    for x in (812, 830, 848):
        L.rect((x, 452, x + 8, 460), fill="#ffd08a")
    cliff(L, "#2a2238", [(0, 720), (0, 520), (220, 500), (520, 470), (760, 520), (860, 600), (900, 720)])
    L.rect((120, 400, 330, 520), fill="#3a3050")
    L.poly([(105, 405), (225, 340), (345, 405)], fill="#43395c")
    L.rect((150, 430, 210, 480), fill="#ffcf8a")
    mast(L, 560, 480, 80, "#4b4266")
    for _ in range(5):                                                                     # gulls
        x, y = rng.uniform(300, 1000), rng.uniform(120, 300)
        L.arc((x - 14, y - 6, x, y + 6), 200, 340, fill="#2c2340", width=3)
        L.arc((x, y - 6, x + 14, y + 6), 200, 340, fill="#2c2340", width=3)
    return L.final()


def booth(dark=False):
    rng = random.Random(13)
    L = Layer(W, H)
    wall_t, wall_b = ("#0c0f1c", "#141a2c") if dark else ("#1c2340", "#2b3358")
    L.vgradient((0, 0, W, H), wall_t, wall_b)
    for x in range(0, W, 64):                                                              # acoustic panels
        for y in range(0, 420, 64):
            L.rect((x + 4, y + 4, x + 60, y + 60), fill=(255, 255, 255, 6 if dark else 12), radius=6)
    # window with storm
    L.rect((70, 70, 520, 380), fill="#0a0d1a", outline="#0a0a12", width=10, radius=6)
    win = Layer(W, H)
    win.vgradient((80, 80, 510, 370), "#121833", "#283158")
    win.line([(380, 80), (350, 190), (395, 190), (340, 330)], fill=(220, 230, 255, 0 if dark else 220), width=3)
    rain(win, rng, 260, (170, 190, 230, 140), box=(100, 80, 520, 330))
    L.paste(win)
    L.line([(295, 70), (295, 380)], fill="#0a0a12", width=8)
    L.line([(70, 225), (520, 225)], fill="#0a0a12", width=8)
    # ON AIR sign
    L.rect((820, 90, 1040, 160), fill="#2a0e12" if dark else "#ff3b3b", outline="#0a0a12", width=6, radius=14)
    L.text((930, 126), "ON AIR", 40, "#4a1418" if dark else "#fff1e6")
    if not dark:
        L.glow(930, 125, 120, (255, 60, 60, 110))
    # console desk
    L.poly([(0, 470), (W, 470), (W, H), (0, H)], fill="#1a1622")
    L.rect((40, 440, 1240, 500), fill="#2c2738", outline=INK, width=4, radius=12)
    for i in range(14):                                                                    # faders
        x = 120 + i * 52
        L.rect((x - 3, 450, x + 3, 492), fill="#0d0b12")
        L.rect((x - 12, 458 + (i * 37) % 26, x + 12, 470 + (i * 37) % 26), fill="#d7d1e0", radius=3)
    for i, lvl in enumerate((0.8, 0.55)):                                                  # VU meters
        x0 = 900 + i * 150
        L.rect((x0, 300, x0 + 130, 420), fill="#0e0c14", outline=INK, width=4, radius=10)
        face = "#3a2a18" if dark else "#ffcf7a"
        L.rect((x0 + 10, 310, x0 + 120, 400), fill=face, radius=6)
        if not dark:
            L.glow(x0 + 65, 355, 70, (255, 180, 84, 90))
        ang = -60 + 120 * (0 if dark else lvl)
        L.line([(x0 + 65, 396), (x0 + 65 + 70 * math.sin(math.radians(ang)), 396 - 70 * math.cos(math.radians(ang)))],
               fill="#2a1a10", width=3)
    # microphone on an arm
    L.line([(700, 440), (680, 330), (760, 270)], fill="#4a4558", width=8)
    L.rect((745, 220, 800, 300), fill="#6c667e", outline=INK, width=4, radius=26)
    for y in range(232, 292, 10):
        L.line([(752, y), (793, y)], fill="#4a4558", width=2)
    # mug
    L.rect((1080, 400, 1130, 450), fill="#e86f4a", outline=INK, width=3, radius=6)
    L.arc((1118, 410, 1148, 440), 270, 90, fill=INK, width=4)
    if dark:
        dim = Layer(W, H, (0, 0, 10, 110))
        L.paste(dim)
    return L.final()


BACKGROUNDS = {"bg_booth": lambda: booth(False), "bg_booth_dark": lambda: booth(True),
               "bg_mast": bg_mast, "bg_dawn": bg_dawn}


def contact_sheet(images, path):
    keep = ("gui/main_menu", "gui/game_menu", "gui/textbox", "gui/namebox", "gui/frame",
            "gui/button/choice_idle_background", "gui/button/choice_hover_background", "gui/window_icon")
    thumbs = [(n, im.convert("RGBA")) for n, im in images if not n.startswith("gui/") or n in keep]
    for _, t in thumbs:
        t.thumbnail((320, 240))
    sheet = Image.new("RGBA", (4 * 330, ((len(thumbs) + 3) // 4) * 250), rgba("#20202a"))
    for i, (_, t) in enumerate(thumbs):
        sheet.alpha_composite(t, (10 + (i % 4) * 330, 5 + (i // 4) * 250))
    save_png(sheet, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("game_dir")
    ap.add_argument("--contact", action="store_true")
    a = ap.parse_args()
    g = Path(a.game_dir)
    out = g / "game" / "images" / "gen"
    made = []
    for name, (who, mood) in SPRITES.items():
        im = sprite(who, mood)
        save_png(im, out / f"{name}.png")
        made.append((name, im))
    for name, fn in BACKGROUNDS.items():
        im = fn()
        save_png(im.convert("RGB"), out / f"{name}.png")
        made.append((name, im))
    title = bg_mast()
    made += gui_skin.make_all(g / "game" / "gui", title, booth(True))
    if a.contact:
        contact_sheet(made, g / "build" / "art-contact.png")
    print(f"make_art: {len(made)} images -> {out.relative_to(g)} and game/gui")


if __name__ == "__main__":
    main()
