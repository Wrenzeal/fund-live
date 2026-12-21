#!/usr/bin/env python3
"""FundLive pull updater. No token, repository checkout or release-provided hooks."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from typing import NamedTuple
from urllib.request import Request, urlopen

REPO = 'Wrenzeal/fund-live'
BINS = ('fund-live-backend', 'fund-live-crawler')
ARCHIVE = 'fund-live-backend-linux-amd64.tar.gz'
LEGACY_VERSION = '2026.11.03-holding-opening'
# Reviewed tree for the existing holding-opening database; do not learn from a new package.
BASELINE = '1b100c680f2a46b0fb7d791e1a0ce412daa2c91f389db1951edacc774fa2774a'
MB = 1024 * 1024


class Release(NamedTuple):
    id: str
    commit: str


def download(url, limit):
    req = Request(url, headers={'User-Agent': 'FundLive-updater/1'})
    with urlopen(req, timeout=30) as response:
        if not response.url.startswith('https://'):
            raise RuntimeError('Non-HTTPS redirect')
        data = response.read(limit + 1)
    if not data or len(data) > limit:
        raise RuntimeError('Unexpected response size')
    return data


def latest():
    rows = json.loads(download(f'https://api.github.com/repos/{REPO}/releases?per_page=30', 2 * MB))
    candidates = []
    for row in rows:
        match = re.fullmatch(r'backend-([1-9][0-9]{0,19})-([0-9a-f]{40})', row['tag_name'])
        if match and not row['draft'] and not row['prerelease']:
            candidates.append(Release(*match.groups()))
    if not candidates:
        raise RuntimeError('No published backend release found')
    return max(candidates, key=lambda item: int(item.id))


def verify(archive, bundle, release):
    subprocess.run([
        'gh', 'attestation', 'verify', str(archive), '--bundle', str(bundle),
        '--repo', REPO, '--signer-workflow', REPO + '/.github/workflows/backend-release.yml',
        '--source-ref', 'refs/heads/main', '--source-digest', release.commit,
        '--deny-self-hosted-runners', '--predicate-type', 'https://slsa.dev/provenance/v1',
    ], check=True, timeout=90)


def stage_release(release, directory):
    url = f'https://github.com/{REPO}/releases/download/backend-{release.id}-{release.commit}/'
    archive = directory / ARCHIVE
    bundle = directory / 'provenance.json'
    checksum = download(url + 'SHA256SUMS', 512).decode('ascii').strip()
    data = download(url + ARCHIVE, 100 * MB)
    if checksum != hashlib.sha256(data).hexdigest() + '  ' + ARCHIVE:
        raise RuntimeError('SHA256 mismatch')
    archive.write_bytes(data)
    bundle.write_bytes(download(url + bundle.name, 2 * MB))
    verify(archive, bundle, release)

    # Never use extractall: release assets cannot supply paths, permissions, links or scripts.
    expected = {*BINS, 'manifest.json'}
    with tarfile.open(archive, 'r:gz') as tar:
        for member in tar:
            if member.name not in expected or not member.isfile() or member.size <= 0:
                raise RuntimeError('Invalid or duplicate archive member')
            if member.size > (4096 if member.name == 'manifest.json' else 160 * MB):
                raise RuntimeError('Archive member too large')
            expected.remove(member.name)
            path = directory / member.name
            with tar.extractfile(member) as src, path.open('xb') as dst:
                shutil.copyfileobj(src, dst)
            if member.name in BINS:
                with path.open('rb') as binary:
                    if binary.read(4) != b'\x7fELF':
                        raise RuntimeError('Expected Linux binary')
                path.chmod(0o755)
    if expected:
        raise RuntimeError('Incomplete package')
    meta = json.loads((directory / 'manifest.json').read_text())
    if (meta.get('commit') != release.commit or meta.get('release_id') != release.id
            or not re.fullmatch('[0-9a-f]{64}', meta.get('schema_sha256', ''))):
        raise RuntimeError('Signed manifest does not match release')
    return meta


def read_health():
    with urlopen('http://127.0.0.1:13896/health', timeout=3) as response:
        return json.loads(response.read(8192))


def healthy(data, expected):
    if (data.get('status'), data.get('service'), data.get('storage_mode')) != ('ok', 'FundLive API', 'postgres'):
        return False
    if expected['release_id'] == '0':
        return data.get('version') == LEGACY_VERSION and not data.get('release_id')
    return data.get('commit') == expected['commit'] and data.get('release_id') == expected['release_id']


def link(path, target):
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        new = Path(tmp) / 'link'
        new.symlink_to(target)
        new.replace(path)


class Updater:
    def __init__(self, root):
        self.root = root
        self.releases = root / 'releases'
        self.state_path = root / '.update-state.json'

    def state(self):
        return json.loads(self.state_path.read_text())

    def write_state(self, data):
        with tempfile.TemporaryDirectory(dir=self.root) as tmp:
            path = Path(tmp) / 'state'
            with path.open('w') as file:
                json.dump(data, file)
                file.flush()
                os.fsync(file.fileno())
            path.replace(self.state_path)

    def bootstrap(self):
        """Keep the installed unit and cron paths; make one copy before replacing either path."""
        legacy = dict(release_id='0', commit='', schema_sha256=BASELINE)
        if not self.state_path.exists():
            if not healthy(read_health(), legacy):
                raise RuntimeError('Expected a healthy, unmanaged holding-opening API on PostgreSQL')
            if (self.root / 'current').exists() or (self.root / 'current').is_symlink():
                raise RuntimeError('Existing current link without updater state; inspect before proceeding')
            self.releases.mkdir(exist_ok=True, mode=0o755)
            if any(self.releases.iterdir()):
                raise RuntimeError('Existing releases without updater state; inspect before proceeding')
            with tempfile.TemporaryDirectory(dir=self.root) as tmp:
                stage = Path(tmp) / 'legacy'
                stage.mkdir(mode=0o755)
                for name in BINS:
                    src = self.root / name
                    if src.is_symlink() or not src.is_file():
                        raise RuntimeError('Expected original, regular binaries')
                    shutil.copyfile(src, stage / name)
                    (stage / name).chmod(0o755)
                stage.rename(self.releases / '0')
            self.write_state(dict(current=legacy, previous=None, high_water=0))
        state = self.state()
        if 'pending' in state or not healthy(read_health(), state['current']):
            raise RuntimeError('Existing installation is not healthy; run recovery first')
        self.switch(state['current'])
        for name in BINS:
            link(self.root / name, 'current/' + name)
        print('Bootstrap complete. Original API and crawler preserved in releases/0.')

    def switch(self, meta):
        directory = self.releases / meta['release_id']
        if not all((directory / name).is_file() for name in BINS):
            raise RuntimeError('Missing installed binaries')
        link(self.root / 'current', directory.relative_to(self.root))

    def restart(self, expected):
        subprocess.run(['systemctl', 'restart', 'fund-live-backend.service'], check=True, timeout=75)
        for attempt in range(20):
            try:
                if healthy(read_health(), expected):
                    print('Healthy:', expected['release_id'], expected['commit'], flush=True)
                    return
            except (OSError, ValueError):
                pass
            time.sleep(2)
        raise RuntimeError('API failed build identity or health check')

    def recover(self, state):
        print('Restoring last healthy build', state['current']['release_id'], flush=True)
        self.switch(state['current'])
        self.restart(state['current'])
        state.pop('pending')
        self.write_state(state)

    def activate(self, state, target, rollback=False, staged=None):
        # Journal before switching. A killed updater restores the last known good pair on next run.
        state.update(pending=target, high_water=max(state['high_water'], int(target['release_id'])))
        self.write_state(state)
        try:
            if staged is not None:
                staged.rename(self.releases / target['release_id'])
            self.switch(target)
            self.restart(target)
            self.write_state(dict(current=target, previous=None if rollback else state['current'],
                                  high_water=state['high_water']))
        except Exception:
            self.recover(state)
            raise

    def rollback(self):
        state = self.state()
        if 'pending' in state:
            self.recover(state)
        elif state.get('previous'):
            self.activate(state, state['previous'], rollback=True)
        else:
            raise RuntimeError('No previous release')

    def update(self, approval=None, check=False):
        state = self.state()
        if 'pending' in state:
            if check:
                raise RuntimeError('Interrupted activation; recovery required')
            self.recover(state)
            return
        release = latest()
        if int(release.id) <= state['high_water']:
            print('No newer release. Active:', state['current']['release_id'], 'last attempted:', state['high_water'])
            return
        print('Candidate:', release.id, release.commit, flush=True)
        with tempfile.TemporaryDirectory(dir=self.root) as tmp:
            directory = Path(tmp) / 'payload'
            directory.mkdir(mode=0o755)
            meta = stage_release(release, directory)
            if meta['schema_sha256'] != state['current']['schema_sha256'] and approval != release.commit:
                raise RuntimeError('Database files changed. Review migrations, back up and apply separately; approve exact commit manually.')
            if approval and approval != release.commit:
                raise RuntimeError('Candidate changed since approval')
            if check:
                print('Verified without activation')
                return
            dest = self.releases / release.id
            if dest.exists():
                raise RuntimeError('Candidate directory already exists; inspect it manually')
            self.activate(state, meta, staged=directory)
        self.prune()

    def prune(self):
        state = self.state()
        keep = {'0', state['current']['release_id'], state['previous']['release_id']}
        dirs = sorted((d for d in self.releases.iterdir() if d.name.isdecimal() and not d.is_symlink()
                       and (d / 'manifest.json').is_file()), key=lambda d: int(d.name), reverse=True)
        for directory in dirs[5:]:
            if directory.name not in keep:
                shutil.rmtree(directory)


def main():
    import fcntl
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['bootstrap', 'check', 'update', 'rollback', 'status'])
    parser.add_argument('--approve-schema', metavar='COMMIT')
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error('Run as root')
    os.environ['PATH'] = '/usr/local/bin:/usr/bin:/bin'
    os.umask(0o022)
    app = Updater(Path('/opt/fund-live'))
    for path in (app.root, app.releases):
        if path.exists() and (path.is_symlink() or path.stat().st_uid or path.stat().st_mode & 0o022):
            raise RuntimeError(f'Unsafe installation directory: {path}')
    for path in (app.state_path, app.root / '.updater.lock'):
        if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_uid or path.stat().st_mode & 0o022)):
            raise RuntimeError(f'Unsafe state: {path}')
    with (app.root / '.updater.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.command == 'bootstrap':
            app.bootstrap()
        elif args.command == 'status':
            print(json.dumps(app.state(), indent=2))
        elif args.command == 'rollback':
            app.rollback()
        else:
            app.update(args.approve_schema, check=args.command == 'check')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print('Updater stopped:', exc, file=sys.stderr)
        sys.exit(1)
