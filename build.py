"""Build both unpacked-extension ZIPs with Python 3."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
FILES = ("background.js", "images.js", "onlinetestpad.js", "panel.css",
         "panel.html", "panel.js", "routerai.js", "Установка.txt", "README.md")


def build(firefox):
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    prefix = "routerai-study/"
    filename = "routerai-study.zip"
    if firefox:
        prefix = ""
        filename = "routerai-study-firefox.zip"
        del manifest["minimum_chrome_version"]
        manifest["permissions"].remove("sidePanel")
        manifest["background"] = {"scripts": ["background.js"], "type": "module"}
        manifest["sidebar_action"] = {
            "default_panel": manifest.pop("side_panel")["default_path"],
            "open_at_install": False,
        }
        manifest["browser_specific_settings"] = {
            "gecko": {
                "id": "routerai-study@g8dman.github.io",
                "strict_min_version": "140.0",
                "data_collection_permissions": {
                    "required": ["authenticationInfo", "websiteContent"]
                },
            }
        }
    with ZipFile(ROOT / filename, "w", ZIP_DEFLATED) as archive:
        archive.writestr(prefix + "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for name in FILES:
            archive.write(ROOT / name, prefix + name)


if __name__ == "__main__":
    build(firefox=False)
    build(firefox=True)
