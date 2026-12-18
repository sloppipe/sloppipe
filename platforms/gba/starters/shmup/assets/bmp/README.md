Hand-drawn art goes here: an indexed BMP (16 or 256 colours, uncompressed, no colour-space header;
colour 0 is transparent) plus a JSON with the same name (`{"type": "sprite", "height": 16}` or
`{"type": "regular_bg"}`; see Butano's import guide). `tools/make_assets.py` copies both into
`graphics/` unchanged on every build. Names must not clash with generated assets.
