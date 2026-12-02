"""Verify the filesystem/API switch and its failure paths without contacting production."""
import json
from pathlib import Path
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import patch

import review154_deploy as deploy
from review148_deploy import Release, sha

class AddressSwitchTest(unittest.TestCase):
    def exercise(self, failure, name):
        config = deploy.TRANSITIONS[name]
        baseline = deploy.release.MIGRATION_SETS[config.migration_set][2]
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
            root = Path(tmp)
            class LocalPlan(Release):
                artifacts = root / 'artifacts'
                old_web = root / 'old' / 'web'
                new_web = root / 'new' / 'web'
                backup = root / 'backup'
            artifacts, old, new = LocalPlan.artifacts, LocalPlan.old_web, LocalPlan.new_web
            artifacts.mkdir()
            (old / 'assets').mkdir(parents=True)
            (old / 'index.html').write_text('previous page')
            (old / 'version.json').write_text(json.dumps(dict(release='old-web', schema=115)))
            (old / 'assets' / 'old.js').write_text('previous code')
            api, web = root / 'api', root / 'dist-root'
            api.write_bytes(b'old')
            web.symlink_to(old)
            for filename in ('gps-tracker-api', 'gps-tracker-api-compat'):
                (artifacts / filename).write_text(filename)
            compat = sha(artifacts / 'gps-tracker-api-compat')
            plan = LocalPlan(name, 'f'*40, 'old-web', 'old-api', sha(api),
                             sha(artifacts/'gps-tracker-api'), 'a'*64, migration_set=config.migration_set)
            ledger = baseline
            def schema(_plan, mode):
                nonlocal ledger
                if mode == 'apply':
                    if failure == 'transaction':
                        raise RuntimeError('transaction')
                    ledger = config.resulting_digest
                return dict(digest=ledger)
            def stage(_plan, **kw):
                self.assertEqual(kw, dict(schema=135, migration_count=config.count))
                (new / 'assets').mkdir(parents=True)
                (new / 'index.html').write_text('candidate')
                (new / 'version.json').write_text('{}')
                (new / 'assets' / 'new.js').write_text('new code')
                return [new/'assets'/'new.js']
            def health(release):
                self.assertEqual(sha(api), compat if release == 'old-api' else plan.new_digest)
                return dict(ok=True, release=release)
            def public(_plan, files):
                self.assertTrue(all(file.exists() for _,file in files))
                if web.resolve() == new and failure == 'public':
                    raise RuntimeError('public')
            stack.enter_context(patch.dict(deploy.TRANSITIONS, {name:deploy.replace(config, fallback=compat)}))
            stack.enter_context(patch.object(deploy, 'schema', schema))
            for key, value in [('API', api), ('WEB', web), ('preflight', lambda p: True),
                               ('prepare_web', stage), ('public_check', public), ('local_health', health)]:
                stack.enter_context(patch.object(deploy.release, key, value))
            stack.enter_context(patch.object(deploy.release.os, 'chown'))
            restart = stack.enter_context(patch.object(deploy.subprocess, 'run'))
            if failure:
                with self.assertRaisesRegex(RuntimeError, failure):
                    deploy.apply(plan)
            else:
                self.assertTrue(deploy.apply(plan)['health']['ok'])
            self.assertEqual(json.loads((old/'version.json').read_text())['schema'],115)
            if failure == 'public':
                self.assertEqual(web.resolve(),deploy.recovery_web(plan))
                self.assertEqual(sha(api),compat)
                self.assertEqual(json.loads((web/'version.json').read_text())['schema'],135)
                self.assertTrue((web/'assets/new.js').exists())
            elif failure == 'transaction':
                self.assertEqual(web.resolve(),old)
                self.assertEqual(sha(api),plan.old_digest)
                restart.assert_not_called()
            else:
                self.assertEqual(web.resolve(),new)
                self.assertEqual(sha(api),plan.new_digest)

    def test_switch_and_recovery(self):
        for failure in (None,'transaction','public'):
            for name in deploy.TRANSITIONS:
                with self.subTest(failure=failure, name=name):
                    self.exercise(failure, name)

if __name__ == '__main__':
    unittest.main()
