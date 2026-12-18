#!/usr/bin/env python3
"""Assemble a GIF from harness `seq` frames (NNNNN_eEE.png, EE = emulated frames between saves).

usage: make_gif.py FRAMES_DIR OUT.gif [--scale 2]
Frames are scaled with nearest-neighbour, quantised to one shared palette (the Genesis never shows
more than a few hundred distinct colours, so nothing is dithered) and each frame's delay is
EE / 59.923 s, so the GIF plays at the speed the game ran. Needs Pillow (the repo-root .venv has it).
"""
import glob, os, re, sys
from PIL import Image

FPS = 59.923


def main():
    args = sys.argv[1:]
    scale = 2
    if "--scale" in args:
        i = args.index("--scale"); scale = int(args[i + 1]); del args[i:i + 2]
    if len(args) != 2:
        sys.exit(__doc__)
    src, dst = args
    files = sorted(glob.glob(os.path.join(src, "*_e*.png")))
    if not files:
        sys.exit("make_gif: no frames in %s" % src)
    frames, delays = [], []
    for f in files:
        e = int(re.search(r"_e(\d+)\.png$", f).group(1))
        im = Image.open(f).convert("RGB")
        if im.convert("L").resize((1, 1), Image.BOX).getpixel((0, 0)) < 6:
            continue  # fade-to-black frames between scenes
        frames.append(im.resize((im.width * scale, im.height * scale), Image.NEAREST))
        delays.append(max(20, round(1000.0 * e / FPS / 10) * 10))
    # shared palette from a sample of every frame
    w, h = frames[0].size
    sample = Image.new("RGB", (w, h * min(len(frames), 24)))
    step = max(1, len(frames) // 24)
    for k, fr in enumerate(frames[::step][:24]):
        sample.paste(fr, (0, k * h))
    pal = sample.quantize(255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = [fr.quantize(palette=pal, dither=Image.Dither.NONE) for fr in frames]
    out[0].save(dst, save_all=True, append_images=out[1:], duration=delays, loop=0,
                optimize=True, disposal=1)
    print("%s: %d frames, %.1f s, %d bytes (%dx%d)" % (dst, len(out), sum(delays) / 1000.0,
                                                       os.path.getsize(dst), w, h))


main()
