#!/usr/bin/env python3
"""Fail-closed release gate. No install, network, SSH or deploy."""
import argparse
import json
import subprocess
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
WEB=ROOT/"apps/web"

def run(args,cwd=ROOT):
    print("+", " ".join(args),flush=True)
    subprocess.run(args,cwd=cwd,check=True)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--mode",choices=["preview","production"],required=True)
    mode=p.parse_args().mode
    run([sys.executable,"scripts/verify-foundation.py"])
    run(["node","--test",*map(str,sorted((WEB/"tests").glob("*.test.mjs")))],WEB)
    if not (WEB/"package-lock.json").is_file():
        raise RuntimeError("missing package-lock.json; generate/review in authorized checkout")
    npm="npm.cmd" if sys.platform=="win32" else "npm"
    run([npm,"run","build"],WEB)
    scripts=json.loads((WEB/"package.json").read_text())["scripts"]
    if mode=="preview":
        run([npm,"run","test:e2e:preview"],WEB)
    if mode=="production":
        if "test:e2e:production" not in scripts:
            raise RuntimeError("production E2E script missing; release blocked")
        # Production entry cannot be the known demo entry.
        if "preview/entry" in (WEB/"src/main.jsx").read_text():
            raise RuntimeError("preview entry in production; release blocked")
        run([npm,"run","test:e2e:production"],WEB)
        raise RuntimeError("E01/E05 slice only; E02–E12 and full operational evidence required before release")
    print("PASS",mode,"(local gate only; not deployment approval)")
if __name__=="__main__":
    try: main()
    except (RuntimeError,subprocess.CalledProcessError,OSError) as e:
        print("BLOCKED:",e,file=sys.stderr);sys.exit(1)
