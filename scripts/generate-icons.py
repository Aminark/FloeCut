"""Render the FloeCut SVG mark on a desktop tile. Requires Pillow."""

import math
import re
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src-tauri" / "icons"
SIZE = 1024
CURVE_STEPS = 32
PNG_SIZES = {"32x32.png": 32, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512}
ICO_SIZES = [(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]


def path_points(path):
    """Flatten just the SVG commands used in public/floe.svg, in viewBox units."""
    points = []
    x = y = 0
    for command, args in re.findall(r"([a-zA-Z])([^a-zA-Z]*)", path):
        values = [float(v) for v in re.findall(r"-?\d*\.?\d+", args)]
        if command in ("M", "L"):
            # Additional coordinate pairs after M are implicit line segments.
            points.extend(zip(values[::2], values[1::2], strict=True))
        elif command in ("H", "h"):
            points.append((values[0] + (x if command == "h" else 0), y))
        elif command == "l":
            dx, dy = values
            points.append((x + dx, y + dy))
        elif command == "c":
            x1, y1, x2, y2, dx, dy = values
            for i in range(1, CURVE_STEPS + 1):
                t = i / CURVE_STEPS
                a, b = 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t**2
                points.append((
                    x + a * x1 + b * x2 + t**3 * dx,
                    y + a * y1 + b * y2 + t**3 * dy,
                ))
        elif command == "a":
            r, ry, rotation, large, sweep, dx, dy = values
            if (ry, rotation, large, sweep) != (r, 0, 0, 1):
                raise ValueError("Expected a small, clockwise circular arc")
            # The circle centre is on the perpendicular bisector of the chord.
            chord = math.hypot(dx, dy)
            offset = math.sqrt(r**2 - (chord / 2) ** 2) / chord
            cx, cy = x + dx / 2 - offset * dy, y + dy / 2 + offset * dx
            start = math.atan2(y - cy, x - cx)
            angle = 2 * math.asin(chord / (2 * r))
            for i in range(1, CURVE_STEPS + 1):
                theta = start + angle * i / CURVE_STEPS
                points.append((cx + r * math.cos(theta), cy + r * math.sin(theta)))
        else:
            raise ValueError(f"Unsupported SVG command: {command}")
        x, y = points[-1]
    return points


def tile():
    bounds = (0, 0, SIZE - 1, SIZE - 1)
    # Centre the soft highlight on the top edge.
    radial = Image.radial_gradient("L").resize((SIZE, SIZE * 2)).crop((0, SIZE, SIZE, SIZE * 2))
    light = radial.point(lambda r: round(255 * max(0, 1 - (r / 165) ** 2) ** 2))
    image = Image.new("RGBA", (SIZE, SIZE), "#151519")
    image.paste("#252335", (0, 0, SIZE, SIZE), light)
    alpha = Image.new("L", image.size)
    ImageDraw.Draw(alpha).rounded_rectangle(bounds, radius=224, fill=255)
    image.putalpha(alpha)
    ImageDraw.Draw(image).rounded_rectangle(bounds, radius=224, outline="#2b2740", width=18)
    return image


def render():
    svg = ElementTree.parse(ROOT / "public" / "floe.svg").getroot()
    _, _, width, height = map(float, svg.attrib["viewBox"].split())
    scale = SIZE * 0.84 / max(width, height)

    def polygon(path):
        return [
            (SIZE / 2 + (x - width / 2) * scale, SIZE / 2 + (y - height / 2) * scale)
            for x, y in path_points(path.attrib["d"])
        ]

    image = tile()
    ribbon, shard = svg.findall("{*}path")
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).polygon(polygon(ribbon), fill=255)

    # Project each pixel onto the gradient vector in SVG objectBoundingBox units.
    gradient = svg.find(".//{*}linearGradient[@id='ice']")
    gx, gy = float(gradient.attrib["x2"]), float(gradient.attrib["y2"])
    start, end = [stop.attrib["stop-color"] for stop in gradient]
    left, top, right, bottom = mask.getbbox()
    factor = 255 / (gx**2 + gy**2)
    xs = [(x + 0.5 - left) * gx * factor / (right - left) for x in range(SIZE)]
    ys = [(y + 0.5 - top) * gy * factor / (bottom - top) for y in range(SIZE)]
    levels = bytes(max(0, min(255, round(x + y))) for y in ys for x in xs)
    ramp = Image.frombytes("L", image.size, levels)
    fill = Image.new("RGBA", image.size, start)
    fill.paste(end, (0, 0, SIZE, SIZE), ramp)
    image.paste(fill, mask=mask)
    ImageDraw.Draw(image).polygon(polygon(shard), fill=shard.attrib["fill"])
    return image


def main():
    image = render()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, n in PNG_SIZES.items():
        image.resize((n, n), Image.Resampling.LANCZOS).save(OUTPUT / name)
    # Pillow downsamples each ICO frame directly from the supersampled image.
    image.save(OUTPUT / "icon.ico", sizes=ICO_SIZES)


if __name__ == "__main__":
    main()
