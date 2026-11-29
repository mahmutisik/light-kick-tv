"""Package app/ as a Tizen widget: dist/LightKickTV.wgt.

The package is unsigned. Apps2Samsung ("Custom WGT File") signs it for your TV during install.
Usage: python scripts/build.py
"""
import hashlib
import os
import re
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import jsmin  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(DIST, "LightKickTV.wgt")


def main():
    config = open(os.path.join(APP, "config.xml"), encoding="utf-8").read()
    version = re.search(r'<widget[^>]*\bversion="([^"]+)"', config).group(1)
    os.makedirs(DIST, exist_ok=True)
    if os.path.exists(OUT):
        os.remove(OUT)
    files = []
    for base, _, names in os.walk(APP):
        for name in sorted(names):
            full = os.path.join(base, name)
            files.append((full, os.path.relpath(full, APP).replace(os.sep, "/")))
    # The app's own scripts go in without comments and indentation (less for the TV to read at start;
    # see jsmin.py). Libraries (lib/) are already minified. The files in app/ stay as they are.
    before = after = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        for full, rel in sorted(files, key=lambda f: f[1]):
            if rel.startswith("js/") and rel.endswith(".js"):
                src = open(full, encoding="utf-8").read()
                small = jsmin.shrink(src)
                before += len(src.encode("utf-8"))
                after += len(small.encode("utf-8"))
                z.writestr(rel, small.encode("utf-8"))
            else:
                z.write(full, rel)
    digest = hashlib.sha256(open(OUT, "rb").read()).hexdigest()
    with open(OUT + ".sha256", "w", encoding="utf-8") as f:
        f.write(f"{digest}  LightKickTV.wgt\n")
    print(f"Light Kick TV {version}: {OUT}")
    print(f"{len(files)} files, {os.path.getsize(OUT) // 1024} KB, sha256 {digest}")
    print(f"scripts: {before // 1024} KB -> {after // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
