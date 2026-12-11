#!/usr/bin/env python3
"""Stamp pb_public/index.html with a build id (a hash of the app files).
Run this before every commit that touches pb_public.
The app compares its own stamp with the one on the server for Settings > Check for updates."""
import hashlib, pathlib, re, sys
root = pathlib.Path(__file__).resolve().parent.parent / "pb_public"
idx = root / "index.html"
html = idx.read_text(encoding="utf-8")
pat = re.compile(r'(const APP_BUILD = ")[0-9a-f]{10}(")')
if not pat.search(html): sys.exit("no APP_BUILD constant found in index.html")
h = hashlib.sha1()
h.update(pat.sub(r"\g<1>0000000000\2", html).encode())
for name in ("adapter.js", "manifest.webmanifest", "vendor/pocketbase.umd.js"):
    h.update((root / name).read_bytes())
build = h.hexdigest()[:10]
new = pat.sub(r"\g<1>" + build + r"\2", html)
if new != html: idx.write_text(new, encoding="utf-8")
print(build)
