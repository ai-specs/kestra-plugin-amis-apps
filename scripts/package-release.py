import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
NATIVE_EDITOR_CASES = [
    'native component panel canvas and property panel are usable',
    'native component insertion and field properties persist after reload',
    'native undo redo survive the isolated preview round trip',
    'a new draft clears the previous saved message',
    'switching files resets history without undoing into another file',
    'unchanged files switch and reload without discard confirmation',
]


def verify_native_editor_cases(experience):
    assert (experience['passed'], experience['failed'], experience['skipped'], experience['notRun']) == (len(NATIVE_EDITOR_CASES), 0, 0, 0), 'Native editor experience did not pass'
    assert [case['name'] for case in experience['cases']] == NATIVE_EDITOR_CASES, 'Native editor case identity or order differs'


def sha256(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def verify_p1(kind, commit, jar_hash):
    report_root = ROOT / 'ui/reports'
    path = report_root / ('p1-' + kind + '.json')
    report = json.loads(path.read_text())
    manifest_path = ROOT / 'contracts/p1-cases.json'
    expected = json.loads(manifest_path.read_text())[kind]
    assert report['schemaVersion'] == 1 and report['passed'], 'P1 report did not pass: ' + kind
    assert report['scope'] == ('test-transport' if kind == 'transport' else 'production-execution'), 'P1 report scope differs'
    assert report['manifestSha256'] == sha256(manifest_path), 'P1 case manifest hash differs'
    assert report['sourceCommit'] == commit, 'P1 source commit differs'
    names = sorted(filter(None, subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT).decode().split('\0')))
    source_files = {name: sha256(ROOT / name) for name in names}
    source_hash = hashlib.sha256(json.dumps(source_files, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    assert report['sourceSha256'] == source_hash, 'P1 source snapshot hash differs'
    if kind == 'production':
        assert report.get('sourceStable') is True, 'P1 production source was not stable'
        for boundary in ['sourceAtStart', 'sourceAtEnd']:
            snapshot = report.get(boundary)
            assert isinstance(snapshot, dict), 'P1 production source boundary missing'
            assert snapshot.get('sourceCommit') == commit and snapshot.get('sourceSha256') == source_hash, 'P1 production source boundary differs'
    cases = report['cases']
    assert sorted(item['id'] for item in cases) == sorted(expected), 'P1 exact case IDs differ'
    assert report['stats'] == {'expected': len(expected), 'passed': len(expected), 'failed': 0, 'skipped': 0, 'notRun': 0}, 'P1 incomplete matrix'
    host = json.loads((ROOT / '.integration/host-provenance.json').read_text())
    assert report['hostImage'] == host['image'] and report['hostExecutableSha256'] == host['sha256'], 'P1 formal host differs'
    valid_jar = report.get('jarSha256') == jar_hash if kind == 'production' else report.get('jarSha256') in (None, jar_hash)
    assert valid_jar, 'P1 runtime jar differs'
    for item in cases:
        assert item['status'] == 'passed' and item['evidence'], 'P1 case lacks passed evidence'
        for entry in item['evidence']:
            target = (report_root / entry['path']).resolve()
            assert target.is_relative_to(report_root.resolve()), 'P1 evidence path escapes reports'
            assert target.is_file() and sha256(target) == entry['sha256'], 'P1 evidence hash differs'
    return report


def verify_editor_snapshot(artifact, snapshot):
    with zipfile.ZipFile(artifact) as archive:
        prefix = 'META-INF/kestra/amis-apps/editor/'
        expected = {str(path.relative_to(snapshot)): path.read_bytes() for path in snapshot.rglob('*') if path.is_file()}
        actual = {name[len(prefix):]: archive.read(name) for name in archive.namelist() if name.startswith(prefix) and not name.endswith('/')}
        assert expected and actual == expected, 'Transport snapshot differs from the actual published editor jar assets'


def verify_transport_source(report):
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    inputs = report['inputs']
    assert inputs['sourceSHA'] == commit, 'P3 transport source commit differs'
    source = ROOT / 'editor/src'
    expected = {path.relative_to(source).as_posix(): sha256(path) for path in sorted(source.rglob('*')) if path.is_file()}
    assert expected and inputs['source'] == expected, 'P3 transport editor source projection differs'


def verify_p3_inputs(artifact, jar_hash):
    assert (ROOT / 'contracts/p3-cases.json').is_file(), 'Missing fixed P3 manifest'
    assert (ROOT / 'editor/reports/p3-production.json').is_file(), 'Missing P3 production report'
    assert (ROOT / '.work/p3-browser-tests/artifact-stage/transport-summary.json').is_file(), 'Missing portable P3 transport report'
    subprocess.check_call(['node', str(ROOT / 'scripts/check-p3-report.mjs'), jar_hash], cwd=ROOT)
    transport_stage = ROOT / '.work/p3-browser-tests/artifact-stage'
    subprocess.check_call(['node', str(ROOT / 'editor/tests/stage-report.mjs'), 'verify', str(transport_stage)], cwd=ROOT)
    verify_transport_source(json.loads((transport_stage / 'transport-summary.json').read_text()))
    verify_editor_snapshot(artifact, transport_stage / 'snapshot/dist')
    experience_root = ROOT / '.work/editor-experience/stage'
    experience = json.loads((experience_root / 'report.json').read_text())
    verify_native_editor_cases(experience)
    assert experience['inputs']['commit'] == subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(), 'Native editor experience commit differs'
    assert experience['inputs']['source'] == {path.relative_to(ROOT / 'editor/src').as_posix(): sha256(path) for path in (ROOT / 'editor/src').rglob('*') if path.is_file()}, 'Native editor experience source differs'
    assert experience['inputs']['assets'] == {path.relative_to(transport_stage / 'snapshot/dist').as_posix(): sha256(path) for path in (transport_stage / 'snapshot/dist').rglob('*') if path.is_file()}, 'Native editor experience assets differ'
    for case in experience['cases']:
        assert case['status'] == 'passed' and case['attachments']
        for attachment in case['attachments']:
            path = experience_root / attachment['path']
            assert path.resolve().is_relative_to(experience_root.resolve()) and not path.is_symlink()
            assert sha256(path) == attachment['sha256'], 'Native editor screenshot differs'
    return transport_stage


def stage(destination):
    destination = destination.resolve()
    assert destination.is_relative_to(ROOT / '.work') and not destination.exists(), 'Use a new owned .work release directory'
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    assert not subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True), 'Release requires a clean committed source tree'
    source_ci = None
    if os.environ.get('GITHUB_EVENT_NAME') == 'workflow_run':
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())['workflow_run']
        assert event['conclusion'] == 'success' and event['status'] == 'completed', 'Source CI must have completed successfully'
        assert event['event'] == 'push' and event['head_branch'] == 'main' and event['head_sha'] == commit, 'Source CI head differs'
        assert event['name'] == 'AMIS independent checks' and event['head_repository']['full_name'] == 'ai-specs/kestra-plugin-amis-apps', 'Unexpected source workflow'
        source_ci = {'runId': event['id'], 'headSha': commit, 'status': 'completed', 'conclusion': 'success', 'event': 'push', 'branch': 'main'}
    else:
        assert os.environ.get('CI') != 'true', 'Formal publication requires a completed workflow_run event'
        assert os.environ.get('GITHUB_SHA', commit) == commit, 'Release commit differs from CI head'
    build = ROOT / os.environ.get('AMIS_BUILD_DIR', 'build')
    artifacts = list((build / 'libs').glob('*.jar'))
    assert len(artifacts) == 1, 'Exactly one tested thin jar required'
    summary = json.loads((ROOT / 'ui/reports/summary.json').read_text())
    assert summary['acceptancePassed'] and not summary['failures'], 'Complete independent UI gate required'
    for name in ['unit.xml', 'inputs.json', 'translations.json', 'chromium.json', 'extension-chromium.json', 'preferences-red.json']:
        assert (ROOT / 'ui/reports' / name).is_file(), 'Missing independent UI evidence: ' + name
    extension_browser = json.loads((ROOT / 'ui/reports/extension-chromium.json').read_text())
    assert extension_browser['stats']['expected'] == 1 and extension_browser['stats']['unexpected'] == 0 \
        and extension_browser['stats']['skipped'] == 0 and extension_browser['stats']['flaky'] == 0, 'AMIS extension browser gate required'
    jar_hash = sha256(artifacts[0])
    p1_reports = {kind: verify_p1(kind, commit, jar_hash) for kind in ['transport', 'production']}
    assert p1_reports['transport']['sourceSha256'] == p1_reports['production']['sourceSha256'], 'P1 report sources differ'
    subprocess.check_call(['node', str(ROOT / 'scripts/check-p2-report.mjs'), str(ROOT), jar_hash], cwd=ROOT)
    transport_stage = verify_p3_inputs(artifacts[0], jar_hash)
    payload = destination / 'release'
    payload.mkdir(parents=True)
    shutil.copytree(transport_stage, payload / 'editor-reports/transport')
    shutil.copytree(ROOT / '.work/editor-experience/stage', payload / 'editor-reports/experience')
    production_destination = payload / 'editor-reports/production'
    production_destination.mkdir(parents=True)
    shutil.copy2(ROOT / 'editor/reports/p3-production.json', production_destination / 'p3-production.json')
    shutil.copytree(ROOT / 'editor/reports/p3-production-evidence', production_destination / 'p3-production-evidence')
    shutil.copytree(ROOT / 'examples/p3', payload / 'examples/p3')
    shutil.copy2(artifacts[0], payload / 'kestra-amis-apps.jar')
    for source, target in [(build / 'reports', 'java-reports'), (build / 'test-results', 'java-results'),
                           (ROOT / 'ui/reports', 'ui-reports')]:
        assert source.is_dir(), source
        shutil.copytree(source, payload / target)
    shutil.copytree(ROOT / 'examples/p1', payload / 'examples/p1')
    shutil.copytree(ROOT / 'examples/p2', payload / 'examples/p2')
    (payload / 'contracts').mkdir()
    shutil.copy2(ROOT / 'contracts/p1-cases.json', payload / 'contracts/p1-cases.json')
    shutil.copy2(ROOT / 'contracts/p2-cases.json', payload / 'contracts/p2-cases.json')
    shutil.copy2(ROOT / 'contracts/p3-cases.json', payload / 'contracts/p3-cases.json')
    transport_report = payload / 'ui-reports/p1-transport.json'
    transport = json.loads(transport_report.read_text())
    transport['jarSha256'] = jar_hash
    transport_report.write_text(json.dumps(transport, indent=2) + '\n')
    p2_transport = payload / 'ui-reports/p2-transport.json'
    p2_value = json.loads(p2_transport.read_text())
    p2_value['jarSha256'] = jar_hash
    p2_transport.write_text(json.dumps(p2_value, indent=2) + '\n')
    shutil.copy2(ROOT / '.integration/host-provenance.json', payload / 'host-provenance.json')
    shutil.copy2(ROOT / 'host-contract.properties', payload / 'host-contract.properties')
    archive = payload / 'source.tar'
    with archive.open('wb') as output:
        subprocess.run(['git', 'archive', '--format=tar', commit], cwd=ROOT, stdout=output, check=True)
    with tarfile.open(archive) as source:
        assert all(not entry.issym() and not entry.islnk() and not Path(entry.name).is_absolute()
                   and '..' not in Path(entry.name).parts for entry in source), 'Unsafe source snapshot'
    files = {str(path.relative_to(payload)): sha256(path) for path in sorted(payload.rglob('*')) if path.is_file()}
    provenance = {'schemaVersion': 1, 'stage': 'P3', 'repository': 'ai-specs/kestra-plugin-amis-apps', 'commit': commit,
                  'runId': os.environ.get('GITHUB_RUN_ID'), 'sourceCi': source_ci,
                  'jarSha256': sha256(payload / 'kestra-amis-apps.jar'),
                  'host': json.loads((payload / 'host-provenance.json').read_text()), 'files': files,
                  'scope': 'Independent artifact and reports; root production composition remains a separate gate'}
    (payload / 'release-provenance.json').write_text(json.dumps(provenance, indent=2) + '\n')
    print(json.dumps({'commit': commit, 'jarSha256': provenance['jarSha256'], 'files': len(files)}))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python3 scripts/package-release.py NEW_OWNED_WORK_DIRECTORY')
    stage(Path(sys.argv[1]))
