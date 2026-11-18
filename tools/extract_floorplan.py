"""Extract the ECTS hallway floor plan from the source PDF.

The source PDF contains a single embedded JPEG rather than vector artwork, so
this pulls out the native pixels instead of re-rendering the page (which would
only upscale and add bytes). Re-run it if the source PDF is replaced.

    python -m venv .venv-tools
    .venv-tools/Scripts/pip install pymupdf
    .venv-tools/Scripts/python tools/extract_floorplan.py
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "ECTS Hallwway Color Map.pdf"
OUT_DIR = ROOT / "assets" / "floorplan"
OUT_IMAGE = OUT_DIR / "ects-hallway-native.jpg"
MANIFEST = OUT_DIR / "floorplan.json"
JPEG_QUALITY = 95


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"source PDF not found: {SOURCE}")

    doc = pymupdf.open(SOURCE)
    page = doc[0]
    images = page.get_images(full=True)
    if len(images) != 1:
        raise SystemExit(
            f"expected exactly one embedded image, found {len(images)}; "
            "inspect the source before trusting the output"
        )

    pix = pymupdf.Pixmap(doc, images[0][0])
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_IMAGE.write_bytes(pix.tobytes("jpeg", jpg_quality=JPEG_QUALITY))

    digest = hashlib.sha256(OUT_IMAGE.read_bytes()).hexdigest()[:16]
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    for floor in manifest["floors"]:
        floor["width"] = pix.width
        floor["height"] = pix.height
        floor["aspect"] = round(pix.width / pix.height, 4)
        floor["source"]["nativeWidth"] = pix.width
        floor["source"]["nativeHeight"] = pix.height
        floor["source"]["sha256_16"] = digest
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    size_kb = OUT_IMAGE.stat().st_size // 1024
    print(f"wrote {OUT_IMAGE.relative_to(ROOT)} ({pix.width}x{pix.height}, {size_kb} KB)")
    print(f"sha256[:16] = {digest}")


if __name__ == "__main__":
    main()
