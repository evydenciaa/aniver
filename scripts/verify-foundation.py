#!/usr/bin/env python3
"""Structural check only; no dependencies or network."""
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[1]
required = ["AGENTS.md", "README.md", ".env.example", ".gitignore",
            "docs/BULK-UPLOAD.md", "docs/NEXT.md", "docs/E2E-ACCEPTANCE.md", "scripts/verify-release.py", "docs/START.md", "docs/PLAN.md", "docs/STATUS.md", "docs/VERIFY.md",
            "docs/WALL-ADMIN.md", "docs/CONCURRENCY-TESTS.md",
            "docs/AGENT-WORKFLOW.md", "docs/decisions/ADR-002-mobile-gallery.md",
            "docs/DATABASE-MODEL.md", "docs/MODERATION-MOBILE.md", "docs/FEATURED-SCHEDULER.md",
            "docs/VPS-DEPLOY-V8.md", "deploy/vps/Caddyfile.aniver.example",
            "deploy/vps/compose.foundation.example.yaml", "deploy/vps/preflight-readonly.sh",
            "apps/web/src/shared/routes.js", "docs/CODE-MAP.md", "docs/ops/VPS-AUDIT.md", "docs/history/STATUS-V1-V8.md", "deploy/vps/evidence.example.md", "apps/web/src/preview/entry.jsx", "apps/web/src/preview/preview-store.jsx"]
errors = [f"Missing: {p}" for p in required if not (root / p).is_file()]
agents = root / "AGENTS.md"
if agents.is_file() and agents.stat().st_size > 4096:
    errors.append("AGENTS exceeds 4 KiB")
skills = sorted((root / ".agents/skills").glob("*/SKILL.md"))
expected = {"evolution-go", "media-pipeline", "live-sync", "mobile-gallery",
            "wall-player", "wall-admin", "release-verification", "mobile-moderation", "vps-operations", "bulk-upload"}
if {p.parent.name for p in skills} != expected:
    errors.append("Unexpected skill set")
for p in skills:
    c = p.read_text(encoding="utf-8")
    m = re.match(r"\A---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n", c)
    if not m or m.group(1) != p.parent.name:
        errors.append(f"Invalid frontmatter: {p}")
    elif len(m.group(2).strip('"')) > 200:
        errors.append(f"Description too long: {p}")
    if p.stat().st_size > 4096:
        errors.append(f"Skill too large: {p}")
    for link in re.findall(r"\]\(([^)]+)\)", c):
        if not link.startswith(("https://", "http://", "#")) and not (p.parent / link.split("#", 1)[0]).is_file():
            errors.append(f"Missing reference: {p}: {link}")
rules = sorted((root / ".agents/rules").glob("*.md"))
if {p.stem for p in rules} != {"vps-safety", "backend-contracts", "mobile-wall"}:
    errors.append("Unexpected rule set")
for p in rules:
    if not re.match(r"\A---\ntrigger: model_decision\ndescription: .+\n---\n", p.read_text(encoding="utf-8")) or p.stat().st_size > 2048:
        errors.append(f"Invalid rule: {p}")
for legacy in ["apps/web/src/shared/demo-data.js", "apps/web/src/shared/preview-store.jsx"]:
    if (root / legacy).exists():
        errors.append(f"Demo file not isolated: {legacy}")
# Static relative imports only; not a JS parser or build.
for p in (root / "apps/web").rglob("*"):
    if p.suffix not in {".js", ".jsx", ".mjs"} or any(part in {"node_modules", "dist"} for part in p.parts):
        continue
    for ref in re.findall(r"(?:from\s*|import\s*\(?\s*)['\"](\.\.?/[^'\"]+)['\"]", p.read_text(encoding="utf-8")):
        target = p.parent / ref
        if not target.is_file() and not any(Path(str(target) + ext).is_file() for ext in [".js", ".jsx", ".mjs"]):
            errors.append(f"Unresolved relative import: {p}: {ref}")
for forbidden in [".agent/skills", ".codex/skills"]:
    if (root / forbidden).exists():
        errors.append(f"Duplicate skills: {forbidden}")
if errors:
    print("\n".join(errors), file=sys.stderr)
    sys.exit(1)
print(f"OK: {len(required)} required files, {len(skills)} skills; structural only")
