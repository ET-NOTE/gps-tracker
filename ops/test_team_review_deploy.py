"""Exercise a release switch and recovery on a temporary Linux filesystem."""
import io
import json
import tarfile
import tempfile
import unittest
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import review148_deploy as deploy


class ReleaseSwitchTest(unittest.TestCase):
    def exercise_switch(self, fail_public_check, web_only=False, migration_set="1..115"):
        with tempfile.TemporaryDirectory() as temp, ExitStack() as stack:
            root = Path(temp)
            old = root / "baseline" / "web"
            (old / "assets").mkdir(parents=True)
            (old / "assets" / "old.js").write_text("old")
            web = root / "dist-root"
            web.symlink_to(old)
            api = root / "api"
            api.write_bytes(b"old executable")
            artifacts = root / "artifacts"
            artifacts.mkdir()
            candidate = artifacts / "gps-tracker-api"
            candidate.write_bytes(b"new executable")
            archive = artifacts / "web.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                for name, data in [("index.html", b'<script src="/assets/new.js"></script>'), ("assets/new.js", b"new"),
                                   ("car-images/model.jpg", b"image")]:
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    tar.addfile(member, io.BytesIO(data))
            plan = SimpleNamespace(name="test-release", source="f" * 40, previous_api="baseline",
                                   old_web=old, new_web=root / "release" / "web", backup=root / "backup",
                                   artifacts=artifacts, old_digest=deploy.sha(api), migration_set=migration_set,
                                   web_only=web_only, new_digest=deploy.sha(api if web_only else candidate), web_digest=deploy.sha(archive))
            if web_only:
                candidate.unlink()
            stack.enter_context(patch.object(deploy, "API", api))
            stack.enter_context(patch.object(deploy, "WEB", web))
            check_db = stack.enter_context(patch.object(deploy, "check_migrations"))
            restart = stack.enter_context(patch.object(deploy.subprocess, "run"))

            def health(release):
                expected = plan.new_digest if release == plan.name else plan.old_digest
                self.assertEqual(deploy.sha(api), expected)
                return {"ok": True, "db": True, "release": release}

            def public_check(release, files):
                self.assertEqual(web.resolve(), plan.new_web)
                self.assertEqual((web / "assets/old.js").read_text(), "old")
                self.assertTrue(all(path.is_file() for _, path in files))
                self.assertIn("/car-images/model.jpg", dict(files))
                version = json.loads((web / "version.json").read_text())
                self.assertEqual(version["api_release"], plan.previous_api if web_only else plan.name)
                self.assertEqual(version["schema"], 115 if migration_set == "1..115" else 135)
                if migration_set != "1..115":
                    self.assertEqual(version["migration_count"], {"1..115,135":116, "1..115,118,135":117, "1..116,118,135":118}[migration_set])
                self.assertEqual(release, plan)
                if fail_public_check:
                    raise RuntimeError("public check failed")

            stack.enter_context(patch.object(deploy, "local_health", health))
            stack.enter_context(patch.object(deploy, "public_check", public_check))
            if fail_public_check:
                with self.assertRaisesRegex(RuntimeError, "public check failed"):
                    deploy.apply(plan)
                self.assertEqual(web.resolve(), old)
                self.assertEqual(deploy.sha(api), plan.old_digest)
            else:
                with redirect_stdout(io.StringIO()):
                    deploy.apply(plan)
                self.assertEqual(web.resolve(), plan.new_web)
                self.assertEqual(deploy.sha(api), plan.new_digest)
            if web_only:
                restart.assert_not_called()
                self.assertFalse((plan.backup / "api.previous").exists())
            else:
                self.assertEqual(deploy.sha(plan.backup / "api.previous"), plan.old_digest)
            self.assertTrue(check_db.called)
            self.assertTrue(all(c.args == (migration_set,) for c in check_db.call_args_list))

    def test_switches_to_verified_release(self):
        self.exercise_switch(False)

    def test_restores_old_web_and_api_on_public_check_failure(self):
        self.exercise_switch(True)

    def test_web_only_switch_and_rollback_keep_api_running(self):
        for fail in (False, True):
            with self.subTest(fail_public_check=fail):
                self.exercise_switch(fail, web_only=True)

    def test_reservation_web_and_fallback_use_the_sparse_ledger(self):
        for fail in (False, True):
            with self.subTest(fail_public_check=fail):
                for ledger in ("1..115,135", "1..115,118,135", "1..116,118,135"):
                    self.exercise_switch(fail, web_only=True, migration_set=ledger)


if __name__ == "__main__":
    unittest.main()
