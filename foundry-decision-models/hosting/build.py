import argparse
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT.parent / ".agents/skills/aca-web-publish/assets/app"


def build(registry: str, server: str, package_feed: str) -> None:
    os.environ.setdefault("AZURE_CONFIG_DIR", str(Path.home() / ".azure-365"))
    os.environ.setdefault("AZD_CONFIG_DIR", str(Path.home() / ".azd-365"))
    tag = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    image = f"decision-web:{tag}"
    with TemporaryDirectory(prefix="decision-image-") as directory:
        context = Path(directory)
        shutil.copyfile(RUNTIME / "app.py", context / "reader.py")
        for name in ("config.py", "auth.py", "storage.py", "requirements.txt"):
            shutil.copyfile(RUNTIME / name, context / name)
        for name in ("azure_app.py", "Dockerfile"):
            shutil.copyfile(ROOT / "hosting" / name, context / name)
        shutil.copytree(
            ROOT / "app", context / "app",
            ignore=shutil.ignore_patterns("__pycache__", "main.py"),
        )
        subprocess.run(
            ["az", "acr", "build", "--registry", registry, "--image", image,
             "--build-arg", f"PIP_INDEX_URL={package_feed}", "--platform", "linux/amd64",
             "--only-show-errors", str(context)],
            stdout=None if os.environ.get("DECISION_BUILD_LOG") else subprocess.DEVNULL,
            check=True,
        )
    digest = subprocess.check_output(
        ["az", "acr", "repository", "show", "--name", registry, "--image", image,
         "--query", "digest", "--output", "tsv"], text=True,
    ).strip()
    if not digest.startswith("sha256:"):
        raise RuntimeError("Missing ACR manifest digest")
    print(f"{server}/decision-web@{digest}")


def stage(destination: Path) -> None:
    destination.mkdir()
    (destination / "static").mkdir()
    shutil.copyfile(ROOT / "static/index.html", destination / "index.html")
    for name in ("workbench-v6.js", "race-v4.js", "policy.js", "pricing-v1.js", "decision.svg",
                 "baseline.css", "workbench-v6.css", "tokens.css"):
        shutil.copyfile(ROOT / "static" / name, destination / "static" / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser("build")
    for option in ("registry", "server", "package-feed"):
        build_parser.add_argument(f"--{option}", required=True)
    commands.add_parser("stage").add_argument("directory", type=Path)
    args = parser.parse_args()
    if args.command == "build":
        build(args.registry, args.server, args.package_feed)
    else:
        stage(args.directory)
