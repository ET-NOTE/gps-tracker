"""Team review rollout of migration 135 atop 1..115, with a data-preserving fallback."""
import argparse
import base64
import datetime
from dataclasses import replace
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess

import review148_deploy as release
from review154_schema import BASELINE, MIGRATION, WITH_ADDRESS

SQL = "0135_fleet_reservation_destination_address.sql"
COMPAT = "8e652f5b638848bfde4465a381193f3bdd1d41be38c67063854899532139f4eb"


def schema(plan, mode):
    sql = (plan.artifacts / SQL).read_bytes()
    release.require(hashlib.sha384(sql).hexdigest() == MIGRATION, "unexpected migration bytes")
    result = subprocess.run(["runuser", "-u", "postgres", "--", "/usr/bin/python3", "-", mode,
                             "gps_tracker", base64.b64encode(sql).decode()],
                            input=(plan.artifacts / "review154_schema.py").read_bytes(),
                            stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def recovery_web(plan):
    return plan.new_web.parent.with_name(plan.name + "-recovery") / "web"


def preflight(plan):
    health = release.preflight(plan)
    release.require(release.sha(plan.artifacts / "gps-tracker-api-compat") == COMPAT, "fallback API differs")
    release.require(not recovery_web(plan).parent.exists(), "fallback web already staged")
    release.require(schema(plan, "check")["digest"] == BASELINE, "unexpected ledger")
    return health


def prepare_recovery(plan):
    plan.backup.mkdir(mode=0o700)
    compat = plan.backup / "api.compat"
    shutil.copy2(plan.artifacts / "gps-tracker-api-compat", compat)
    release.require(release.sha(compat) == COMPAT, "fallback copy differs")
    target = recovery_web(plan)
    target.parent.mkdir()
    shutil.copytree(plan.old_web, target, symlinks=True, copy_function=os.link)
    # Old and new open pages can both finish loading their lazy bundles.
    for asset in (plan.new_web / "assets").iterdir():
        dst = target / "assets" / asset.name
        if asset.is_file() and not dst.exists():
            os.link(asset, dst)
    version = json.loads((target / "version.json").read_text())
    version.update(release=target.parent.name, api_release=plan.previous_api, schema=135, migration_count=116)
    pending = target / "version.recovery.tmp"
    pending.write_text(json.dumps(version) + "\n")
    os.replace(pending, target / "version.json")  # Do not edit the old hard link.


def recover(plan):
    release.require(schema(plan, "check")["digest"] == WITH_ADDRESS, "unexpected fallback schema")
    release.require(release.WEB.resolve() in (plan.old_web, plan.new_web, recovery_web(plan)),
                    "another web release is active")
    api = release.sha(release.API)
    release.require(api in (plan.old_digest, plan.new_digest, COMPAT), "another API is active")
    release.require(release.sha(plan.backup / "api.compat") == COMPAT, "fallback executable changed")
    if api != COMPAT:
        release.set_api(plan, plan.backup / "api.compat", COMPAT)
    else:
        subprocess.run(["systemctl", "start", "gps-tracker-api"], check=True)
    release.local_health(plan.previous_api)
    if release.WEB.resolve() != recovery_web(plan):
        release.set_web(plan, recovery_web(plan))
    previous = replace(plan, web_only=True, new_digest=plan.old_digest)
    release.public_check(previous, [("/corporate", recovery_web(plan) / "index.html"),
                                    ("/version.json", recovery_web(plan) / "version.json")])
    return dict(api_sha256=COMPAT, web=str(recovery_web(plan)), schema=schema(plan, "check"))


def apply(plan):
    preflight(plan)
    assets = release.prepare_web(plan, schema=135, migration_count=116)
    prepare_recovery(plan)
    started = datetime.datetime.now(datetime.timezone.utc)
    try:
        migration = schema(plan, "apply")
        release.set_api(plan, plan.artifacts / "gps-tracker-api", plan.new_digest)
        health = release.local_health(plan.name)
        release.set_web(plan, plan.new_web)
        files = [("/corporate", plan.new_web / "index.html"), ("/version.json", plan.new_web / "version.json")]
        files.extend(("/" + p.relative_to(plan.new_web).as_posix(), p) for p in assets)
        release.public_check(plan, files)
        release.require(schema(plan, "check")["digest"] == WITH_ADDRESS, "post-switch ledger differs")
    except BaseException:
        # If commit acknowledgement was lost, ask the database before choosing an API.
        if schema(plan, "check")["digest"] == WITH_ADDRESS:
            recover(plan)
        raise
    return dict(started=started.isoformat(), verified=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                health=health, public_files_verified=len(files), migration=migration, api_sha256=release.sha(release.API))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("check", "apply", "recover"))
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args()
    plan = release.Release(**json.loads(args.manifest.read_text()))
    release.require(plan.name == "review154-20261202-r1" and plan.previous_web == "review153-20261202-r1"
                    and plan.previous_api == "review152-20261202-r1" and not plan.web_only, "unexpected release")
    release.require(os.geteuid() == 0 and socket.gethostname() == "seriallog.cafe24.com", "unexpected host or user")
    with (plan.artifacts.parent / "deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        action = {"check": preflight, "apply": apply, "recover": recover}[args.action]
        print(json.dumps(action(plan), indent=2))
