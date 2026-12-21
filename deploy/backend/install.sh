#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin LC_ALL=C
unset CDPATH

fail() { echo "fund-live-updater: $*" >&2; exit 1; }
if (( $# > 1 )) || [[ $# == 1 && $1 != --enable ]]; then
  fail 'Usage: bash install.sh [--enable] (default: preflight only)'
fi
(( EUID == 0 )) || fail 'Run as root.'
[[ $(uname -m) == x86_64 ]] && grep -Eq '^ID=(ubuntu|"ubuntu")$' /etc/os-release ||
  fail 'Ubuntu x86_64 required.'

script=$(realpath -e -- "${BASH_SOURCE[0]}")
src=$(dirname -- "$script")
control=/usr/local/lib/fund-live
cache=/var/cache/fund-live-updater
units=/etc/systemd/system
service=fund-live-updater.service
timer=fund-live-updater.timer
cd /
for file in updater.py "$service" "$timer"; do
  [[ -f $src/$file && ! -L $src/$file && -s $src/$file ]] || fail "Missing or unsafe sibling: $file"
done

for unit in "$units/$service" "$units/$timer"; do
  [[ ! -L $unit && ( ! -e $unit || -f $unit ) ]] || fail "Unsafe unit destination: $unit"
done

# Neither preflight nor bootstrap inherits credentials or the operator's gh config.
clean=(/usr/bin/env -i PATH="$PATH" LC_ALL=C GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1 GH_NO_EXTENSION_UPDATE_NOTIFIER=1)
"${clean[@]}" HOME=/proc/self/empty GH_CONFIG_DIR=/proc/self/empty/gh \
  /usr/bin/python3 -I -B - "$src/updater.py" "$control" "$cache" <<'PY'
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import stat
import subprocess
import sys


def require(ok, message):
    if not ok:
        sys.exit(f"fund-live-updater: {message}")


require(sys.version_info >= (3, 10), '/usr/bin/python3 >= 3.10 required')
source, control, cache = map(Path, sys.argv[1:])
compile(source.read_bytes(), str(source), 'exec')  # Syntax only; never run the staged copy.
app = Path('/opt/fund-live')


def trusted_dir(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            f'{path} must be a root-owned directory without group/other write access')


trusted_dir(app.parent)
trusted_dir(app)
for directory in (control, cache):
    trusted_dir(directory.parent)
    if directory.exists() or directory.is_symlink():
        trusted_dir(directory)

# Query individual loaded properties, not the unit text, environment or env files.
manager = 'org.freedesktop.systemd1'


def bus(*args):
    return json.loads(subprocess.check_output(['busctl', '--system', '--json=short', *args]))['data']


unit, = bus('call', manager, '/org/freedesktop/systemd1', manager + '.Manager',
            'GetUnit', 's', 'fund-live-backend.service')


def prop(interface, name):
    return bus('get-property', manager, unit, manager + '.' + interface, name)


require(not prop('Unit', 'NeedDaemonReload'), 'Reload and verify pending API unit changes first')
require(prop('Service', 'User') == 'fundlive' and pwd.getpwnam('fundlive').pw_uid != 0,
        'API must run as non-root fundlive')
backend = str(app / 'fund-live-backend')
commands = prop('Service', 'ExecStartEx')
# Exact executable, argv and no prefixes (notably + or ! bypassing User=).
require(len(commands) == 1 and commands[0][:3] == [backend, [backend], []],
        f'Expected exactly ExecStart={backend}')

for name in ('fund-live-backend', 'fund-live-crawler'):
    # A previous bootstrap may already have linked the binaries into a release.
    entry = app / name
    binary = entry.resolve(strict=True)
    if entry.is_symlink():
        require(binary.name == name and binary.parent.parent == app / 'releases'
                and binary.parent.name.isdecimal(), f'Unexpected release link: {name}')
    require(binary.is_relative_to(app) and binary.is_file() and os.access(binary, os.X_OK),
            f'{name} must resolve to a regular executable inside {app}')
    require(binary.stat().st_uid == 0 and not binary.stat().st_mode & 0o022,
            f'{name} must be root-owned and not group/other writable')
    for parent in binary.parents:
        if parent == app:
            break
        trusted_dir(parent)
    with binary.open('rb') as stream:
        header = stream.read(64)
    require(len(header) == 64 and header[:7] == b'\x7fELF\x02\x01\x01'
            and header[16:18] in (b'\x02\x00', b'\x03\x00') and header[18:20] == b'\x3e\x00',
            f'{name} is not an x86_64 ELF executable')

require(shutil.which('gh'), 'Install gh in /usr/local/bin or /usr/bin first')
help_text = subprocess.check_output(['gh', 'attestation', 'verify', '--help'], text=True)
for flag in ('--source-digest', '--source-ref', '--signer-workflow', '--deny-self-hosted-runners', '--bundle', '--predicate-type'):
    require(re.search(r'(?<!\S)' + re.escape(flag) + r'(?=\s|[=\[]|$)', help_text), f'gh attestation verify lacks {flag}')
PY

if (( $# == 0 )); then
  echo 'Preflight passed. No changes made. Run with --enable to install.'
  exit 0
fi

# On reinstall, never race an update or leave a timer armed if bootstrap fails.
if [[ -f $units/$timer ]]; then
  systemctl disable --now "$timer"
fi
if [[ -f $units/$service ]]; then
  case $(systemctl show -p ActiveState --value "$service") in
    inactive|failed) ;;
    *) fail 'Updater not idle. Timer stopped; retry --enable when idle.' ;;
  esac
fi

install -d -o root -g root -m 0700 "$control" "$cache"
staged=''
trap 'if [[ -n $staged ]]; then rm -f -- "$staged"; fi' EXIT
install_atomic() {
  staged=$(mktemp -- "$2.XXXXXXXX")
  install -o root -g root -m "$3" -- "$src/$1" "$staged"
  mv -fT -- "$staged" "$2"
  staged=''
}
install_atomic updater.py "$control/updater.py" 0600
install_atomic "$service" "$units/$service" 0644
install_atomic "$timer" "$units/$timer" 0644
systemctl daemon-reload
"${clean[@]}" HOME="$cache" GH_CONFIG_DIR="$cache/gh" TMPDIR="$cache" \
  /usr/bin/python3 -I /usr/local/lib/fund-live/updater.py bootstrap
systemctl enable --now "$timer"
