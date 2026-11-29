#!/usr/bin/env python3
"""Draw a quota-bar icon. No third-party image library."""

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "icons"


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def in_round_rect(x, y, left, top, right, bottom, radius):
    cx = min(max(x, left + radius), right - radius)
    cy = min(max(y, top + radius), bottom - radius)
    return math.hypot(x - cx, y - cy) <= radius or (
        left + radius <= x <= right - radius and top <= y <= bottom
    ) or (top + radius <= y <= bottom - radius and left <= x <= right)


def pixel(x, y, size):
    px, py = x + 0.5, y + 0.5
    radius = size * 0.22
    half = size / 2
    dx = abs(px - half) - (half - radius)
    dy = abs(py - half) - (half - radius)
    outside = min(max(dx, dy), 0) + math.hypot(max(dx, 0), max(dy, 0)) - radius
    if outside > 0.8:
        return (0, 0, 0, 0)
    alpha = 255 if outside < -0.8 else int(255 * (0.8 - outside) / 1.6)
    bg = (14, 59, 56, alpha)
    left, right = size * 0.18, size * 0.82
    top, bottom = size * 0.40, size * 0.62
    bar_radius = (bottom - top) / 2
    if in_round_rect(px, py, left, top, right, bottom, bar_radius):
        fill_to = left + (right - left) * 0.62
        color = (230, 177, 92, alpha) if px <= fill_to else (232, 239, 234, alpha)
        return color
    return bg


def write_png(path: Path, size: int) -> None:
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(pixel(x, y, size))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        write_png(ROOT / f"icon{size}.png", size)


if __name__ == "__main__":
    main()
