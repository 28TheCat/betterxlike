"""Package only the extension's runtime files and installation guide."""
import json
import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--store", action="store_true", help="Create a Chrome Web Store ZIP with runtime files only")
args = parser.parse_args()
manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
package_json_path = root / "package.json"
if package_json_path.exists():
    package_meta = json.loads(package_json_path.read_text(encoding="utf-8"))
    if package_meta.get("version") != manifest.get("version"):
        raise SystemExit(
            f"Version mismatch: manifest.json ({manifest.get('version')}) != package.json ({package_meta.get('version')})"
        )

locale_files = sorted((root / "_locales").glob("*/messages.json"))
locale_keys = {
    file.parent.name: set(json.loads(file.read_text(encoding="utf-8")).keys())
    for file in locale_files
}
all_locale_keys = set().union(*locale_keys.values())
missing_by_locale = {
    locale: sorted(all_locale_keys - keys)
    for locale, keys in locale_keys.items()
    if all_locale_keys - keys
}
if missing_by_locale:
    details = "; ".join(f"{locale}: {', '.join(keys)}" for locale, keys in missing_by_locale.items())
    raise SystemExit(f"Missing locale keys in _locales/*/messages.json -> {details}")

assets = {"manifest.json", manifest["action"]["default_popup"], "popup.js", "popup.css"}
if not args.store:
    assets.update(["README.md", "README.en.md", "README.ja.md", "README.zh-CN.md"])
assets.update(str(file.relative_to(root)) for file in locale_files)
assets.update(manifest["icons"].values())
for script in manifest["content_scripts"]:
    assets.update(script.get("js", []))
    assets.update(script.get("css", []))

output = root / (f"store/better-x-likes-{manifest['version']}-webstore.zip" if args.store else f"better-x-likes-{manifest['version']}.zip")
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, "w", ZIP_DEFLATED) as archive:
    for asset in sorted(assets):
        archive.write(root / asset, asset)

with ZipFile(output) as archive:
    assert archive.testzip() is None
    assert "manifest.json" in archive.namelist()
print(f"Created {output.name} ({output.stat().st_size:,} bytes, {len(assets)} files)")
