"""TIC-80 cart checks (stdlib only), used by `kit build`/`kit test`.

check_tic(bytes, source_text) validates a binary .tic: it parses into whole chunks (4-byte header:
type in the low 5 bits, bank in the high 3, 16-bit little-endian size, a reserved byte) with no
unknown or deprecated types, the code chunk holds the source cart's Lua code exactly, and every
data section in the source cart ended up in a chunk. Upstream warns that a build without the
script's language silently produces a code-only cart; this is the check that catches it.
check_source(text, fields_path) checks the editable text cart: Lua header, size limits, section
syntax, and that DBGF in the code lists the same fields and sizes as tests/dbgfields.txt.
"""
import hashlib
import re
from pathlib import Path

CHUNKS = {1: "TILES", 2: "SPRITES", 4: "MAP", 5: "CODE", 6: "FLAGS", 9: "SFX", 10: "WAVES", 12: "PALETTE",
          14: "TRACKS", 15: "PATTERNS", 16: "CODE_ZIP", 17: "DEFAULT", 18: "SCREEN", 19: "BINARY", 20: "LANG"}
DEPRECATED = {3: "COVER_DEP", 13: "PATTERNS_DEP"}
CODE_LIMIT = 65536                      # one code bank; TIC-80 1.4 carts can hold 8, the starter needs one
SECTION_RE = re.compile(r"^-- <([A-Z0-9]+)(\d*)>$")
ROW_RE = re.compile(r"^-- (\d{3}):([0-9a-f]+)$")
SECTION_SIZES = {"TILES": 64, "SPRITES": 64, "WAVES": 32, "SFX": 132, "PATTERNS": 384, "TRACKS": 102,
                 "PALETTE": 96, "MAP": 480, "FLAGS": None, "SCREEN": 240}


def split_source(text):
    """(code, {section: {index: hexrow}}) from a TIC-80 text cart."""
    lines = text.split("\n")
    sections, code, cur = {}, [], None
    for line in lines:
        m = SECTION_RE.match(line.strip())
        if m and cur is None:
            cur = m.group(1)
            sections.setdefault(cur, {})
            continue
        if cur is not None:
            if line.strip() == f"-- </{cur}>":
                cur = None
                continue
            r = ROW_RE.match(line.strip())
            if not r:
                raise ValueError(f"section {cur}: bad line {line.strip()[:40]!r}")
            sections[cur][int(r.group(1))] = r.group(2)
            continue
        code.append(line)
    if cur is not None:
        raise ValueError(f"section {cur} is never closed")
    return "\n".join(code).rstrip("\n"), sections


def check_source(text, fields_path=None):
    """Return a list of {name, ok, detail} for the editable cart."""
    out = []

    def add(name, ok, detail):
        out.append({"name": name, "ok": bool(ok), "detail": detail})

    try:
        code, sections = split_source(text)
    except ValueError as e:
        add("source-sections", False, str(e))
        return out
    add("source-lua", re.search(r"^-- script:\s*lua\s*$", code, re.M) is not None,
        "header says `-- script: lua`" if re.search(r"^-- script:\s*lua\s*$", code, re.M) else "no `-- script: lua` header")
    add("source-code-size", 0 < len(code.encode()) <= CODE_LIMIT, f"{len(code.encode())} of {CODE_LIMIT} bytes (one code bank)")
    bad = []
    for name, rows in sections.items():
        want = SECTION_SIZES.get(name)
        for idx, row in rows.items():
            if want and len(row) != want:
                bad.append(f"{name} {idx:03d}: {len(row)} hex digits, want {want}")
    add("source-section-rows", not bad, "; ".join(bad[:4]) or
        ", ".join(f"{k} {len(v)}" for k, v in sorted(sections.items())))
    if fields_path:
        add("debug-fields-sync", *fields_sync(code, fields_path))
    return out


def fields_sync(code, fields_path):
    m = re.search(r"DBGF=\{(.*?)\}\s*\n\s*\n", code + "\n\n", re.S)
    lua = re.findall(r'\{"(\w+)",(\d)\}', m.group(1)) if m else []
    txt = []
    for line in Path(fields_path).read_text().splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.split()[0] in ("magic", "addr"):
            continue
        p = line.split()
        txt.append((p[0], (p[1] if len(p) > 1 else "1").rstrip("s")))
    lua = [(n, s) for n, s in lua]
    if not lua:
        return False, "no DBGF table in the cart code"
    if lua != txt:
        diff = next((f"#{i}: cart {a} vs dbgfields {b}" for i, (a, b) in enumerate(zip(lua, txt)) if a != b),
                    f"cart has {len(lua)} fields, dbgfields.txt {len(txt)}")
        return False, f"DBGF in the cart and tests/dbgfields.txt differ ({diff}); keep them in the same order and sizes"
    return True, f"{len(lua)} fields in the same order and sizes"


def parse_chunks(data):
    chunks, i = [], 0
    while i < len(data):
        if i + 4 > len(data):
            raise ValueError(f"truncated chunk header at byte {i}")
        typ, bank = data[i] & 31, data[i] >> 5
        size = data[i + 1] | data[i + 2] << 8
        if size == 0 and typ in (5, 19):
            size = 65536
        if i + 4 + size > len(data):
            raise ValueError(f"chunk type {typ} at byte {i} runs past the end ({size} bytes)")
        chunks.append({"type": typ, "name": CHUNKS.get(typ, DEPRECATED.get(typ, f"?{typ}")), "bank": bank,
                       "size": size, "data": data[i + 4:i + 4 + size]})
        i += 4 + size
    return chunks


def check_tic(data, source_text):
    """Return (checks, info) for a built .tic against the text cart it came from."""
    checks = []

    def add(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    info = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "chunks": []}
    try:
        chunks = parse_chunks(data)
    except ValueError as e:
        add("tic-chunks", False, str(e))
        return checks, info
    info["chunks"] = [f"{c['name']}:{c['bank']}:{c['size']}" for c in chunks]
    unknown = [c["name"] for c in chunks if c["type"] not in CHUNKS]
    add("tic-chunks", chunks and not unknown,
        f"{len(chunks)} chunks ({', '.join(info['chunks'])})" + (f"; unknown/deprecated {unknown}" if unknown else ""))
    code, sections = split_source(source_text)
    code_chunks = [c for c in chunks if c["name"] == "CODE"]
    # prj2cart keeps the newline that ends the code; compare without trailing newlines only.
    got = b"".join(c["data"] for c in sorted(code_chunks, key=lambda c: c["bank"])).rstrip(b"\0").rstrip(b"\n")
    want_code = code.encode().rstrip(b"\n")
    add("tic-code", got == want_code, f"code chunk {len(got)} bytes "
        + ("== the source cart's code" if got == want_code else f"!= source code ({len(want_code)} bytes)"))
    have = {c["name"] for c in chunks}
    want = {n for n, rows in sections.items() if any(set(r) != {"0"} for r in rows.values())}
    missing = sorted(want - have)
    add("tic-sections", not missing, f"source sections {sorted(want)} all present as chunks" if not missing
        else f"missing in the .tic: {missing} (a code-only cart?)")
    return checks, info
