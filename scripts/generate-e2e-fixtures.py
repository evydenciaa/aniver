#!/usr/bin/env python3
"""Generate 100% synthetic E2E fixtures (24MP MPF EXIF-8 JPEG, MP4, corrupt files).
Never uses or commits real customer photos or private metadata."""
import argparse
import io
import os
import struct
import subprocess
import sys
from pathlib import Path


def make_exif_app1_orientation8_srgb() -> bytes:
    """Build minimal valid TIFF/EXIF APP1 segment with Orientation=8, ColorSpace=1 (sRGB),
    and synthetic Artist/GPS-like tag to verify metadata stripping."""
    # Little-endian TIFF header: 'II', 42, offset to IFD0 = 8
    # IFD0 entries:
    #   0x010E ImageDescription ("Synthetic ANIVER Fixture")
    #   0x0112 Orientation (SHORT = 8)
    #   0x013B Artist ("PrivateTagToStrip")
    #   0x8769 ExifIFDPointer (LONG -> offset)
    desc = b"Synthetic ANIVER Fixture\x00"
    artist = b"PrivateTagToStrip\x00"

    # Layout:
    # 0..7: TIFF header (8 bytes)
    # 8..59: IFD0 (2 count + 4*12 entries + 4 next = 54 bytes -> ends at 62)
    # 62..: desc, artist, then ExifIFD
    ifd0_start = 8
    desc_off = ifd0_start + 2 + 4 * 12 + 4  # 62
    artist_off = desc_off + len(desc)
    exif_ifd_off = artist_off + len(artist)
    if exif_ifd_off % 2 == 1:
        exif_ifd_off += 1

    ifd0 = struct.pack("<H", 4)
    ifd0 += struct.pack("<HHII", 0x010E, 2, len(desc), desc_off)
    ifd0 += struct.pack("<HHII", 0x0112, 3, 1, 8)  # Orientation = 8 (90 CCW -> 4000x6000)
    ifd0 += struct.pack("<HHII", 0x013B, 2, len(artist), artist_off)
    ifd0 += struct.pack("<HHII", 0x8769, 4, 1, exif_ifd_off)
    ifd0 += struct.pack("<I", 0)

    # ExifIFD: 1 entry -> 0xA001 ColorSpace = 1 (sRGB)
    exif_ifd = struct.pack("<H", 1)
    exif_ifd += struct.pack("<HHII", 0xA001, 3, 1, 1)
    exif_ifd += struct.pack("<I", 0)

    tiff = b"II" + struct.pack("<HI", 42, 8) + ifd0 + desc + artist
    if len(tiff) < exif_ifd_off:
        tiff += b"\x00" * (exif_ifd_off - len(tiff))
    tiff += exif_ifd

    payload = b"Exif\x00\x00" + tiff
    return b"\xFF\xE1" + struct.pack(">H", len(payload) + 2) + payload


def make_mpf_app2(primary_size: int, aux_size: int, aux_offset_from_tiff: int) -> bytes:
    """Build valid CIPA DC-007 MPF APP2 segment referencing primary + auxiliary image."""
    # MPF header: 'MPF\0' + little-endian TIFF header + MP Index IFD (3 tags: version, count=2, MPEntry)
    # 0..7: TIFF hdr, 8..49: IFD (2 + 3*12 + 4 = 42 -> ends at 50), 50..81: 2*16 MPEntry
    mp_ifd = struct.pack("<H", 3)
    mp_ifd += struct.pack("<HHI4s", 0xB000, 7, 4, b"0100")  # MPFVersion
    mp_ifd += struct.pack("<HHII", 0xB001, 4, 1, 2)  # NumberOfImages = 2
    mp_ifd += struct.pack("<HHII", 0xB002, 7, 32, 50)  # MPEntry offset = 50
    mp_ifd += struct.pack("<I", 0)

    # Entry 0 (Primary): attr=0x030000, size=primary_size, offset=0, dep=0
    e0 = struct.pack("<IIIHH", 0x030000, primary_size, 0, 0, 0)
    # Entry 1 (Monitor/Auxiliary): attr=0x010002, size=aux_size, offset=aux_offset_from_tiff, dep=0
    e1 = struct.pack("<IIIHH", 0x010002, aux_size, aux_offset_from_tiff, 0, 0)

    tiff = b"II" + struct.pack("<HI", 42, 8) + mp_ifd + e0 + e1
    payload = b"MPF\x00" + tiff
    return b"\xFF\xE2" + struct.pack(">H", len(payload) + 2) + payload


def generate_jpeg_via_ffmpeg(width: int, height: int, out_path: Path, q: int = 3) -> bytes:
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"testsrc2=size={width}x{height}:rate=1:duration=1",
            "-frames:v", "1", "-q:v", str(q), str(out_path),
        ],
        check=True,
    )
    return out_path.read_bytes()


def build_24mp_mpf_exif8(out_dir: Path) -> Path:
    """Create a real 6000x4000 (24MP) JPEG with EXIF Orientation=8, sRGB ColorSpace=1,
    private EXIF tags, and an appended 1620x1080 MPF auxiliary JPEG frame (Canon R6m2 shape)."""
    tmp_primary = out_dir / "_tmp_primary_6000x4000.jpg"
    tmp_aux = out_dir / "_tmp_aux_1620x1080.jpg"
    final_path = out_dir / "canon-24mp-mpf-exif8.jpg"

    primary_raw = generate_jpeg_via_ffmpeg(6000, 4000, tmp_primary, q=5)
    aux_raw = generate_jpeg_via_ffmpeg(1620, 1080, tmp_aux, q=5)

    assert primary_raw[:2] == b"\xFF\xD8", "Primary must start with SOI"
    app1 = make_exif_app1_orientation8_srgb()

    # Placeholder MPF to compute exact byte offsets
    dummy_mpf = make_mpf_app2(0, len(aux_raw), 0)
    # Primary JPEG layout: SOI (2) + APP1 + APP2(MPF) + rest of primary_raw[2:]
    mpf_tiff_start = 2 + len(app1) + 4 + 4  # SOI + APP1 + FF E2 LL LL + 'MPF\0'
    primary_total = 2 + len(app1) + len(dummy_mpf) + len(primary_raw[2:])
    aux_offset_from_tiff = primary_total - mpf_tiff_start
    real_mpf = make_mpf_app2(primary_total, len(aux_raw), aux_offset_from_tiff)
    assert len(real_mpf) == len(dummy_mpf)

    combined = b"\xFF\xD8" + app1 + real_mpf + primary_raw[2:] + aux_raw
    final_path.write_bytes(combined)
    tmp_primary.unlink(missing_ok=True)
    tmp_aux.unlink(missing_ok=True)
    return final_path


def build_video(out_dir: Path, name: str, duration: int = 2, size: str = "1280x720") -> Path:
    out = out_dir / name
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=24:duration={duration}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "96k",
            "-movflags", "+faststart",
            str(out),
        ],
        check=True,
    )
    return out


def build_large_resumable_file(out_dir: Path, target_mb: int = 104) -> Path:
    """Build a valid >100 MiB MP4 (faststart + free-space padding box) for E04 Tus chunked resume."""
    base = build_video(out_dir, "_base_large.mp4", duration=2, size="640x360")
    raw = base.read_bytes()
    out = out_dir / "large-resumable.mp4"
    pad_bytes = max(0, target_mb * 1024 * 1024 - len(raw))
    with out.open("wb") as fh:
        fh.write(raw)
        # Valid ISO BMFF 'free' padding atoms (each <= 16 MiB) so MP4 remains 100% ffprobe-valid!
        remaining = pad_bytes
        chunk_zero = b"\x00" * (1024 * 1024)
        while remaining >= 8:
            box_size = min(remaining, 16 * 1024 * 1024)
            fh.write(struct.pack(">I4s", box_size, b"free"))
            left = box_size - 8
            while left > 0:
                n = min(left, len(chunk_zero))
                fh.write(chunk_zero[:n])
                left -= n
            remaining -= box_size
    base.unlink(missing_ok=True)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, required=True, help="Output directory (gitignored / tmp)")
    ap.add_argument("--with-large", action="store_true", help="Also generate >100 MiB MP4 for E04")
    args = ap.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    p24 = build_24mp_mpf_exif8(args.out)
    p_small = args.out / "sample-small.jpg"
    generate_jpeg_via_ffmpeg(1600, 1067, p_small, q=4)
    p_corrupt_jpg = args.out / "corrupt.jpg"
    p_corrupt_jpg.write_bytes(b"\xFF\xD8\xFF\xE0CORRUPT_TRUNCATED_BYTES")
    p_vid = build_video(args.out, "sample-video.mp4", duration=2)
    p_corrupt_mp4 = args.out / "corrupt.mp4"
    p_corrupt_mp4.write_bytes(b"\x00\x00\x00\x18ftypisomCORRUPT_VIDEO")

    print(f"OK 24MP/MPF/EXIF8: {p24} ({p24.stat().st_size} bytes)")
    print(f"OK small JPEG:     {p_small} ({p_small.stat().st_size} bytes)")
    print(f"OK sample MP4:     {p_vid} ({p_vid.stat().st_size} bytes)")
    print(f"OK corrupt files:  {p_corrupt_jpg}, {p_corrupt_mp4}")

    if args.with_large:
        p_large = build_large_resumable_file(args.out, 104)
        print(f"OK large MP4:      {p_large} ({p_large.stat().st_size} bytes)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
