#!/usr/bin/env python3
"""Generate docs/LICENSE_INVENTORY.md from the installed dependency tree.

Regenerate after any dependency change:
    npm ci --ignore-scripts && python3 scripts/generate-license-inventory.py
"""
import json
import pathlib
from datetime import date

ROOT = pathlib.Path(__file__).resolve().parent.parent
NM = ROOT / "node_modules"


def license_str(pkg):
    lic = pkg.get("license")
    if isinstance(lic, str):
        return lic
    if isinstance(lic, dict):
        return lic.get("type", "unknown")
    if isinstance(lic, list):
        parts = []
        for item in lic:
            parts.append(item if isinstance(item, str) else item.get("type", "?"))
        return " OR ".join(parts) if parts else "unknown"
    return "unknown"


def read_pkg(path):
    try:
        return json.loads(path.read_text())
    except Exception:
        return None


def main():
    root_pkg = json.loads((ROOT / "package.json").read_text())
    direct = set(root_pkg.get("dependencies", {})) | set(root_pkg.get("devDependencies", {}))
    runtime = set(root_pkg.get("dependencies", {}))

    seen = {}
    if NM.is_dir():
        for entry in sorted(NM.iterdir()):
            if entry.name == ".bin" or entry.name.startswith("."):
                continue
            candidates = []
            if entry.name.startswith("@"):
                for sub in sorted(entry.iterdir()):
                    if sub.is_dir():
                        candidates.append(sub)
            elif entry.is_dir():
                candidates.append(entry)
            for cand in candidates:
                pj = cand / "package.json"
                if not pj.exists():
                    continue
                pkg = read_pkg(pj)
                if not pkg or not pkg.get("name"):
                    continue
                name = pkg["name"]
                # keep first (top-level) copy seen alphabetically
                seen.setdefault(name, {
                    "version": pkg.get("version", "?"),
                    "license": license_str(pkg),
                })

    rows = []
    for name in sorted(seen):
        info = seen[name]
        kind = "runtime" if name in runtime else ("dev" if name in direct else "transitive")
        rows.append(f"| `{name}` | {info['version']} | {info['license']} | {kind} |")

    lines = [
        "# Dependency & License Inventory — ResolveAI",
        "",
        f"Generated {date.today().isoformat()} from the installed `node_modules` tree",
        "(`scripts/generate-license-inventory.py`). Regenerate after dependency changes.",
        "The project itself ships **without a LICENSE file** — the seller must choose",
        "licence terms before listing (see `docs/OWNERSHIP_TRANSFER.md`).",
        "",
        f"Installed packages (top-level copies): **{len(rows)}**.",
        "",
        "| Package | Version | License (package metadata) | Kind |",
        "|---|---|---|---|",
        *rows,
        "",
        "## Third-party assets & services inventory",
        "",
        "| Asset / service | Source | Licence / terms | Notes |",
        "|---|---|---|---|",
        "| Inter & Sora fonts | Google Fonts (loaded at runtime, not bundled) | SIL Open Font License 1.1 | `marketing/index.html`, app CSS |",
        "| Lucide icons | `lucide-react` npm package | ISC | Icon components in app UI |",
        "| pgvector extension | PostgreSQL extension (installed in DB) | PostgreSQL License | Vector search; not vendored in repo |",
        "| Supabase JS client | `@supabase/supabase-js` | MIT | Listed above; talks to buyer's Supabase project |",
        "| Stripe | API + hosted checkout (no SDK bundled) | Stripe API terms | Webhook verification implemented in-repo (HMAC) |",
        "| AI providers | OpenAI / Anthropic / Google / OpenAI-compatible APIs | Provider terms | Server-side API calls only; no provider SDK bundled |",
        "| Favicon / logo marks | Created for this project | Project licence (seller to set) | `public/favicon.svg`, marketing inline SVGs |",
        "| Template leftovers | — | — | Vite's default `vite.svg` removed during packaging |",
        "",
        "No proprietary competitor code, branding, or assets are included.",
        "Chatbase/Intercom/Tidio/Botpress/Crisp were references only.",
        "",
    ]
    out = ROOT / "docs" / "LICENSE_INVENTORY.md"
    out.write_text("\n".join(lines))
    print(f"wrote {out} ({len(rows)} packages)")


if __name__ == "__main__":
    main()
