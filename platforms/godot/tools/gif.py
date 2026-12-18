"""Assemble JPEG frames (from a Godot Movie Maker AVI) into a half-size looping GIF. Needs Pillow.
Usage: python -I gif.py FRAME_DIR OUT.gif FRAME_MS"""
import sys
from pathlib import Path

from PIL import Image

src, out, ms = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
frames = []
for f in sorted(src.glob("*.jpg")):
    im = Image.open(f).convert("RGB")
    im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
    frames.append(im.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
frames[0].save(out, save_all=True, append_images=frames[1:], duration=ms, loop=0, optimize=True)
print(f"{out} {len(frames)} frames")
