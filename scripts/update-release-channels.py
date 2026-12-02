"""Advance Latest and dev after verifying a commit Release, without moving exact tags."""
import json
from pathlib import Path
import re
import subprocess
import sys


def github(path, method='GET', data=None, optional=False):
    arguments = ['gh', 'api', '--method', method, path]
    if data is not None:
        arguments += ['--input', '-']
    result = subprocess.run(arguments, input=json.dumps(data).encode() if data is not None else None,
                            capture_output=True, timeout=120)
    if optional and result.returncode and b'(HTTP 404)' in result.stderr:
        return None
    if result.returncode:
        raise RuntimeError('Release channel request failed; no raw credential-bearing output retained')
    return json.loads(result.stdout)


def update(receipt, api=github):
    repository = receipt['repository']
    assert repository in ['ai-specs/kestra-plugin-rbac', 'ai-specs/kestra-plugin-amis-apps']
    commit = receipt['sourceCommit']
    assert re.fullmatch(r'[a-f0-9]{40}', commit)
    prefix = 'repos/' + repository
    release = api(f"{prefix}/releases/{receipt['releaseId']}")
    assert release['draft'] is False and release['prerelease'] is False
    assert release['tag_name'] == receipt['tagName'] == 'commit-' + commit
    exact = api(prefix + '/git/ref/tags/' + receipt['tagName'])
    assert exact['object'] == {'type': 'commit', 'sha': commit} or (
        exact['object'].get('type') == 'commit' and exact['object'].get('sha') == commit)
    existing = api(prefix + '/git/ref/tags/dev', optional=True)
    if existing:
        assert existing['object']['type'] == 'commit', 'dev must be a lightweight commit pointer'
        current = existing['object']['sha']
        if current != commit:
            comparison = api(f'{prefix}/compare/{current}...{commit}')
            status = comparison['status']
            if status == 'behind':
                return {'updated': False, 'reason': 'newer-dev-already-published', 'dev': current}
            assert status == 'ahead', 'Diverged dev channel requires maintainer review'
        else:
            latest = api(prefix + '/releases/latest', optional=True)
            if latest and latest['id'] == release['id']:
                return {'updated': False, 'reason': 'already-current', 'dev': commit, 'releaseId': release['id']}
    api(f"{prefix}/releases/{release['id']}", 'PATCH', {'make_latest': 'true'})
    if existing:
        if existing['object']['sha'] != commit:
            api(prefix + '/git/refs/tags/dev', 'PATCH', {'sha': commit, 'force': False})
    else:
        api(prefix + '/git/refs', 'POST', {'ref': 'refs/tags/dev', 'sha': commit})
    actual = api(prefix + '/git/ref/tags/dev')
    latest = api(prefix + '/releases/latest')
    assert actual['object']['type'] == 'commit' and actual['object']['sha'] == commit
    assert latest['id'] == release['id'], 'Latest channel differs after update'
    return {'updated': True, 'dev': commit, 'releaseId': release['id']}


if __name__ == '__main__':
    try:
        print(json.dumps(update(json.loads(Path(sys.argv[1]).read_text()))))
    except Exception:
        raise SystemExit('Release channel update failed; inspect current Latest/dev before retrying')
