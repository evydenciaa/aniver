#!/usr/bin/env python3
"""Offline JPEG reference encoder; not a production worker. Pillow required."""
import argparse
from pathlib import Path
from PIL import Image, ImageOps, ImageCms
import io
import os
import tempfile

Image.MAX_IMAGE_PIXELS = 100_000_000
PROFILES = {"thumb320": ((320, 320), 82), "thumb640": ((640, 640), 84),
            "feed960": ((960, 960), 88), "gallery": ((1600, 1600), 90), "wall": ((1920, 1080), 92)}

def encode(source, target, profile="wall"):
    source, target = Path(source), Path(target)
    if source.resolve() == target.resolve() or target.exists():
        raise ValueError("output must be new and distinct")
    if source.stat().st_size > 80 * 1024**2:
        raise ValueError("file too large")
    box, quality = PROFILES[profile]
    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
    with Image.open(source) as raw:
        if raw.format not in {"JPEG", "MPO"} or raw.width * raw.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("unsupported JPEG or pixel limit")
        # Canon JPEG can contain an MPF auxiliary image. Always decode primary frame only.
        raw.seek(0)
        exif = raw.getexif()
        icc = raw.info.get("icc_profile")
        color = exif.get_ifd(34665).get(40961)
        im = ImageOps.exif_transpose(raw)
        if icc:
            im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), srgb, outputMode="RGB")
        elif color == 1 and im.mode == "RGB":
            im = im.convert("RGB")
        else:
            raise ValueError("unknown color profile; review manually")
        im.thumbnail(box, Image.Resampling.LANCZOS)
        clean = Image.new("RGB", im.size)
        clean.paste(im)
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=target.parent, suffix=".jpg")
        os.close(fd)
        try:
            clean.save(tmp, "JPEG", quality=quality, subsampling=0, optimize=True, icc_profile=srgb.tobytes())
            with Image.open(tmp) as check:
                check.load()
                if check.size != clean.size or check.getexif():
                    raise ValueError("invalid output")
            # No overwrite; same filesystem atomic link, local reference only.
            os.link(tmp, target)
        finally:
            os.unlink(tmp)
    return target

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("target", type=Path)
    p.add_argument("--profile", choices=PROFILES, default="wall")
    args = p.parse_args()
    print(encode(args.source, args.target, args.profile))
