import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
INCLUDE_FILES = ["manifest.json", "background.js"]
INCLUDE_DIRS = ["icons", "options", "popup", "shared"]


def main():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    DIST.mkdir(parents=True, exist_ok=True)

    files = []
    for rel in INCLUDE_FILES:
        p = ROOT / rel
        if not p.is_file():
            raise FileNotFoundError(f"Missing required file: {rel}")
        files.append((p, rel))

    for d in INCLUDE_DIRS:
        base = ROOT / d
        if not base.is_dir():
            raise FileNotFoundError(f"Missing required directory: {d}")
        for p in sorted(base.rglob("*")):
            if p.is_file():
                # Always use POSIX forward slashes inside XPI/ZIP for Firefox compatibility
                arcname = p.relative_to(ROOT).as_posix()
                files.append((p, arcname))

    zip_path = DIST / f"sitesort-{version}.zip"
    xpi_path = DIST / f"sitesort-{version}.xpi"
    # Fixed-name copy so README links can use releases/latest/download/sitesort.xpi.
    stable_xpi_path = DIST / "sitesort.xpi"

    for out_path in (zip_path, xpi_path, stable_xpi_path):
        with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for src, arcname in files:
                zf.write(src, arcname)
        print(f"Built {out_path} ({len(files)} files, {out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
