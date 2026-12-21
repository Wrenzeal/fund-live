"""Offline rollout tests. Only the Linux integration test creates real symlinks."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import updater as u


class DeployTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.app = u.Updater(self.root)
        self.release = u.Release('123', 'a' * 40)
        self.meta = dict(release_id='123', commit='a' * 40, schema_sha256=u.BASELINE, built_at='2026-01-01T00:00:00Z')
        self.legacy = dict(release_id='0', commit='', schema_sha256=u.BASELINE)
        self.app.releases.mkdir()
        self.app.write_state(dict(current=self.legacy, previous=None, high_water=0))
        self.assets = {}
        self.bundle()

    def bundle(self, extra=None):
        files = {name: b'\x7fELF' + bytes(64) for name in u.BINS}
        files['manifest.json'] = json.dumps(self.meta).encode()
        if extra:
            files[extra] = b'not allowed'
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w:gz') as tar:
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        archive = stream.getvalue()
        self.assets = {u.ARCHIVE: archive, 'SHA256SUMS': (hashlib.sha256(archive).hexdigest() + '  ' + u.ARCHIVE + '\n').encode(), 'provenance.json': b'{}'}

    def download(self, url, limit):
        return self.assets[url.split('/')[-1]]

    def run_update(self, approval=None):
        with patch.object(u, 'download', self.download), patch.object(u, 'latest', return_value=self.release), \
             patch.object(u, 'verify') as verify, patch.object(self.app, 'switch') as switch, \
             patch.object(self.app, 'restart', side_effect=self.restart) as restart:
            self.app.update(approval)
            return verify, switch, restart

    def restart(self, expected):
        pass

    def test_success_noop_and_manual_rollback(self):
        verify, switch, restart = self.run_update()
        verify.assert_called_once()
        switch.assert_called_once_with(self.meta)
        restart.assert_called_once_with(self.meta)
        self.assertEqual(self.app.state()['current'], self.meta)
        self.run_update()[0].assert_not_called()
        with patch.object(self.app, 'switch'), patch.object(self.app, 'restart'):
            self.app.rollback()
        self.assertEqual(self.app.state()['current'], self.legacy)
        self.run_update()[0].assert_not_called()

    def test_unhealthy_release_rolls_back_once(self):
        attempted = []
        def restart(meta):
            attempted.append(meta)
            if meta == self.meta:
                raise RuntimeError('unhealthy')
        self.restart = restart
        with self.assertRaises(RuntimeError):
            self.run_update()
        self.assertEqual(attempted, [self.meta, self.legacy])
        self.assertEqual(self.app.state()['current'], self.legacy)
        self.run_update()[0].assert_not_called()

    def test_interrupted_restart_recovers_before_polling(self):
        self.app.write_state(dict(current=self.legacy, previous=None, high_water=123, pending=self.meta))
        verify, switch, restart = self.run_update()
        verify.assert_not_called()
        switch.assert_called_once_with(self.legacy)
        restart.assert_called_once_with(self.legacy)
        self.assertNotIn('pending', self.app.state())

    def test_schema_change_requires_specific_commit(self):
        self.meta['schema_sha256'] = 'b' * 64
        self.bundle()
        for approval in [None, 'c' * 40]:
            with self.assertRaises(RuntimeError):
                self.run_update(approval)
            self.assertEqual(self.app.state()['high_water'], 0)
        self.run_update(self.meta['commit'])
        self.assertEqual(self.app.state()['current'], self.meta)

    def test_digest_provenance_identity_and_paths_fail_closed(self):
        for failure in ['checksum', 'provenance', 'commit', 'release_id', 'path']:
            with self.subTest(failure=failure):
                if failure == 'checksum': self.assets[u.ARCHIVE] += b'extra'
                if failure in ('commit', 'release_id'): self.meta[failure] = '0'
                if failure != 'checksum': self.bundle('../outside' if failure == 'path' else None)
                with patch.object(u, 'latest', return_value=self.release), patch.object(u, 'download', self.download), \
                     patch.object(u, 'verify', side_effect=RuntimeError('invalid') if failure == 'provenance' else None), \
                     patch.object(self.app, 'switch') as switch, self.assertRaises(RuntimeError):
                    self.app.update()
                switch.assert_not_called()
                self.assertEqual(self.app.state()['high_water'], 0)
                self.meta.update(commit=self.release.commit, release_id=self.release.id)

    def test_verification_pins_repo_workflow_branch_and_commit(self):
        with patch.object(subprocess, 'run') as run:
            u.verify(Path('artifact'), Path('bundle'), self.release)
        args = run.call_args.args[0]
        for flag, expected in [('--repo', u.REPO), ('--source-digest', self.release.commit), ('--source-ref', 'refs/heads/main'),
                               ('--signer-workflow', u.REPO + '/.github/workflows/backend-release.yml')]:
            self.assertEqual(args[args.index(flag) + 1], expected)
        self.assertIn('--deny-self-hosted-runners', args)
        self.assertTrue(run.call_args.kwargs['check'])

    def test_latest_ignores_other_products_drafts_and_prereleases(self):
        def row(tag, draft=False, prerelease=False):
            return dict(tag_name=tag, draft=draft, prerelease=prerelease)
        releases = [row('other'), row('backend-99-' + 'a' * 40), row('backend-123-' + 'a' * 40),
                    row('backend-124-' + 'b' * 40, draft=True), row('backend-135-' + 'c' * 40, prerelease=True)]
        with patch.object(u, 'download', return_value=json.dumps(releases)):
            self.assertEqual(u.latest(), self.release)

    def test_check_does_not_change_state_or_activate(self):
        before = self.app.state()
        with patch.object(u, 'latest', return_value=self.release), patch.object(u, 'download', self.download), \
             patch.object(u, 'verify') as verify, patch.object(self.app, 'switch') as switch:
            self.app.update(check=True)
            verify.assert_called_once()
            switch.assert_not_called()
        self.assertEqual(before, self.app.state())
        self.assertEqual(list(self.app.releases.iterdir()), [])

    def test_health_requires_exact_build_and_storage(self):
        good = dict(status='ok', service='FundLive API', storage_mode='postgres', commit=self.release.commit, release_id='123')
        self.assertTrue(u.healthy(good, self.meta))
        for field in good:
            self.assertFalse(u.healthy({**good, field: 'unexpected'}, self.meta))
        self.assertFalse(u.healthy(good, self.legacy))

    @unittest.skipUnless(os.name == 'posix', 'systemd server filesystem')
    def test_legacy_bootstrap_preserves_originals_and_both_entrypoints(self):
        self.app.state_path.unlink()
        for name in u.BINS:
            (self.root / name).write_bytes(b'original')
        with patch.object(u, 'read_health', return_value=dict(service='FundLive API', version=u.LEGACY_VERSION, status='ok', storage_mode='postgres')):
            self.app.bootstrap()
            self.app.bootstrap()
        with patch.object(u, 'download', self.download), patch.object(u, 'latest', return_value=self.release), \
             patch.object(u, 'verify'), patch.object(self.app, 'restart'):
            self.app.update()
            for name in u.BINS:
                self.assertTrue((self.root / name).read_bytes().startswith(b'\x7fELF'))
            self.app.rollback()
            for name in u.BINS:
                self.assertEqual((self.root / name).read_bytes(), b'original')
