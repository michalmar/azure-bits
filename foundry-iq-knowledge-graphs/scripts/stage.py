import argparse
import hashlib
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRAMEWORK = ROOT.parent / ".agents" / "skills" / "aca-web-publish" / "assets" / "app"


def stage_site(destination):
    static = ROOT / "static"
    index = (static / "index.html").read_text(encoding="utf-8")
    for name in ("app.js", "baseline.css", "tokens.css", "workbench.css"):
        asset = static / name
        data = asset.read_bytes()
        version = hashlib.sha256(data).hexdigest()[:16]
        versioned = f"{asset.stem}.{version}{asset.suffix}"
        reference = f'"./{name}"'
        if reference not in index:
            raise ValueError(f"{name} is not referenced by index.html")
        index = index.replace(reference, f'"./{versioned}"')
        (destination / versioned).write_bytes(data)
    (destination / "index.html").write_text(index, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="Stage the code-only image context or browser assets.")
    parser.add_argument("destination", type=Path, help="New directory outside the repository")
    parser.add_argument("--site", action="store_true", help="Stage browser assets with versioned filenames")
    args = parser.parse_args()
    destination = args.destination.resolve()
    if destination.is_relative_to(ROOT.parent):
        parser.error("Use a new directory outside the repository")
    destination.mkdir()
    if args.site:
        stage_site(destination)
        return
    (destination / "app").mkdir()
    (destination / "data").mkdir()
    for name in ("extract.py", "main.py", "retrieval.py", "scenario.py"):
        shutil.copyfile(ROOT / "app" / name, destination / "app" / name)
    shutil.copyfile(ROOT / "Dockerfile", destination / "Dockerfile")
    for name in ("documents.json", "ontology.json"):
        shutil.copyfile(ROOT / "data" / name, destination / "data" / name)
    for name in ("auth.py", "config.py", "storage.py", "requirements.txt"):
        shutil.copyfile(FRAMEWORK / name, destination / name)
    shutil.copyfile(FRAMEWORK / "app.py", destination / "publisher.py")


if __name__ == "__main__":
    main()
