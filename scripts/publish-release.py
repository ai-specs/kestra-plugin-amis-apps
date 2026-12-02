"""Promote this repository's verified Actions ZIP to a permanent commit Release."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = 'ai-specs/kestra-plugin-amis-apps'
SOURCE_WORKFLOW = '.github/workflows/foundation.yml'
SOURCE_NAME = 'AMIS independent checks'
ARTIFACT_NAME = 'kestra-amis-apps'
JAR_NAME = 'kestra-amis-apps.jar'
JAR_ENTRY = JAR_NAME
HOST_ENTRY = 'host-provenance.json'
IS_AMIS = True


def require(condition, message):
    if not condition:
        raise ValueError(message)


def positive(value):
    return type(value) is int and value > 0


def sha256(value):
    return hashlib.sha256(value).hexdigest()


def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode()


def release_notes(commit, source_run, jar_hash, host):
    return f'''本发布由成功的独立 CI 产物生成，未重新编译 jar。

| 文件 | 用途 |
| --- | --- |
| `{JAR_NAME}` | 运行文件：挂载到正式 overlay 容器，不解压运行。 |
| `plugin-bundle.zip` | 同一 jar、完整报告、公开示例、源码快照及宿主 provenance 的长期审计包；不是另一个运行镜像。 |
| `plugin-release.json` | 机器可读来源清单：源码提交、成功源 CI、发布身份、宿主输入及 jar/ZIP 摘要。 |
| `SHA256SUMS` | 上述三个文件的 SHA-256 校验清单。 |

部署方使用 jar，根仓预备器负责完整来源、摘要和报告核验。
下载全部四文件到新目录后，macOS 执行 `shasum -a 256 -c SHA256SUMS`，
Linux 执行 `sha256sum -c SHA256SUMS`；摘要不符不得部署。
替换 jar 后必须重启容器中的 JVM 才能装载；配置变化按根仓 README 更新 Compose。

源码提交：`{commit}`
成功源 CI：https://github.com/{REPOSITORY}/actions/runs/{source_run}
jar SHA-256：`{jar_hash}`
编译宿主：`{host['image']}`

Release 资产没有 Actions artifact 的90天自动到期限制，但仍应保留部署备份。
不可变状态以仓库实际发布设置为准；固定提交 tag 不能单独代替资产摘要校验。
完整部署流程见 https://github.com/ai-specs/kestra-monorepo/blob/main/docs/plugin-artifact-delivery.md 。
'''


class GitHub:
    def head(self):
        result = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT, capture_output=True, text=True)
        require(result.returncode == 0, 'Cannot verify publisher checkout')
        return result.stdout.strip()

    def run_evidence(self, run_id):
        result = subprocess.run(['gh', 'run', 'view', str(run_id), '--repo', REPOSITORY,
                                 '--json', 'headSha,status,conclusion,url,jobs'], capture_output=True)
        require(result.returncode == 0, 'Cannot retain actual source CI job evidence')
        return json.loads(result.stdout)

    def api(self, path, method='GET', data=None, optional=False):
        arguments = ['gh', 'api', '--method', method, path]
        if data is not None:
            arguments += ['--input', '-']
        result = subprocess.run(arguments, input=json_bytes(data) if data is not None else None,
                                capture_output=True)
        if optional and result.returncode and b'(HTTP 404)' in result.stderr:
            return None
        require(result.returncode == 0, 'GitHub metadata request failed')
        return json.loads(result.stdout)

    def download(self, path):
        arguments = ['gh', 'api', '--allow-escape-sequences']
        if '/releases/assets/' in path:
            arguments += ['-H', 'Accept: application/octet-stream']
        result = subprocess.run([*arguments, path], capture_output=True)
        require(result.returncode == 0, 'GitHub asset download failed')
        return result.stdout

    def upload(self, tag, path):
        result = subprocess.run(['gh', 'release', 'upload', tag, str(path), '--repo', REPOSITORY],
                                capture_output=True)
        require(result.returncode == 0, 'Release asset upload failed; existing assets were not overwritten')

    def check(self, arguments):
        result = subprocess.run(arguments, cwd=ROOT, capture_output=True)
        require(result.returncode == 0, 'Downloaded plugin report verification failed')


def source_snapshot(run, commit):
    require(positive(run.get('id')) and run.get('head_sha') == commit
            and run.get('head_repository', {}).get('full_name') == REPOSITORY
            and run.get('path') == SOURCE_WORKFLOW and run.get('name') == SOURCE_NAME
            and run.get('event') == 'push' and run.get('head_branch') == 'main'
            and run.get('status') == 'completed' and run.get('conclusion') == 'success',
            'Source CI identity or completed success differs')
    return {'runId': run['id'], 'headSha': commit, 'repository': REPOSITORY,
            'workflowPath': SOURCE_WORKFLOW, 'event': 'push', 'branch': 'main',
            'status': 'completed', 'conclusion': 'success'}


def validate_snapshot(source, commit):
    require(isinstance(source, dict) and positive(source.get('runId')), 'Invalid source CI snapshot')
    require(source == {'runId': source['runId'], 'headSha': commit, 'repository': REPOSITORY,
                       'workflowPath': SOURCE_WORKFLOW, 'event': 'push', 'branch': 'main',
                       'status': 'completed', 'conclusion': 'success'}, 'Source CI snapshot differs')


def publisher_identity(publisher, commit):
    require(isinstance(publisher, dict) and positive(publisher.get('runId')), 'Invalid publisher identity')
    require(publisher == {'runId': publisher['runId'], 'headSha': commit, 'repository': REPOSITORY,
                          'workflowPath': '.github/workflows/publish.yml', 'event': 'workflow_run'},
            'Publisher identity differs')


def verify_run_evidence(evidence, source):
    require(isinstance(evidence, dict) and evidence.get('headSha') == source['headSha']
            and evidence.get('status') == 'completed' and evidence.get('conclusion') == 'success'
            and evidence.get('url') == f"https://github.com/{REPOSITORY}/actions/runs/{source['runId']}",
            'Retained source CI evidence differs')
    jobs = evidence.get('jobs')
    require(isinstance(jobs, list) and jobs and all(
        positive(job.get('databaseId')) and job.get('status') == 'completed'
        and job.get('conclusion') == 'success' and isinstance(job.get('steps'), list)
        for job in jobs), 'Actual source CI jobs are incomplete')


def safe_bundle(archive):
    files = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        entries = bundle.infolist()
        require(0 < len(entries) <= 100000, 'Invalid ZIP entry count')
        names = {}
        total = 0
        for entry in entries:
            name = entry.filename
            parts = name.rstrip('/').split('/')
            require(name and name == entry.orig_filename and not name.startswith('/') and '\\' not in name and ':' not in name
                    and all(part not in ('', '.', '..') for part in parts), 'Unsafe ZIP path')
            normalized = '/'.join(parts)
            require(normalized not in names, 'Duplicate ZIP path')
            mode = stat.S_IFMT(entry.external_attr >> 16)
            require(mode in (0, stat.S_IFREG, stat.S_IFDIR) and not entry.flag_bits & 1,
                    'Nonregular or encrypted ZIP entry')
            require(mode != stat.S_IFDIR or entry.is_dir(), 'ZIP directory mode differs')
            names[normalized] = entry.is_dir()
            total += entry.file_size
            require(total <= 2 * 1024 ** 3, 'ZIP unpacked size exceeds limit')
        for name in names:
            parts = name.split('/')
            require(all(names.get('/'.join(parts[:index]), True)
                        for index in range(1, len(parts))), 'ZIP file is an ancestor')
        for entry in entries:
            if not entry.is_dir():
                files[entry.filename] = bundle.read(entry)
    require(JAR_ENTRY in files and HOST_ENTRY in files, 'ZIP jar or host provenance missing')
    return files


def validate_payload(files, commit, source, expected_host=None):
    jar_hash = sha256(files[JAR_ENTRY])
    host = json.loads(files[HOST_ENTRY])
    image = host.get('image')
    executable = host.get('sha256')
    require(isinstance(image, str) and re.fullmatch(
        r'ghcr.io/ai-specs/kestra-overlay@sha256:[a-f0-9]{64}', image), 'Invalid host image')
    require(isinstance(executable, str) and re.fullmatch(r'[a-f0-9]{64}', executable), 'Invalid host executable hash')
    host_identity = {'image': image, 'executableSha256': executable}
    if expected_host is not None:
        require(host_identity == expected_host, 'Bundle host differs')
    if IS_AMIS:
        provenance = json.loads(files['release-provenance.json'])
        require(provenance.get('repository') == REPOSITORY and provenance.get('commit') == commit,
                'AMIS provenance repository or commit differs')
        expected_source = {key: source[key] for key in [
            'runId', 'headSha', 'status', 'conclusion', 'event', 'branch']}
        require(provenance.get('sourceCi') == expected_source, 'AMIS provenance source CI differs')
        require(provenance.get('jarSha256') == jar_hash and provenance.get('host') == host,
                'AMIS provenance jar or host differs')
        require(provenance.get('files') == {name: sha256(value) for name, value in files.items()
                                            if name != 'release-provenance.json'},
                'AMIS complete payload hashes differ')
        require('source.tar' in files, 'AMIS source snapshot missing')
    return jar_hash, host_identity


def verify_manifest(manifest, commit):
    require(manifest.get('schemaVersion') == 1 and manifest.get('repository') == REPOSITORY
            and manifest.get('commit') == commit and manifest.get('tagName') == 'commit-' + commit,
            'Release manifest repository, commit or tag differs')
    validate_snapshot(manifest.get('sourceCi'), commit)
    verify_run_evidence(manifest.get('sourceCiEvidence'), manifest['sourceCi'])
    publisher_identity(manifest.get('publisher'), commit)
    artifact = manifest.get('bundle', {}).get('sourceArtifact', {})
    expected_run = manifest['publisher']['runId'] if IS_AMIS else manifest['sourceCi']['runId']
    require(positive(artifact.get('id')) and artifact.get('name') == ARTIFACT_NAME
            and artifact.get('runId') == expected_run
            and artifact.get('digest') == 'sha256:' + manifest.get('bundle', {}).get('sha256', ''),
            'Release source artifact identity differs')
    require(manifest.get('jar', {}).get('name') == JAR_NAME
            and manifest.get('bundle', {}).get('name') == 'plugin-bundle.zip', 'Release payload names differ')


def verify_tag(client, commit, create=False):
    tag = 'commit-' + commit
    prefix = 'repos/' + REPOSITORY
    reference = client.api(prefix + '/git/ref/tags/' + tag, optional=True)
    if reference is None and create:
        client.api(prefix + '/git/refs', 'POST', {'ref': 'refs/tags/' + tag, 'sha': commit})
        reference = client.api(prefix + '/git/ref/tags/' + tag)
    require(reference is not None, 'Release tag is missing')
    target = reference.get('object', {})
    for depth in range(9):
        if target.get('type') != 'tag':
            break
        require(depth < 8 and re.fullmatch(r'[a-f0-9]{40}', target.get('sha', '')),
                'Invalid annotated tag chain')
        target = client.api(prefix + '/git/tags/' + target['sha']).get('object', {})
    require(target.get('type') == 'commit' and target.get('sha') == commit, 'Release tag commit differs')


def find_release(client, tag):
    matches = []
    for page in range(1, 101):
        releases = client.api(f'repos/{REPOSITORY}/releases?per_page=100&page={page}')
        require(isinstance(releases, list) and len(releases) <= 100, 'Invalid Release listing')
        matches.extend(release for release in releases if release.get('tag_name') == tag)
        if len(releases) < 100:
            break
    else:
        raise ValueError('Release listing exceeds verified pagination limit')
    require(len(matches) <= 1, 'Multiple Releases use the same commit tag; owner review required')
    return matches[0] if matches else None


def assets_for(client, release):
    require(positive(release.get('id')), 'Invalid Release ID')
    assets = client.api(f"repos/{REPOSITORY}/releases/{release['id']}/assets?per_page=100")
    require(isinstance(assets, list) and len(assets) <= 4, 'Unexpected Release assets')
    names = [asset.get('name') for asset in assets]
    require(len(set(names)) == len(names), 'Duplicate Release asset')
    require(set(names) <= {JAR_NAME, 'plugin-bundle.zip', 'plugin-release.json', 'SHA256SUMS'},
            'Unexpected Release asset name')
    return {asset['name']: asset for asset in assets}


def download_asset(client, metadata):
    require(positive(metadata.get('id')) and type(metadata.get('size')) is int
            and metadata['size'] > 0 and metadata.get('state') == 'uploaded'
            and isinstance(metadata.get('digest'), str)
            and re.fullmatch(r'sha256:[a-f0-9]{64}', metadata['digest']), 'Invalid Release asset metadata')
    content = client.download(f"repos/{REPOSITORY}/releases/assets/{metadata['id']}")
    require(len(content) == metadata['size'] and 'sha256:' + sha256(content) == metadata['digest'],
            'Release asset digest or size differs')
    return content


def verify_release(client, release, commit, jar_hash, host, report_directory):
    require(release.get('tag_name') == 'commit-' + commit and release.get('prerelease') is False,
            'Release tag or prerelease state differs')
    require(type(release.get('draft')) is bool, 'Invalid Release draft state')
    require(type(release.get('immutable', False)) is bool, 'Invalid Release immutability state')
    assets = assets_for(client, release)
    require(len(assets) == 4, 'Incomplete Release assets')
    contents = {name: download_asset(client, asset) for name, asset in assets.items()}
    manifest = json.loads(contents['plugin-release.json'])
    verify_manifest(manifest, commit)
    require(manifest['host'] == host and manifest['jar'] == {'name': JAR_NAME, 'sha256': jar_hash},
            'Existing Release host or jar conflicts')
    require(sha256(contents[JAR_NAME]) == jar_hash
            and sha256(contents['plugin-bundle.zip']) == manifest['bundle']['sha256'], 'Release payload hash differs')
    files = safe_bundle(contents['plugin-bundle.zip'])
    require(files[JAR_ENTRY] == contents[JAR_NAME], 'Release jar differs from ZIP')
    validate_payload(files, commit, manifest['sourceCi'], host)
    if not IS_AMIS:
        verify_reports(client, files, commit, jar_hash, host, report_directory)
    checksums = ''.join(sha256(contents[name]) + '  ' + name + '\n'
                        for name in [JAR_NAME, 'plugin-bundle.zip', 'plugin-release.json'])
    require(contents['SHA256SUMS'] == checksums.encode(), 'Release SHA256SUMS differs')
    return manifest, assets


def verify_reports(client, files, commit, jar_hash, host, destination):
    require(not destination.exists(), 'Use a new report verification directory')
    destination.mkdir(parents=True)
    for name, content in files.items():
        path = destination / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    for checker, directory in [('check-application-project-tests.py', 'unit'),
                               ('check-policy-tests.py', 'postgres'),
                               ('check-declaration-upgrade-tests.py', 'postgres'),
                               ('check-lifecycle-tests.py', 'lifecycle')]:
        arguments = [sys.executable, str(ROOT / 'scripts' / checker),
                     str(destination / '.evidence' / directory / 'results')]
        if directory == 'lifecycle':
            arguments.append(str(destination / HOST_ENTRY))
        client.check(arguments)
    client.check(['node', str(ROOT / 'ui/browser/check-report.mjs'), str(destination / '.evidence/ui-browser')])
    ui = json.loads(files['.evidence/ui-browser/report.json'])['inputs']
    require(ui.get('sourceCommit') == commit and ui.get('image') == host['image']
            and ui.get('hostExecutableSha256') == host['executableSha256']
            and ui.get('jar', {}).get('jarSha256') == jar_hash, 'RBAC browser input binding differs')


def publish(event, environment, destination, client=None):
    client = client or GitHub()
    require(environment.get('GITHUB_EVENT_NAME') == 'workflow_run'
            and environment.get('GITHUB_REPOSITORY') == REPOSITORY, 'Publisher event repository differs')
    source = event['workflow_run']
    commit = source.get('head_sha', '')
    require(re.fullmatch(r'[a-f0-9]{40}', commit) is not None, 'Invalid source commit')
    require(client.head() == commit, 'Publisher checkout differs from source commit')
    snapshot = source_snapshot(source, commit)
    prefix = 'repos/' + REPOSITORY
    actual_source = client.api(f"{prefix}/actions/runs/{snapshot['runId']}")
    require(source_snapshot(actual_source, commit) == snapshot, 'Live source CI differs')
    source_evidence = client.run_evidence(snapshot['runId'])
    verify_run_evidence(source_evidence, snapshot)
    run_id = int(environment['GITHUB_RUN_ID'])
    require(positive(run_id), 'Invalid publisher run ID')
    actual_publisher = client.api(f'{prefix}/actions/runs/{run_id}')
    require(actual_publisher.get('id') == run_id and actual_publisher.get('head_sha') == commit
            and actual_publisher.get('head_repository', {}).get('full_name') == REPOSITORY
            and actual_publisher.get('event') == 'workflow_run'
            and actual_publisher.get('path') == '.github/workflows/publish.yml', 'Live publisher identity differs')
    publisher = {'runId': run_id, 'headSha': commit, 'repository': REPOSITORY,
                 'workflowPath': '.github/workflows/publish.yml', 'event': 'workflow_run'}
    artifact_run = run_id if IS_AMIS else snapshot['runId']
    listing = client.api(f'{prefix}/actions/runs/{artifact_run}/artifacts?per_page=100')
    require(listing.get('total_count') == len(listing.get('artifacts', [])), 'Artifact listing is incomplete')
    artifacts = [item for item in listing['artifacts'] if item.get('name') == ARTIFACT_NAME]
    require(len(artifacts) == 1, 'Exactly one source artifact required')
    artifact = artifacts[0]
    require(positive(artifact.get('id')) and artifact.get('expired') is False
            and artifact.get('workflow_run', {}).get('id') == artifact_run
            and artifact.get('workflow_run', {}).get('head_sha') == commit, 'Source artifact identity or expiry differs')
    if IS_AMIS:
        require(str(artifact['id']) == environment.get('PUBLISHED_ARTIFACT_ID'), 'Uploaded AMIS artifact ID differs')
    archive = client.download(f"{prefix}/actions/artifacts/{artifact['id']}/zip")
    require(artifact.get('digest') == 'sha256:' + sha256(archive), 'Actions ZIP digest differs')
    files = safe_bundle(archive)
    jar_hash, host = validate_payload(files, commit, snapshot)
    properties = dict(line.split('=', 1) for line in (ROOT / 'host-contract.properties').read_text().splitlines()
                      if line and not line.startswith('#'))
    require(host['image'] == properties['overlay.image'], 'Source artifact formal host differs')
    require(not destination.exists(), 'Use a new publisher staging directory')
    destination.mkdir(parents=True)
    if not IS_AMIS:
        verify_reports(client, files, commit, jar_hash, host, destination / 'source-reports')
    manifest = {'schemaVersion': 1, 'repository': REPOSITORY, 'commit': commit, 'tagName': 'commit-' + commit,
                'sourceCi': snapshot, 'sourceCiEvidence': source_evidence,
                'publisher': publisher, 'host': host,
                'jar': {'name': JAR_NAME, 'sha256': jar_hash},
                'bundle': {'name': 'plugin-bundle.zip', 'sha256': sha256(archive),
                           'sourceArtifact': {'id': artifact['id'], 'name': ARTIFACT_NAME,
                                              'runId': artifact_run, 'digest': artifact['digest']}}}
    verify_manifest(manifest, commit)
    contents = {JAR_NAME: files[JAR_ENTRY], 'plugin-bundle.zip': archive, 'plugin-release.json': json_bytes(manifest)}
    contents['SHA256SUMS'] = ''.join(sha256(contents[name]) + '  ' + name + '\n'
                                    for name in contents).encode()
    for name, content in contents.items():
        (destination / name).write_bytes(content)
    tag = manifest['tagName']
    release = find_release(client, tag)
    verify_tag(client, commit, create=release is None)
    if release is None:
        release = client.api(prefix + '/releases', 'POST',
                             {'tag_name': tag, 'target_commitish': commit, 'name': tag,
                              'body': release_notes(commit, snapshot['runId'], jar_hash, host),
                              'draft': True, 'prerelease': False, 'make_latest': 'false'})
    require(release.get('tag_name') == tag and release.get('prerelease') is False
            and type(release.get('draft')) is bool, 'Conflicting Release state')
    if release['draft']:
        assets = assets_for(client, release)
        for name, asset in assets.items():
            require(download_asset(client, asset) == contents[name], 'Conflicting draft asset; owner review required')
        for name in contents:
            if name not in assets:
                client.upload(tag, destination / name)
        release = client.api(f"{prefix}/releases/{release['id']}")
        verify_release(client, release, commit, jar_hash, host, destination / 'draft-reports')
        release = client.api(f"{prefix}/releases/{release['id']}", 'PATCH',
                             {'draft': False, 'make_latest': 'false'})
    require(release.get('draft') is False, 'Release was not published')
    verify_tag(client, commit)
    original, assets = verify_release(client, release, commit, jar_hash, host, destination / 'published-reports')
    locator = {'id': release['id'], 'tagName': tag, 'sourceRunId': original['sourceCi']['runId'],
               'publisherRunId': run_id, 'assets': {}}
    for key, name in [('jar', JAR_NAME), ('bundle', 'plugin-bundle.zip'),
                      ('manifest', 'plugin-release.json'), ('checksums', 'SHA256SUMS')]:
        locator['assets'][key] = {field: assets[name][field] for field in ['id', 'name', 'digest']}
    receipt = {'schemaVersion': 1, 'repository': REPOSITORY,
               'releaseId': release['id'], 'tagName': tag, 'sourceCommit': commit,
               'sourceRunId': original['sourceCi']['runId'], 'publisherRunId': run_id,
               'jarSha256': jar_hash, 'hostImage': host['image'],
               'hostExecutableSha256': host['executableSha256'],
               'assets': locator['assets'], 'release': locator, 'immutable': release.get('immutable', False)}
    (destination / 'release-receipt.json').write_bytes(json_bytes(receipt))
    return receipt


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'Usage: python3 scripts/publish-release.py NEW_STAGING_DIRECTORY')
        receipt = publish(json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()), os.environ, Path(sys.argv[1]))
        print(json.dumps(receipt))
    except Exception:
        raise SystemExit('Plugin Release publication failed; no verification receipt was issued')
