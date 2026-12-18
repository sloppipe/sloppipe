"""Tiny indexed-pixel drawing helpers for art generators.

Copied from the Genesis kit's platform-neutral helpers (platforms/genesis/art/pix.py) and kept
independent of it. Everything is drawn into palette-index images (mode "P"), so what we draw is
exactly the 2-bit colour index the Game Boy shows: 0 lightest .. 3 darkest.
"""
from PIL import Image

# Game Boy shades as indexed-PNG palette entries (index = 2bpp colour id).
GB_SHADES = [(255, 255, 255), (170, 170, 170), (85, 85, 85), (0, 0, 0)]


class Pic:
    def __init__(self, w, h, pal, fill=0):
        assert len(pal) <= 256
        self.w, self.h = w, h
        self.pal = list(pal)
        self.img = Image.new("P", (w, h), fill)
        flat = []
        for c in self.pal:
            flat += list(c)
        flat += [0] * (768 - len(flat))
        self.img.putpalette(flat)
        self.px = self.img.load()

    # --- basic ---
    def put(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h and c is not None:
            self.px[x, y] = c

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.px[x, y]
        return 0

    def rect(self, x0, y0, x1, y1, c):
        """filled, inclusive"""
        for y in range(max(0, y0), min(self.h, y1 + 1)):
            for x in range(max(0, x0), min(self.w, x1 + 1)):
                self.px[x, y] = c

    def box(self, x0, y0, x1, y1, c):
        self.hline(x0, x1, y0, c)
        self.hline(x0, x1, y1, c)
        self.vline(x0, y0, y1, c)
        self.vline(x1, y0, y1, c)

    def hline(self, x0, x1, y, c):
        for x in range(min(x0, x1), max(x0, x1) + 1):
            self.put(x, y, c)

    def vline(self, x, y0, y1, c):
        for y in range(min(y0, y1), max(y0, y1) + 1):
            self.put(x, y, c)

    def line(self, x0, y0, x1, y1, c):
        dx, dy = abs(x1 - x0), -abs(y1 - y0)
        sx, sy = (1 if x0 < x1 else -1), (1 if y0 < y1 else -1)
        err = dx + dy
        while True:
            self.put(x0, y0, c)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 >= dy:
                err += dy
                x0 += sx
            if e2 <= dx:
                err += dx
                y0 += sy

    def disc(self, cx, cy, r, c):
        for y in range(int(cy - r - 1), int(cy + r + 2)):
            for x in range(int(cx - r - 1), int(cx + r + 2)):
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r + r * 0.6:
                    self.put(x, y, c)

    def ellipse(self, cx, cy, rx, ry, c):
        for y in range(int(cy - ry - 1), int(cy + ry + 2)):
            for x in range(int(cx - rx - 1), int(cx + rx + 2)):
                if ((x - cx) / max(rx, 0.5)) ** 2 + ((y - cy) / max(ry, 0.5)) ** 2 <= 1.0 + 0.15 / max(1, min(rx, ry)):
                    self.put(x, y, c)

    def ring(self, cx, cy, r, c):
        for y in range(int(cy - r - 1), int(cy + r + 2)):
            for x in range(int(cx - r - 1), int(cx + r + 2)):
                d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
                if r - 0.5 <= d < r + 0.5:
                    self.put(x, y, c)

    def poly(self, pts, c):
        """scanline fill of a simple polygon (pixel centers)"""
        ys = [p[1] for p in pts]
        n = len(pts)
        for y in range(int(min(ys)), int(max(ys)) + 1):
            yc = y + 0.5
            xs = []
            for i in range(n):
                x0, y0 = pts[i]
                x1, y1 = pts[(i + 1) % n]
                if (y0 <= yc < y1) or (y1 <= yc < y0):
                    xs.append(x0 + (yc - y0) * (x1 - x0) / (y1 - y0))
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                for x in range(int(round(xs[i])), int(round(xs[i + 1]))):
                    self.put(x, y, c)

    def outline_poly(self, pts, c):
        for i in range(len(pts)):
            x0, y0 = pts[i]
            x1, y1 = pts[(i + 1) % len(pts)]
            self.line(int(x0), int(y0), int(x1), int(y1), c)

    def sprite(self, x, y, rows, key, flipx=False):
        """blit a hand-drawn pixel map. rows: list of strings; key: char->index ('.'/' ' = skip)"""
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                if ch in key and key[ch] is not None:
                    xx = x + (len(row) - 1 - i if flipx else i)
                    self.put(xx, y + j, key[ch])

    def replace(self, a, b, x0=0, y0=0, x1=None, y1=None):
        x1 = self.w - 1 if x1 is None else x1
        y1 = self.h - 1 if y1 is None else y1
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if self.get(x, y) == a:
                    self.put(x, y, b)

    def outline(self, c, inside=None):
        """add a 1px outline of color c around all non-zero pixels"""
        src = [[self.get(x, y) for x in range(self.w)] for y in range(self.h)]
        for y in range(self.h):
            for x in range(self.w):
                if src[y][x] == 0:
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        xx, yy = x + dx, y + dy
                        if 0 <= xx < self.w and 0 <= yy < self.h and src[yy][xx] not in (0, c):
                            self.put(x, y, c)
                            break

    def paste(self, other, x, y, transparent=True):
        for j in range(other.h):
            for i in range(other.w):
                c = other.get(i, j)
                if c or not transparent:
                    self.put(x + i, y + j, c)

    def save(self, path):
        self.img.save(path, optimize=False)


def dither(x, y, level):
    """4x4 Bayer threshold: True if pixel should take the 'on' color at level 0..16"""
    m = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
    return m[y & 3][x & 3] < level


def bezier(p0, p1, p2, p3, steps):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        a = (1 - t) ** 3
        b = 3 * (1 - t) ** 2 * t
        c = 3 * (1 - t) * t * t
        d = t ** 3
        pts.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
                    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return pts
