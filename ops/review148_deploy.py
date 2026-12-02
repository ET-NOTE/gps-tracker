"""Install a verified team-review web/API pair against an exact reviewed migration set."""
import argparse
import datetime
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import socket
import subprocess
import tarfile
import time
import urllib.request
from dataclasses import dataclass

MIGRATION_SETS = {
    "1..116,118,135": (135, 118, "9a4c4b609be5360147e5093f62ec8cecc3ab5b21af9be42901d4d2aa9f78d365"),
    "1..115": (115, 115, "68890bce05837d65c26ffb342b847c555276891cf8e4a4948cb982372735a932"),
    "1..115,118,135": (135, 117, "ab5cd905dad9567a3b067fb606007fd7330148c714b60dac49fad52c474f47bc"),
    "1..115,135": (135, 116, "3420e02d25048da41959556d5582657b83451db91d96c0979b2430d409d968ce"),
}

@dataclass(frozen=True)
class Release:
    name: str
    source: str
    previous_web: str
    previous_api: str
    old_digest: str
    new_digest: str
    web_digest: str
    web_only: bool = False
    migration_set: str = "1..115"

    def __post_init__(self):
        if self.migration_set not in MIGRATION_SETS:
            raise ValueError("unknown migration set")
        if not isinstance(self.web_only, bool) or self.web_only != (self.old_digest == self.new_digest):
            raise ValueError("web-only releases must retain the current API digest")
        for name in (self.name, self.previous_web, self.previous_api):
            if not re.fullmatch(r"[a-z][a-z0-9-]{1,80}", name):
                raise ValueError("invalid release name")
        if self.name in (self.previous_web, self.previous_api):
            raise ValueError("release must be distinct from baseline")
        for digest, width in [(self.source, 40), (self.old_digest, 64), (self.new_digest, 64), (self.web_digest, 64)]:
            if not re.fullmatch("[0-9a-f]{" + str(width) + "}", digest):
                raise ValueError("invalid source or artifact digest")

    @property
    def artifacts(self):
        return Path("/var/lib/gps-team-review") / self.name

    @property
    def old_web(self):
        return Path("/home/mmm/releases") / self.previous_web / "web"

    @property
    def new_web(self):
        return Path("/home/mmm/releases") / self.name / "web"

    @property
    def backup(self):
        return Path("/home/mmm/backups") / self.name


REVIEW148 = Release(
    name="review148-20261119-r1", source="a0e945d91de633cc82d927161edebbd783ab1ef5",
    previous_web="review146-20261118-r1", previous_api="runtime145-20261118-r1",
    old_digest="b0765d1d8e0fd44188cb6856468cd15926b75635e4597cafbfc20371816a060d",
    new_digest="505f0db32306271560a7c1aa6037db0fe54936d85907f57005b14d59206ea0d7",
    web_digest="c0941b0db13bf1467b64e987e8b87210e02995c550e8ad0557a1348595fdf14c",
)
API = Path("/home/mmm/projects/gps-tracker-api/bin/gps-tracker-api")
WEB = Path("/home/mmm/gps-tracker-web/dist-root")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def local_health(release):
    for _ in range(30):
        try:
            with urllib.request.urlopen("http://127.0.0.1:3040/gps-tracker/health", timeout=2) as response:
                status = json.load(response)
            if status.get("ok") and status.get("db") and status.get("release") == release:
                return status
        except (OSError, ValueError):
            pass
        time.sleep(0.3)
    raise RuntimeError("unexpected local API health")


def check_migrations(migration_set):
    query = """SELECT version || ':' || encode(checksum,'hex') FROM _sqlx_migrations
               ORDER BY version"""
    prefix = ["runuser", "-u", "postgres", "--", "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-d", "gps_tracker", "-c"]
    rows = subprocess.check_output(prefix + [query])
    require(hashlib.sha256(rows).hexdigest() == MIGRATION_SETS[migration_set][2], "migration checksums differ")
    require(subprocess.check_output(prefix + ["SELECT count(*) FROM _sqlx_migrations WHERE NOT success"]).strip() == b"0", "unsuccessful migration")


def preflight(plan):
    require(WEB.is_symlink() and WEB.resolve() == plan.old_web and sha(API) == plan.old_digest, "baseline release changed")
    if not plan.web_only:
        require(sha(plan.artifacts / "gps-tracker-api") == plan.new_digest, "API artifact mismatch")
    require(sha(plan.artifacts / "web.tar.gz") == plan.web_digest, "web artifact mismatch")
    require(not plan.new_web.parent.exists() and not plan.backup.exists(), "release already staged or used")
    check_migrations(plan.migration_set)
    return local_health(plan.previous_api)


def set_web(plan, target):
    pending = WEB.with_name(".dist-root-" + plan.name)
    pending.symlink_to(target, target_is_directory=True)
    os.replace(pending, WEB)


def set_api(plan, source, digest):
    pending = API.with_name("." + plan.name + ".tmp")
    with source.open("rb") as src, pending.open("xb") as dst:
        shutil.copyfileobj(src, dst)
    require(sha(pending) == digest, "API copy mismatch")
    os.chown(pending, API.stat().st_uid, API.stat().st_gid)
    pending.chmod(0o755)
    os.replace(pending, API)
    subprocess.run(["systemctl", "restart", "gps-tracker-api"], check=True)


def prepare_web(plan, *, schema=115, migration_count=None):
    plan.new_web.mkdir(parents=True)
    with tarfile.open(plan.artifacts / "web.tar.gz") as archive:
        for item in archive:
            path = plan.new_web / item.name
            require(path.resolve().is_relative_to(plan.new_web) and (item.isfile() or item.isdir()), "unexpected archive entry")
            if item.isdir():
                path.mkdir(parents=True, exist_ok=True)
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(item) as src, path.open("xb") as dst:
                    shutil.copyfileobj(src, dst)
                path.chmod(0o644)
    require('"/assets/' in (plan.new_web / "index.html").read_text(), "unexpected web base")
    public = [p for p in (plan.new_web / "assets").iterdir() if p.is_file()]
    require(bool(public), "missing built assets")
    public.extend(p for p in (plan.new_web / "car-images").glob("*") if p.is_file())
    for old in (plan.old_web / "assets").iterdir():
        target = plan.new_web / "assets" / old.name
        if old.is_file() and not target.exists():
            shutil.copy2(old, target)
    if (plan.old_web / "uploads").is_symlink():
        (plan.new_web / "uploads").symlink_to((plan.old_web / "uploads").resolve(), target_is_directory=True)
    version = dict(release=plan.name, api_release=plan.previous_api if plan.web_only else plan.name,
                   schema=schema, purpose="team review", source_commit=plan.source, feature_activation=False)
    if migration_count is not None:
        version["migration_count"] = migration_count
    (plan.new_web / "version.json").write_text(json.dumps(version) + "\n")
    return public


def public_check(plan, files):
    for url, expected in files:
        with urllib.request.urlopen("https://gps.serial.kr" + url, timeout=10) as response:
            require(hashlib.sha256(response.read()).hexdigest() == sha(expected), "public mismatch " + url)
    with urllib.request.urlopen("https://gps.serial.kr/health", timeout=10) as response:
        status = json.load(response)
    expected_api = plan.previous_api if plan.web_only else plan.name
    require(status["release"] == expected_api and status["db"] and status["ok"], "public API health differs")


def apply(plan):
    health = preflight(plan)
    schema, count, _ = MIGRATION_SETS[plan.migration_set]
    new_assets = prepare_web(plan, schema=schema, migration_count=count if count != schema else None)
    plan.backup.mkdir(mode=0o700)
    previous = plan.backup / "api.previous"
    if not plan.web_only:
        shutil.copy2(API, previous)
        require(sha(previous) == plan.old_digest, "backup differs")
    (plan.backup / "web.previous").write_text(str(plan.old_web) + "\n")
    started = datetime.datetime.now(datetime.timezone.utc)
    try:
        if not plan.web_only:
            set_api(plan, plan.artifacts / "gps-tracker-api", plan.new_digest)
            health = local_health(plan.name)
        set_web(plan, plan.new_web)
        files = [("/corporate", plan.new_web / "index.html"), ("/version.json", plan.new_web / "version.json")]
        files.extend(("/" + p.relative_to(plan.new_web).as_posix(), p) for p in new_assets)
        public_check(plan, files)
        check_migrations(plan.migration_set)
    except BaseException:
        if WEB.resolve() == plan.new_web:
            set_web(plan, plan.old_web)
        if not plan.web_only and sha(API) == plan.new_digest:
            set_api(plan, previous, plan.old_digest)
        local_health(plan.previous_api)
        raise
    print(json.dumps(dict(started=started.isoformat(), verified=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                          health=health, public_files_verified=len(files), migrations_verified=count,
                          api_sha256=sha(API), previous_web=str(plan.old_web), backup=str(plan.backup)), indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["check", "apply"])
    parser.add_argument("--manifest", type=Path, help="Reviewed JSON release coordinates and SHA-256 digests")
    args = parser.parse_args()
    plan = Release(**json.loads(args.manifest.read_text())) if args.manifest else REVIEW148
    action = args.action
    require(socket.gethostname() == "seriallog.cafe24.com" and os.geteuid() == 0, "unexpected host or user")
    with (plan.artifacts.parent / "deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if action == "check":
            print(json.dumps(preflight(plan)))
        else:
            apply(plan)
