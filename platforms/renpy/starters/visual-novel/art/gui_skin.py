"""The GUI skin: every image the template screens (game/screens.rpy, game/gui.rpy) reference.

Called by make_art.py. Sizes follow the Ren'Py 8 template at 1280x720 (gui.rpy values); colours
match the gui.rpy defines (accent amber on night navy). Change a colour here AND in gui.rpy.
"""
from PIL import Image, ImageFilter

from paint import Layer, rgba, save_png

ACCENT = "#ffb454"
HOVER = "#ffd08a"
MUTED = "#2b3350"
HOVER_MUTED = "#3d4870"
PANEL = (16, 20, 42)
INK = "#1b1626"


def _save(made, root, rel, im):
    save_png(im, root / f"{rel}.png")
    made.append((f"gui/{rel}", im))


def panel(w, h, alpha=220, radius=0, line=None):
    L = Layer(w, h)
    L.rect((0, 0, w, h), fill=(*PANEL, alpha), radius=radius)
    if line:
        L.rect((0, 0, w, h), outline=line, width=2, radius=radius)
    return L.final()


def textbox(w, h):
    L = Layer(w, h)
    L.vgradient((0, 0, w, h), (*PANEL, 150), (*PANEL, 245))
    L.rect((40, 6, w - 40, 9), fill=rgba(ACCENT, 200))
    for i, x in enumerate(range(60, w - 60, 14)):                       # a faint radio-dial tick row
        L.rect((x, 14, x + 2, 20 if i % 5 else 26), fill=rgba(ACCENT, 70))
    return L.final()


def choice(w, h, hover):
    L = Layer(w, h)
    if hover:
        L.rect((2, 2, w - 2, h - 2), fill=ACCENT, outline=INK, width=2, radius=h // 2)
    else:
        L.rect((2, 2, w - 2, h - 2), fill=(*PANEL, 225), outline=rgba(ACCENT, 160), width=2, radius=h // 2)
        L.circle(h // 2 + 6, h // 2, 5, fill=ACCENT)
    return L.final()


def solid(w, h, color, radius=0):
    L = Layer(w, h)
    L.rect((0, 0, w, h), fill=color, radius=radius)
    return L.final()


def icon():
    L = Layer(256, 256)
    L.rect((24, 70, 232, 220), fill="#2f7f7b", outline=INK, width=8, radius=30)
    L.circle(90, 145, 44, fill="#ffcf7a", outline=INK, width=6)
    L.circle(90, 145, 10, fill=INK)
    for y in (110, 140, 170):
        L.rect((150, y, 205, y + 12), fill="#d7d1e0", radius=6)
    L.line([(70, 70), (170, 20)], fill=INK, width=8)
    L.circle(170, 20, 10, fill="#ff5a4a")
    return L.final()


def bubble(thought):
    L = Layer(240, 200)
    if thought:
        L.ellipse((6, 6, 234, 170), fill="#fbf7ee", outline=INK, width=4)
        L.circle(60, 182, 12, fill="#fbf7ee", outline=INK, width=3)
    else:
        L.rect((6, 6, 234, 150), fill="#fbf7ee", outline=INK, width=4, radius=40)
        L.poly([(70, 146), (110, 146), (60, 194)], fill="#fbf7ee")
        L.line([(70, 148), (60, 194), (110, 148)], fill=INK, width=4)
    return L.final()


def make_all(root, title_art, menu_art):
    """Write every GUI image under root (game/gui). Returns [(name, image)] for the contact sheet."""
    made = []
    W, H = 1280, 720
    # main and game menu backgrounds + overlays
    _save(made, root, "main_menu", title_art.convert("RGB"))
    _save(made, root, "game_menu", menu_art.filter(ImageFilter.GaussianBlur(6)).convert("RGB"))
    for prefix, pw in (("", 280), ("phone/", 340)):
        L = Layer(W, H)
        L.rect((0, 0, pw, H), fill=(*PANEL, 215))
        L.rect((pw - 3, 0, pw, H), fill=ACCENT)
        _save(made, root, f"{prefix}overlay/main_menu", L.final())
        L = Layer(W, H, (*PANEL, 205))
        L.rect((pw - 3, 120, pw, 690), fill=ACCENT)
        _save(made, root, f"{prefix}overlay/game_menu", L.final())
    _save(made, root, "overlay/confirm", solid(W, H, (*PANEL, 160)))
    # dialogue
    _save(made, root, "textbox", textbox(W, 185))
    _save(made, root, "phone/textbox", textbox(W, 240))
    L = Layer(240, 44)
    L.rect((2, 2, 238, 42), fill=(*PANEL, 240), outline=ACCENT, width=3, radius=20)
    _save(made, root, "namebox", L.final())
    _save(made, root, "nvl", solid(W, H, (*PANEL, 215)))
    _save(made, root, "phone/nvl", solid(W, H, (*PANEL, 215)))
    # frames
    _save(made, root, "frame", panel(600, 250, 240, radius=18, line=ACCENT))
    _save(made, root, "skip", solid(240, 43, (*PANEL, 220), radius=12))
    _save(made, root, "notify", solid(922, 43, (*PANEL, 220), radius=12))
    # buttons
    for prefix in ("", "phone/"):
        _save(made, root, f"{prefix}button/choice_idle_background", choice(790, 44, False))
        _save(made, root, f"{prefix}button/choice_hover_background", choice(790, 44, True))
    _save(made, root, "button/idle_background", solid(300, 33, (0, 0, 0, 0)))
    L = Layer(300, 33)
    L.rect((0, 6, 4, 27), fill=ACCENT)
    _save(made, root, "button/hover_background", L.final())
    _save(made, root, "button/quick_idle_background", solid(100, 30, (0, 0, 0, 0)))
    _save(made, root, "button/quick_hover_background", solid(100, 30, (0, 0, 0, 0)))
    for kind in ("check", "radio"):
        for prefix in ("", "phone/"):
            _save(made, root, f"{prefix}button/{kind}_foreground", solid(18, 33, (0, 0, 0, 0)))
            L = Layer(18, 33)
            if kind == "check":
                L.rect((3, 8, 13, 26), fill=ACCENT, radius=2)
            else:
                L.circle(9, 17, 6, fill=ACCENT)
            _save(made, root, f"{prefix}button/{kind}_selected_foreground", L.final())
    for state, thumb in (("idle", MUTED), ("hover", HOVER_MUTED)):
        L = Layer(276, 206)
        L.rect((10, 10, 266, 154), fill=thumb, radius=6)
        if state == "hover":
            L.rect((0, 10, 5, 154), fill=ACCENT)
        _save(made, root, f"button/slot_{state}_background", L.final())
    # bars, sliders, scrollbars
    for prefix in ("", "phone/"):
        _save(made, root, f"{prefix}bar/left", solid(350, 25, HOVER, radius=6))
        _save(made, root, f"{prefix}bar/right", solid(350, 25, MUTED, radius=6))
        _save(made, root, f"{prefix}bar/bottom", solid(25, 350, HOVER, radius=6))
        _save(made, root, f"{prefix}bar/top", solid(25, 350, MUTED, radius=6))
        for state, bar, thumb in (("idle", MUTED, ACCENT), ("hover", HOVER_MUTED, HOVER)):
            _save(made, root, f"{prefix}slider/horizontal_{state}_bar", solid(350, 25, bar, radius=6))
            _save(made, root, f"{prefix}slider/horizontal_{state}_thumb", solid(12, 25, thumb, radius=3))
            _save(made, root, f"{prefix}slider/vertical_{state}_bar", solid(25, 350, bar, radius=6))
            _save(made, root, f"{prefix}slider/vertical_{state}_thumb", solid(25, 12, thumb, radius=3))
            _save(made, root, f"{prefix}scrollbar/horizontal_{state}_bar", solid(700, 12, bar, radius=6))
            _save(made, root, f"{prefix}scrollbar/horizontal_{state}_thumb", solid(700, 12, thumb, radius=6))
            _save(made, root, f"{prefix}scrollbar/vertical_{state}_bar", solid(12, 700, bar, radius=6))
            _save(made, root, f"{prefix}scrollbar/vertical_{state}_thumb", solid(12, 700, thumb, radius=6))
    _save(made, root, "window_icon", icon())
    _save(made, root, "bubble", bubble(False))
    _save(made, root, "thoughtbubble", bubble(True))
    return made
