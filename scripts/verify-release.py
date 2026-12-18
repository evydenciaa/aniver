#!/usr/bin/env python3
"""Fail-closed release gate. No install, network, SSH or deploy."""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "apps/web"
API = ROOT / "apps/api"


def run(args, cwd=ROOT):
    print("+", " ".join(args), flush=True)
    subprocess.run(args, cwd=cwd, check=True)


def verify_production_bundle_isolation():
    main_src = (WEB / "src/main.jsx").read_text(encoding="utf-8")
    if "preview/entry" in main_src or "preview/" in main_src:
        raise RuntimeError("preview entry in production main.jsx; release blocked")
    dist_assets = WEB / "dist/assets"
    if not dist_assets.is_dir():
        raise RuntimeError("missing production dist/assets after build")
    for js in dist_assets.glob("*.js"):
        txt = js.read_text(encoding="utf-8", errors="ignore")
        for forbidden in ("PreviewProvider", "aniver-preview-v5", "__local_event"):
            if forbidden in txt:
                raise RuntimeError(f"forbidden preview symbol {forbidden} leaked into {js.name}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--mode", choices=["preview", "production"], required=True)
    p.add_argument("--e11-report", type=Path, default=None, help="Path to verified E11 load report JSON")
    p.add_argument("--e12-report", type=Path, default=None, help="Path to verified E12 backup/restore report JSON")
    args = p.parse_args()
    mode = args.mode

    run([sys.executable, "scripts/verify-foundation.py"])
    run(["node", "--test", *map(str, sorted((WEB / "tests").glob("*.test.mjs")))], WEB)
    run(["php", "apps/api/tests/Unit/EvolutionGo/contract-test.php"])

    if not (WEB / "package-lock.json").is_file():
        raise RuntimeError("missing apps/web/package-lock.json; generate/review in authorized checkout")

    npm = "npm.cmd" if sys.platform == "win32" else "npm"
    run([npm, "run", "build"], WEB)

    scripts = json.loads((WEB / "package.json").read_text(encoding="utf-8"))["scripts"]

    if mode == "preview":
        run([npm, "run", "test:e2e:preview"], WEB)

    if mode == "production":
        if not (API / "composer.lock").is_file():
            raise RuntimeError("missing apps/api/composer.lock; release blocked")
        if "test:e2e:production" not in scripts:
            raise RuntimeError("production E2E script missing; release blocked")

        verify_production_bundle_isolation()

        # Verify full E01-E10 + ADM01-ADM13 Playwright production suite exists and passes on real disposable stack
        for spec in ("vertical.spec.mjs", "acceptance-suite.spec.mjs", "admin-moderation.spec.mjs"):
            if not (WEB / "e2e/production" / spec).is_file():
                raise RuntimeError(f"missing required production E2E spec: {spec}")

        run([npm, "run", "test:e2e:production"], WEB)

        # Require verified E11 + E12 operational evidence JSONs (fail-closed)
        e11_path = args.e11_report or (Path(os.environ["ANIVER_E11_REPORT"]) if os.environ.get("ANIVER_E11_REPORT") else None)
        e12_path = args.e12_report or (Path(os.environ["ANIVER_E12_REPORT"]) if os.environ.get("ANIVER_E12_REPORT") else None)
        if not e11_path or not e11_path.is_file():
            raise RuntimeError("missing E11 load/scale evidence report (pass --e11-report or ANIVER_E11_REPORT)")
        if not e12_path or not e12_path.is_file():
            raise RuntimeError("missing E12 backup/restore evidence report (pass --e12-report or ANIVER_E12_REPORT)")

        e11 = json.loads(e11_path.read_text(encoding="utf-8"))
        e12 = json.loads(e12_path.read_text(encoding="utf-8"))
        slo = e11.get("slo_checks") or {}
        if e11.get("status") != "PASS" or int(e11.get("errors", 1)) != 0 or not all(slo.values()) or not slo:
            raise RuntimeError(f"E11 load/latency gate failed: {e11}")
        if e12.get("status") != "PASS" or not e12.get("checksum_verified"):
            raise RuntimeError(f"E12 backup/restore gate failed: {e12}")

    print("PASS", mode, "(local/CI gate verified; VPS deployment still requires explicit operational authorization)")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, OSError, KeyError, json.JSONDecodeError) as e:
        print("BLOCKED:", e, file=sys.stderr)
        sys.exit(1)
