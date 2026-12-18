"""Tiny drawing helpers shared by make_art.py and gui_skin.py (Pillow only, deterministic).

Everything is drawn at SS x the final size on RGBA layers and downsampled with LANCZOS, which
gives clean anti-aliased vector-style shapes without a vector library. Coordinates passed to
Layer methods are in FINAL pixels; the layer multiplies them by SS.
"""
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SS = 2  # supersampling factor


def rgba(hex_or_tuple, a=255):
    if isinstance(hex_or_tuple, tuple):
        return hex_or_tuple if len(hex_or_tuple) == 4 else (*hex_or_tuple, a)
    h = hex_or_tuple.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def mix(c1, c2, t):
    a, b = rgba(c1), rgba(c2)
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


class Layer:
    """An RGBA drawing surface at SS x (w, h).

    Pillow overwrites pixels (no blending) when drawing on an RGBA image, so a translucent shape is
    drawn on a small temporary layer covering its bounding box and alpha-composited on top.
    """

    def __init__(self, w, h, fill=(0, 0, 0, 0)):
        self.w, self.h = w, h
        self.im = Image.new("RGBA", (w * SS, h * SS), rgba(fill) if not isinstance(fill, tuple) else fill)
        self.d = ImageDraw.Draw(self.im)

    @staticmethod
    def _s(v):
        return [x * SS for x in v]

    def _do(self, method, coords, colors, pad, *args, **kw):
        """coords: flat SS-scaled box [x0, y0, x1, y1] or a list of (x, y) points."""
        if all(c is None or c[3] == 255 for c in colors):
            getattr(self.d, method)(coords, *args, **kw)
            return
        pts = coords if isinstance(coords[0], tuple) else [(coords[0], coords[1]), (coords[2], coords[3])]
        x0 = max(0, int(min(p[0] for p in pts) - pad))
        y0 = max(0, int(min(p[1] for p in pts) - pad))
        x1 = min(self.im.width, int(max(p[0] for p in pts) + pad + 1))
        y1 = min(self.im.height, int(max(p[1] for p in pts) + pad + 1))
        if x1 <= x0 or y1 <= y0:
            return
        tmp = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
        moved = ([(x - x0, y - y0) for x, y in coords] if isinstance(coords[0], tuple)
                 else [coords[0] - x0, coords[1] - y0, coords[2] - x0, coords[3] - y0])
        getattr(ImageDraw.Draw(tmp), method)(moved, *args, **kw)
        self.im.alpha_composite(tmp, (x0, y0))

    # all coordinates below are in final pixels
    def ellipse(self, box, fill=None, outline=None, width=0):
        f, o = (rgba(fill) if fill else None), (rgba(outline) if outline else None)
        self._do("ellipse", self._s(box), (f, o), width * SS + 2, fill=f, outline=o, width=int(width * SS))

    def circle(self, cx, cy, r, fill=None, outline=None, width=0):
        self.ellipse((cx - r, cy - r, cx + r, cy + r), fill, outline, width)

    def rect(self, box, fill=None, outline=None, width=0, radius=0):
        f, o = (rgba(fill) if fill else None), (rgba(outline) if outline else None)
        if radius:
            self._do("rounded_rectangle", self._s(box), (f, o), width * SS + 2, radius=radius * SS, fill=f,
                     outline=o, width=int(width * SS))
        else:
            self._do("rectangle", self._s(box), (f, o), width * SS + 2, fill=f, outline=o, width=int(width * SS))

    def poly(self, pts, fill=None, outline=None, width=0):
        p = [(x * SS, y * SS) for x, y in pts]
        if fill:
            self._do("polygon", p, (rgba(fill),), 2, fill=rgba(fill))
        if outline and width:
            self._do("line", p + [p[0]], (rgba(outline),), width * SS + 2, fill=rgba(outline), width=int(width * SS), joint="curve")

    def line(self, pts, fill, width=1):
        p = [(x * SS, y * SS) for x, y in pts]
        self._do("line", p, (rgba(fill),), width * SS + 2, fill=rgba(fill), width=max(1, int(width * SS)), joint="curve")

    def arc(self, box, start, end, fill, width=1):
        self._do("arc", self._s(box), (rgba(fill),), width * SS + 2, start, end, fill=rgba(fill), width=max(1, int(width * SS)))

    def chord(self, box, start, end, fill=None, outline=None, width=0):
        f, o = (rgba(fill) if fill else None), (rgba(outline) if outline else None)
        self._do("chord", self._s(box), (f, o), width * SS + 2, start, end, fill=f, outline=o, width=int(width * SS))

    def pieslice(self, box, start, end, fill=None):
        self._do("pieslice", self._s(box), (rgba(fill),), 2, start, end, fill=rgba(fill))

    def text(self, xy, text, size, fill, anchor="mm"):
        """Text in Pillow's bundled scalable font (deterministic for a pinned Pillow)."""
        font = ImageFont.load_default(size=size * SS)
        self.d.text((xy[0] * SS, xy[1] * SS), text, font=font, fill=rgba(fill), anchor=anchor)

    def vgradient(self, box, top, bottom):
        """Row-by-row gradient. Overwrites pixels (alpha included): use it on its own or an empty layer."""
        x0, y0, x1, y1 = [int(v * SS) for v in box]
        n = max(1, y1 - y0)
        for i in range(n):
            self.d.line([(x0, y0 + i), (x1, y0 + i)], fill=mix(top, bottom, i / n))

    def paste(self, other, blur=0):
        im = other.im
        if blur:
            im = im.filter(ImageFilter.GaussianBlur(blur * SS))
        self.im.alpha_composite(im)

    def glow(self, cx, cy, r, color, strength=1.0):
        """Soft radial glow: a blurred circle on its own layer."""
        g = Layer(self.w, self.h)
        c = rgba(color)
        g.circle(cx, cy, r, fill=(c[0], c[1], c[2], int(c[3] * strength)))
        self.paste(g, blur=r * 0.6)

    def final(self, size=None):
        out = self.im.resize((self.w, self.h), Image.LANCZOS)
        return out.resize(size, Image.LANCZOS) if size else out


def save_png(im, path):
    """Deterministic PNG: no metadata, fixed compression."""
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, format="PNG", optimize=False, compress_level=9)
