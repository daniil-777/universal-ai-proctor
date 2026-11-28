"""Package a Git build and switch only the browser client on the existing Caddy site."""
import argparse
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile

CADDY = "process-guide-oracle-caddy-1"
CADDYFILE = "/etc/caddy/Caddyfile"
IMPORT = "import /config/cueveris-web/document-browser.caddy"
SHA = re.compile(r"[0-9a-f]{40}")
ROOT = Path(__file__).resolve().parents[2]
ROUTES = Path(__file__).with_suffix(".caddy")
HOST = "process-guide.140-238-175-209.sslip.io"


def command(*args, data=None):
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, check=True).stdout


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def add_file(archive, name, content, length):
    entry = tarfile.TarInfo(name)
    entry.size = length
    entry.mode = 0o644
    archive.addfile(entry, content)


def allowed(name):
    parts = PurePosixPath(name).parts
    return (name in {"public/index.html", "public/cueveris-release.json"}
            or parts[:2] in {("public", "assets"), ("public", "document-readers")}) and all(
        re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.+-]*", part) for part in parts
    ) and str(PurePosixPath(name)) == name


def pack(args):
    get = lambda *a: command("git", "-C", str(ROOT), *a).decode().strip()
    revision = get("rev-parse", "HEAD")
    require(not get("status", "--porcelain"), "Commit the release before packaging.")
    app = json.loads((ROOT / "package.json").read_text())["version"]
    library = json.loads((ROOT / "packages/document-intelligence/package.json").read_text())["version"]
    require(get("rev-parse", args.tag + "^{commit}") == revision, "Tag must identify the checked-out commit.")
    dist = ROOT / "frontend/dist"
    html = (dist / "index.html").read_text()
    entry = re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', html).group(1)
    require((dist / entry.lstrip("/")).is_file(), "Browser entry is missing.")
    detector = dist / "document-readers/handwriting/PP-OCRv5_mobile_det.onnx"
    require(digest(detector) == "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d", "Wrong detector.")
    require(json.loads((detector.parent / "capabilities.json").read_text()).get("trocr"), "Install the production handwriting pack.")
    release = {"appVersion": app, "documentLibraryVersion": library, "gitCommit": revision, "gitTag": args.tag, "entry": entry}
    paths = [dist / "index.html"]
    for dirname in ("assets", "document-readers"):
        paths.extend(sorted(p for p in (dist / dirname).rglob("*") if p.is_file()))
    with args.archive.open("xb") as output:
        with tarfile.open(fileobj=output, mode="w:gz", compresslevel=3) as archive:
            for path in paths:
                name = "public/" + path.relative_to(dist).as_posix()
                require(allowed(name) and not path.is_symlink(), f"Unexpected release file {name}")
                with path.open("rb") as handle:
                    add_file(archive, name, handle, path.stat().st_size)
            data = (json.dumps(release, indent=2) + "\n").encode()
            add_file(archive, "public/cueveris-release.json", io.BytesIO(data), len(data))
    print(json.dumps({**release, "files": len(paths) + 1, "sha256": digest(args.archive)}))


def read_mount(target):
    entries = json.loads(command("docker", "inspect", "--format", "{{json .Mounts}}", CADDY))
    item = next(e for e in entries if e["Destination"] == target)
    return Path(item["Source"])


def selected(web):
    current = web / "current"
    if not current.is_symlink():
        require(not current.exists(), "Current version pointer is not a symlink.")
        return "legacy"
    link = Path(os.readlink(current))
    require(len(link.parts) == 3 and link.parts[0] == "releases" and link.parts[2] == "public"
            and SHA.fullmatch(link.parts[1]), "Unrecognized version pointer.")
    return link.parts[1]


def point(web, revision):
    current = web / "current"
    if revision == "legacy":
        current.unlink(missing_ok=True)
        return
    require(SHA.fullmatch(revision) and (web / "releases" / revision / "public/index.html").is_file(), "Release is missing.")
    temporary = web / f".switch-{os.getpid()}"
    temporary.symlink_to(f"releases/{revision}/public")
    os.replace(temporary, current)


def install_files(web, args):
    require(digest(args.archive) == args.sha256, "Archive checksum differs.")
    dest = web / "releases" / args.revision
    dest.parent.mkdir(exist_ok=True)
    if dest.exists():
        require((dest / "archive.sha256").read_text().strip() == args.sha256, "Different bundle already uses this commit.")
        return
    with tempfile.TemporaryDirectory(dir=dest.parent) as scratch:
        stage = Path(scratch) / "release"
        stage.mkdir()
        names = set()
        with tarfile.open(args.archive, "r:gz") as archive:
            for member in archive:
                require(member.isfile() and allowed(member.name) and member.name not in names, "Unexpected archive member.")
                names.add(member.name)
                path = stage / member.name
                path.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, path.open("xb") as output:
                    shutil.copyfileobj(source, output)
                path.chmod(0o644)
        release = json.loads((stage / "public/cueveris-release.json").read_text())
        require(release["gitCommit"] == args.revision and "public" + release["entry"] in names, "Release identity differs.")
        (stage / "archive.sha256").write_text(args.sha256 + "\n")
        # Reuse hashed filenames across cutovers. Never replace bytes beneath an existing filename.
        shared = web / "shared/assets"
        shared.mkdir(parents=True, exist_ok=True)
        for asset in (stage / "public/assets").rglob("*"):
            if asset.is_file():
                target = shared / asset.relative_to(stage / "public/assets")
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists():
                    require(digest(asset) == digest(target), f"Asset name collision: {target.name}")
                else:
                    os.link(asset, target)
        stage.rename(dest)


def switch_config(original, active):
    lines = original.splitlines(keepends=True)
    existing = [i for i, line in enumerate(lines) if line.strip() == IMPORT]
    require(len(existing) <= 1, "Multiple browser imports found.")
    if existing:
        if not active:
            del lines[existing[0]]
    elif active:
        targets = [i for i, line in enumerate(lines) if line.strip() == "reverse_proxy app:8101"]
        require(len(targets) == 1, "Expected the existing app proxy exactly once.")
        i = targets[0]
        lines.insert(i, re.match(r"^\s*", lines[i]).group() + IMPORT + "\n")
    return "".join(lines)


def probe(revision):
    curl = ["curl", "--fail", "--silent", "--show-error", "--max-time", "18",
            "--resolve", f"{HOST}:443:127.0.0.1", "https://" + HOST]
    def get(path):
        return command(*curl[:-1], curl[-1] + path)
    require(json.loads(get("/api/health")).get("ok"), "The original API failed its health check.")
    html = get("/").decode()
    require("<html" in html, "Missing browser shell.")
    if revision != "legacy":
        release = json.loads(get("/cueveris-release.json"))
        require(release["gitCommit"] == revision and release["entry"] in html, "HTTPS served a different release.")
        require(json.loads(get("/document-readers/handwriting/capabilities.json")).get("trocr"), "Missing reader capability.")


def apply(args):
    require(args.revision == "legacy" or SHA.fullmatch(args.revision), "Invalid release version.")
    os.umask(0o022)
    web = read_mount("/config") / "cueveris-web"
    web.mkdir(mode=0o755, exist_ok=True)
    config = read_mount(CADDYFILE)
    with (web / ".deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        prior = selected(web)
        require(prior in (args.expect, args.revision), f"Expected {args.expect}, found {prior}.")
        if args.action == "activate":
            install_files(web, args)
        if prior == args.revision:
            probe(prior)
            print("Already active:", prior)
            return
        original = config.read_text()
        require(command("docker", "exec", CADDY, "cat", CADDYFILE).decode() == original, "Proxy bind mount differs.")
        desired = switch_config(original, args.revision != "legacy")
        routes = web / "document-browser.caddy"
        if routes.exists():
            require(routes.read_bytes() == ROUTES.read_bytes(), "Existing routing configuration differs.")
        else:
            shutil.copyfile(ROUTES, routes)
        candidate = web / "candidate.Caddyfile"
        candidate.write_text(desired)
        command("docker", "exec", CADDY, "caddy", "validate", "--config", "/config/cueveris-web/candidate.Caddyfile", "--adapter", "caddyfile")
        (web / ("previous-" + prior + ".Caddyfile")).write_text(original)
        def configure(content):
            # Preserve the inode of the single-file Docker bind mount on first install and rollback.
            with config.open("r+") as handle:
                handle.seek(0)
                handle.write(content)
                handle.truncate()
                handle.flush()
                os.fsync(handle.fileno())
            command("docker", "exec", CADDY, "caddy", "reload", "--config", CADDYFILE, "--adapter", "caddyfile")
        try:
            point(web, args.revision)
            if original != desired:
                configure(desired)
            probe(args.revision)
        except BaseException:
            point(web, prior)
            if original != desired:
                configure(original)
            probe(prior)
            raise
        print(json.dumps({"previous": prior, "active": args.revision, "publicHttpsChecked": True}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    build = commands.add_parser("pack")
    build.add_argument("archive", type=Path)
    build.add_argument("--tag", required=True)
    for action in ("activate", "rollback"):
        switch = commands.add_parser(action)
        switch.add_argument("--revision", required=True)
        switch.add_argument("--expect", required=True)
        if action == "activate":
            switch.add_argument("archive", type=Path)
            switch.add_argument("--sha256", required=True)
    args = parser.parse_args()
    if args.action == "pack":
        pack(args)
    else:
        apply(args)


if __name__ == "__main__":
    main()
