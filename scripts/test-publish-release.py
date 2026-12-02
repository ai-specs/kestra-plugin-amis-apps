"""Publication protocol tests use real ZIP bytes and an in-memory GitHub API."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('publisher', Path(__file__).with_name('publish-release.py'))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)
COMMIT = 'a' * 40
IMAGE = 'ghcr.io/ai-specs/kestra-overlay@sha256:' + 'b' * 64


class GitHubTransport:
    def head(self):
        return COMMIT

    def run_evidence(self, run_id):
        assert run_id == self.source['id']
        return copy.deepcopy(self.source_evidence)

    def __init__(self):
        self.source = {'id': 123, 'head_sha': COMMIT, 'head_repository': {'full_name': publisher.REPOSITORY},
                       'path': publisher.SOURCE_WORKFLOW, 'name': publisher.SOURCE_NAME,
                       'event': 'push', 'head_branch': 'main', 'status': 'completed', 'conclusion': 'success'}
        self.publisher = {'id': 456, 'head_sha': COMMIT, 'head_repository': {'full_name': publisher.REPOSITORY},
                          'event': 'workflow_run', 'path': '.github/workflows/publish.yml'}
        self.source_evidence = {
            'headSha': COMMIT, 'status': 'completed', 'conclusion': 'success',
            'url': f'https://github.com/{publisher.REPOSITORY}/actions/runs/123',
            'jobs': [{'databaseId': 555, 'name': 'synthetic protocol job', 'status': 'completed',
                      'conclusion': 'success', 'steps': [{'name': 'synthetic protocol step',
                                                       'status': 'completed', 'conclusion': 'success'}]}],
        }
        self.host = {'image': IMAGE, 'sha256': 'c' * 64}
        self.jar = b'synthetic tested thin jar'
        self.files = {publisher.JAR_ENTRY: self.jar, publisher.HOST_ENTRY: publisher.json_bytes(self.host)}
        if publisher.IS_AMIS:
            self.files.update({'source.tar': b'synthetic source archive', '.hidden/report.json': b'complete report'})
            snapshot = {key: publisher.source_snapshot(self.source, COMMIT)[key] for key in [
                'runId', 'headSha', 'status', 'conclusion', 'event', 'branch']}
            self.provenance = {'repository': publisher.REPOSITORY, 'commit': COMMIT, 'sourceCi': snapshot,
                               'host': self.host, 'jarSha256': publisher.sha256(self.jar),
                               'files': {name: publisher.sha256(value) for name, value in self.files.items()}}
            self.files['release-provenance.json'] = publisher.json_bytes(self.provenance)
        else:
            self.files['.evidence/ui-browser/report.json'] = publisher.json_bytes({'inputs': {
                'sourceCommit': COMMIT, 'image': IMAGE, 'hostExecutableSha256': self.host['sha256'],
                'jar': {'jarSha256': publisher.sha256(self.jar)}}})
        self.artifact = {'id': 789, 'name': publisher.ARTIFACT_NAME, 'expired': False,
                         'workflow_run': {'id': 456 if publisher.IS_AMIS else 123, 'head_sha': COMMIT}}
        self.set_zip(list(self.files.items()))
        self.release = None
        self.tag = None
        self.annotated = None
        self.assets = {}
        self.asset_bytes = {}
        self.calls = []
        self.uploads = []
        self.checks = []

    def set_zip(self, entries):
        buffer = io.BytesIO()
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
                for name, content in entries:
                    archive.writestr(name, content)
        self.archive = buffer.getvalue()
        self.artifact['digest'] = 'sha256:' + publisher.sha256(self.archive)

    def api(self, path, method='GET', data=None, optional=False):
        self.calls.append((method, path, copy.deepcopy(data)))
        prefix = 'repos/' + publisher.REPOSITORY
        if path == f"{prefix}/actions/runs/{self.source['id']}":
            return copy.deepcopy(self.source)
        if path == f"{prefix}/actions/runs/{self.publisher['id']}":
            return copy.deepcopy(self.publisher)
        if path == f"{prefix}/actions/runs/{self.artifact['workflow_run']['id']}/artifacts?per_page=100":
            return {'total_count': 1, 'artifacts': [copy.deepcopy(self.artifact)]}
        if path == prefix + '/releases?per_page=100&page=1':
            return [copy.deepcopy(self.release)] if self.release else []
        if path == prefix + '/git/ref/tags/commit-' + COMMIT:
            return copy.deepcopy(self.tag)
        if path == prefix + '/git/refs' and method == 'POST':
            assert self.tag is None and data == {'ref': 'refs/tags/commit-' + COMMIT, 'sha': COMMIT}
            self.tag = {'object': {'type': 'commit', 'sha': COMMIT}}
            return copy.deepcopy(self.tag)
        if path == prefix + '/git/tags/' + 'd' * 40:
            return copy.deepcopy(self.annotated)
        if path == prefix + '/releases' and method == 'POST':
            assert self.release is None and data['draft'] is True and data['make_latest'] == 'false'
            for text in [publisher.JAR_NAME, 'plugin-bundle.zip', 'plugin-release.json', 'SHA256SUMS', 'sha256sum -c', 'shasum -a 256 -c', COMMIT, '重启', 'JVM']:
                assert text in data['body']
            self.release = {'id': 900, 'tag_name': data['tag_name'], 'draft': True,
                            'prerelease': False, 'immutable': False}
            return copy.deepcopy(self.release)
        if path == prefix + '/releases/900/assets?per_page=100':
            return copy.deepcopy(list(self.assets.values()))
        if path == prefix + '/releases/900':
            if method == 'PATCH':
                assert data == {'draft': False, 'make_latest': 'false'}
                assert len(self.assets) == 4
                self.release['draft'] = False
            return copy.deepcopy(self.release)
        raise AssertionError('Unexpected API call: ' + method + ' ' + path)

    def download(self, path):
        self.calls.append(('DOWNLOAD', path, None))
        if path.endswith('/actions/artifacts/789/zip'):
            return self.archive
        asset_id = int(path.rsplit('/', 1)[1])
        return self.asset_bytes[asset_id]

    def upload(self, tag, path):
        assert self.release['draft'] is True and tag == 'commit-' + COMMIT
        assert path.name not in self.assets
        self.uploads.append(path.name)
        asset_id = 1000 + len(self.assets)
        content = path.read_bytes()
        self.assets[path.name] = {'id': asset_id, 'name': path.name, 'state': 'uploaded',
                                  'size': len(content), 'digest': 'sha256:' + publisher.sha256(content)}
        self.asset_bytes[asset_id] = content

    def check(self, arguments):
        self.checks.append(arguments)


class ReleasePublicationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        (self.root / 'host-contract.properties').write_text('overlay.image=' + IMAGE + '\n')
        root_patch = patch.object(publisher, 'ROOT', self.root)
        root_patch.start()
        self.addCleanup(root_patch.stop)
        self.client = GitHubTransport()
        self.env = {'GITHUB_EVENT_NAME': 'workflow_run', 'GITHUB_REPOSITORY': publisher.REPOSITORY,
                    'GITHUB_RUN_ID': '456', 'PUBLISHED_ARTIFACT_ID': '789'}
        self.sequence = 0

    def publish(self):
        self.sequence += 1
        return publisher.publish({'workflow_run': copy.deepcopy(self.client.source)}, self.env,
                                 self.root / ('publication-' + str(self.sequence)), self.client)

    def assert_no_publication(self):
        self.assertIsNone(self.client.release)
        self.assertEqual(self.client.uploads, [])
        self.assertFalse(list(self.root.glob('publication-*/release-receipt.json')))

    def test_new_draft_is_verified_before_publish_and_receipt_binds_four_assets(self):
        receipt = self.publish()
        self.assertFalse(self.client.release['draft'])
        self.assertFalse(receipt['immutable'])
        self.assertEqual(receipt['schemaVersion'], 1)
        self.assertEqual(receipt['repository'], publisher.REPOSITORY)
        self.assertEqual(receipt['jarSha256'], publisher.sha256(self.client.jar))
        self.assertEqual(receipt['hostImage'], IMAGE)
        self.assertEqual(receipt['hostExecutableSha256'], 'c' * 64)
        self.assertEqual(receipt['tagName'], 'commit-' + COMMIT)
        self.assertEqual(receipt['sourceCommit'], COMMIT)
        self.assertEqual(receipt['sourceRunId'], 123)
        self.assertEqual(receipt['publisherRunId'], 456)
        self.assertEqual(set(receipt['assets']), {'jar', 'bundle', 'manifest', 'checksums'})
        self.assertEqual(set(self.client.assets), {
            publisher.JAR_NAME, 'plugin-bundle.zip', 'plugin-release.json', 'SHA256SUMS'})
        bundle = self.client.assets['plugin-bundle.zip']
        self.assertEqual(self.client.asset_bytes[bundle['id']], self.client.archive)
        manifest = json.loads(self.client.asset_bytes[self.client.assets['plugin-release.json']['id']])
        self.assertEqual(manifest['host'], {'image': IMAGE, 'executableSha256': 'c' * 64})
        self.assertEqual(manifest['sourceCi']['repository'], publisher.REPOSITORY)
        self.assertEqual(manifest['sourceCiEvidence'], self.client.source_evidence)
        self.assertEqual(manifest['publisher']['workflowPath'], '.github/workflows/publish.yml')
        self.assertNotIn('conclusion', manifest['publisher'])
        publish_index = next(index for index, call in enumerate(self.client.calls) if call[0] == 'PATCH')
        downloaded_before = [call for call in self.client.calls[:publish_index]
                             if call[0] == 'DOWNLOAD' and '/releases/assets/' in call[1]]
        self.assertEqual(len(downloaded_before), 4)
        self.assertEqual(len(self.client.checks), 0 if publisher.IS_AMIS else 15)
        self.assertEqual(json.loads((self.root / 'publication-1/release-receipt.json').read_text()), receipt)

    def test_published_release_is_idempotent_and_preserves_original_manifest_and_zip(self):
        original = self.publish()
        original_bytes = copy.deepcopy(self.client.asset_bytes)
        self.client.uploads.clear()
        self.client.calls.clear()
        self.client.publisher['id'] = 457
        self.env['GITHUB_RUN_ID'] = '457'
        self.client.source['id'] = 124
        self.client.source_evidence['url'] = f'https://github.com/{publisher.REPOSITORY}/actions/runs/124'
        if publisher.IS_AMIS:
            self.client.artifact['workflow_run']['id'] = 457
            self.client.provenance['sourceCi']['runId'] = 124
            self.client.files['release-provenance.json'] = publisher.json_bytes(self.client.provenance)
        else:
            self.client.artifact['workflow_run']['id'] = 124
        self.client.set_zip(list(self.client.files.items()))
        self.client.release['immutable'] = True
        receipt = self.publish()
        self.assertEqual(self.client.asset_bytes, original_bytes)
        self.assertEqual(self.client.uploads, [])
        self.assertFalse(any(call[0] in ('POST', 'PATCH') for call in self.client.calls))
        self.assertEqual(receipt['releaseId'], original['releaseId'])
        self.assertEqual(receipt['publisherRunId'], 457)
        self.assertEqual(receipt['sourceRunId'], 123)
        self.assertTrue(receipt['immutable'])
        manifest = json.loads(self.client.asset_bytes[self.client.assets['plugin-release.json']['id']])
        self.assertEqual(manifest['publisher']['runId'], 456)
        self.assertEqual(manifest['sourceCi']['runId'], 123)
        self.assertTrue(manifest['sourceCiEvidence']['url'].endswith('/123'))

    def test_source_job_evidence_is_required_and_must_match_actual_successful_source(self):
        original = copy.deepcopy(self.client.source_evidence)
        for change in [
            {'headSha': 'f' * 40}, {'status': 'in_progress'}, {'conclusion': 'failure'},
            {'url': 'https://github.com/foreign/repository/actions/runs/123'}, {'jobs': []},
            {'jobs': [{'databaseId': False, 'status': 'completed', 'conclusion': 'success', 'steps': []}]},
            {'jobs': [{'databaseId': 555, 'status': 'in_progress', 'conclusion': 'success', 'steps': []}]},
        ]:
            with self.subTest(change=change):
                self.client.source_evidence = {**copy.deepcopy(original), **change}
                with self.assertRaisesRegex(ValueError, 'source CI'):
                    self.publish()
                self.assert_no_publication()

    def test_checkout_commit_must_match_triggering_source(self):
        with patch.object(self.client, 'head', return_value='f' * 40):
            with self.assertRaisesRegex(ValueError, 'checkout differs'):
                self.publish()
        self.assertEqual(self.client.calls, [])

    def test_conflicting_release_state_or_asset_set_is_never_mutated(self):
        self.publish()
        original = copy.deepcopy(self.client.release)
        original_assets = copy.deepcopy(self.client.assets)
        with self.assertRaisesRegex(ValueError, 'tag'):
            publisher.verify_release(self.client, {**original, 'tag_name': 'commit-' + 'f' * 40},
                                     COMMIT, publisher.sha256(self.client.jar),
                                     {'image': IMAGE, 'executableSha256': 'c' * 64}, self.root / 'wrong-tag')
        for change in [
            {'prerelease': True}, {'draft': 'false'},
            {'immutable': 'unknown'},
        ]:
            with self.subTest(change=change):
                self.client.release = {**original, **change}
                self.client.calls.clear()
                with self.assertRaises(ValueError):
                    self.publish()
                self.assertFalse(any(call[0] in ('POST', 'PATCH') for call in self.client.calls))
                self.assertFalse((self.root / ('publication-' + str(self.sequence)) / 'release-receipt.json').exists())
        self.client.release = original
        for name in ['SHA256SUMS', 'plugin-release.json']:
            self.client.assets = copy.deepcopy(original_assets)
            self.client.assets.pop(name)
            with self.subTest(missing=name):
                with self.assertRaisesRegex(ValueError, 'Incomplete'):
                    self.publish()
                self.assertFalse((self.root / ('publication-' + str(self.sequence)) / 'release-receipt.json').exists())

    def test_release_discovery_includes_drafts_and_paginates(self):
        release = {'id': 900, 'tag_name': 'commit-' + COMMIT, 'draft': True}
        with patch.object(self.client, 'api', side_effect=[
            [{'id': index, 'tag_name': 'other-' + str(index)} for index in range(100)], [release],
        ]) as api:
            self.assertEqual(publisher.find_release(self.client, 'commit-' + COMMIT), release)
            self.assertEqual(api.call_args_list[1].args[0],
                             f'repos/{publisher.REPOSITORY}/releases?per_page=100&page=2')
        with patch.object(self.client, 'api', return_value=[release, release]):
            with self.assertRaisesRegex(ValueError, 'Multiple Releases'):
                publisher.find_release(self.client, 'commit-' + COMMIT)

    def test_downloaded_reports_must_pass_before_any_release_is_created(self):
        if publisher.IS_AMIS:
            files = copy.deepcopy(self.client.files)
            files.pop('.hidden/report.json')
            self.client.set_zip(list(files.items()))
            with self.assertRaisesRegex(ValueError, 'complete payload hashes'):
                self.publish()
        else:
            with patch.object(self.client, 'check', side_effect=ValueError('report gate failed')):
                with self.assertRaisesRegex(ValueError, 'report gate'):
                    self.publish()
        self.assert_no_publication()

    def test_gh_run_view_job_snapshot_is_retained_without_synthesis(self):
        result = type('Result', (), {'returncode': 0, 'stderr': b'',
                                    'stdout': publisher.json_bytes(self.client.source_evidence)})()
        with patch.object(publisher.subprocess, 'run', return_value=result) as run:
            evidence = publisher.GitHub().run_evidence(123)
        self.assertEqual(evidence, self.client.source_evidence)
        self.assertEqual(run.call_args.args[0], [
            'gh', 'run', 'view', '123', '--repo', publisher.REPOSITORY,
            '--json', 'headSha,status,conclusion,url,jobs'])

    def test_github_errors_are_sanitized_and_upload_never_clobbers(self):
        result = type('Result', (), {'returncode': 1, 'stdout': b'',
                                    'stderr': b'Authorization: Bearer synthetic-secret signed-url'})()
        with patch.object(publisher.subprocess, 'run', return_value=result):
            with self.assertRaisesRegex(ValueError, '^GitHub metadata request failed$'):
                publisher.GitHub().api('repos/example/releases')
        success = type('Result', (), {'returncode': 0, 'stdout': b'', 'stderr': b''})()
        with patch.object(publisher.subprocess, 'run', return_value=success) as run:
            publisher.GitHub().upload('commit-' + COMMIT, self.root / 'plugin-bundle.zip')
            self.assertNotIn('--clobber', run.call_args.args[0])

    def test_matching_partial_draft_can_resume_without_clobber(self):
        self.publish()
        self.client.release['draft'] = True
        removed = self.client.assets.pop('SHA256SUMS')
        self.client.asset_bytes.pop(removed['id'])
        self.client.uploads.clear()
        self.publish()
        self.assertEqual(self.client.uploads, ['SHA256SUMS'])

    def test_conflicting_draft_fails_without_upload_or_overwrite(self):
        self.publish()
        self.client.release['draft'] = True
        self.client.uploads.clear()
        asset = self.client.assets[publisher.JAR_NAME]
        self.client.asset_bytes[asset['id']] = b'conflicting'
        asset.update(size=11, digest='sha256:' + publisher.sha256(b'conflicting'))
        with self.assertRaisesRegex(ValueError, 'Conflicting draft'):
            self.publish()
        self.assertEqual(self.client.uploads, [])
        self.assertTrue(self.client.release['draft'])

    def test_existing_asset_digest_size_and_manifest_conflicts_fail_without_changes(self):
        self.publish()
        original_assets = copy.deepcopy(self.client.assets)
        original_bytes = copy.deepcopy(self.client.asset_bytes)
        for kind in ['digest', 'size', 'manifest']:
            with self.subTest(kind=kind):
                self.client.assets = copy.deepcopy(original_assets)
                self.client.asset_bytes = copy.deepcopy(original_bytes)
                self.client.uploads.clear()
                if kind == 'manifest':
                    asset = self.client.assets['plugin-release.json']
                    value = json.loads(self.client.asset_bytes[asset['id']])
                    value['commit'] = 'f' * 40
                    content = publisher.json_bytes(value)
                    self.client.asset_bytes[asset['id']] = content
                    asset.update(size=len(content), digest='sha256:' + publisher.sha256(content))
                else:
                    self.client.assets[publisher.JAR_NAME][kind] = 'sha256:' + '0' * 64 if kind == 'digest' else 1
                with self.assertRaises(ValueError):
                    self.publish()
                self.assertEqual(self.client.uploads, [])

    def test_wrong_or_missing_existing_tag_fails_without_tag_mutation(self):
        self.publish()
        for target in [None, {'object': {'type': 'commit', 'sha': 'f' * 40}}]:
            with self.subTest(target=target):
                self.client.tag = target
                self.client.calls.clear()
                with self.assertRaisesRegex(ValueError, 'tag'):
                    self.publish()
                self.assertFalse(any(call[0] in ('POST', 'PATCH') for call in self.client.calls))

    def test_annotated_tag_resolves_to_source_commit(self):
        self.client.tag = {'object': {'type': 'tag', 'sha': 'd' * 40}}
        self.client.annotated = {'object': {'type': 'commit', 'sha': COMMIT}}
        self.publish()
        self.assertTrue(any('/git/tags/' in call[1] for call in self.client.calls))

    def test_source_ci_and_publisher_identity_fail_closed(self):
        original_source = copy.deepcopy(self.client.source)
        original_publisher = copy.deepcopy(self.client.publisher)
        for target, change in [
            ('source', {'status': 'in_progress'}), ('source', {'conclusion': 'failure'}),
            ('source', {'event': 'pull_request'}), ('source', {'head_branch': 'other'}),
            ('source', {'path': '.github/workflows/other.yml'}),
            ('source', {'head_repository': {'full_name': 'foreign/repository'}}),
            ('publisher', {'head_repository': {'full_name': 'foreign/repository'}}),
            ('publisher', {'head_sha': 'f' * 40}), ('publisher', {'event': 'push'}),
            ('publisher', {'path': '.github/workflows/other.yml'}),
        ]:
            with self.subTest(target=target, change=change):
                self.client.source = copy.deepcopy(original_source)
                self.client.publisher = copy.deepcopy(original_publisher)
                getattr(self.client, target).update(change)
                with self.assertRaises(ValueError):
                    self.publish()
                self.assert_no_publication()

    def test_wrong_event_repository_fails_before_network(self):
        self.env['GITHUB_REPOSITORY'] = 'foreign/repository'
        with self.assertRaisesRegex(ValueError, 'event repository'):
            self.publish()
        self.assertEqual(self.client.calls, [])

    def test_artifact_metadata_expiry_and_zip_digest_fail_before_mutation(self):
        original = copy.deepcopy(self.client.artifact)
        for change in [
            {'expired': True}, {'workflow_run': {'id': 999, 'head_sha': COMMIT}},
            {'workflow_run': {'id': original['workflow_run']['id'], 'head_sha': 'f' * 40}},
            {'digest': 'sha256:' + '0' * 64}, {'id': False},
        ]:
            with self.subTest(change=change):
                self.client.artifact = {**copy.deepcopy(original), **change}
                if 'workflow_run' in change:
                    original_api = self.client.api
                    def metadata(path, method='GET', data=None, optional=False):
                        if '/artifacts?' in path:
                            return {'total_count': 1, 'artifacts': [copy.deepcopy(self.client.artifact)]}
                        return original_api(path, method, data, optional)
                    with patch.object(self.client, 'api', side_effect=metadata):
                        with self.assertRaises(ValueError):
                            self.publish()
                else:
                    with self.assertRaises(ValueError):
                        self.publish()
                self.assert_no_publication()

    def test_unsafe_zip_paths_symlinks_duplicates_and_file_ancestors_fail_before_extraction(self):
        link = zipfile.ZipInfo('link')
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for entries in [
            [('../escape', b'bad')], [('nested/../../escape', b'bad')], [('/absolute', b'bad')],
            [('nested\\escape', b'bad')], [('C:/escape', b'bad')], [(link, b'../escape')],
            [('duplicate', b'one'), ('duplicate', b'two')],
            [('duplicate/', b''), ('duplicate', b'bad')], [('parent', b'bad'), ('parent/child', b'bad')],
        ]:
            with self.subTest(entries=repr(entries)):
                self.client.set_zip([*self.client.files.items(), *entries])
                with self.assertRaisesRegex(ValueError, 'ZIP'):
                    self.publish()
                self.assert_no_publication()
                self.assertFalse(list(self.root.glob('publication-*')))

    def test_host_jar_and_source_provenance_binding(self):
        if publisher.IS_AMIS:
            changes = [
                lambda files: files.update({publisher.JAR_ENTRY: b'changed jar'}),
                lambda files: files.update({'source.tar': b'changed snapshot'}),
                lambda files: files.update({'release-provenance.json': publisher.json_bytes({
                    **self.client.provenance, 'sourceCi': {**self.client.provenance['sourceCi'], 'runId': 999}})}),
                lambda files: files.update({'release-provenance.json': publisher.json_bytes({
                    **self.client.provenance, 'repository': 'foreign/repository'})}),
            ]
        else:
            changes = [
                lambda files: files.update({publisher.JAR_ENTRY: b'changed jar'}),
                lambda files: files.update({'.evidence/ui-browser/report.json': publisher.json_bytes({
                    'inputs': {'sourceCommit': 'f' * 40}})}),
            ]
        changes += [lambda files: files.update({publisher.HOST_ENTRY: publisher.json_bytes({
            'image': 'ghcr.io/ai-specs/kestra-overlay@sha256:' + 'f' * 64, 'sha256': 'c' * 64})})]
        for mutate in changes:
            with self.subTest(mutate=mutate):
                files = copy.deepcopy(self.client.files)
                mutate(files)
                self.client.set_zip(list(files.items()))
                with self.assertRaises(ValueError):
                    self.publish()
                self.assert_no_publication()

    def test_workflow_requires_completed_successful_same_repository_source(self):
        root = Path(__file__).resolve().parents[1]
        workflow = (root / '.github/workflows/publish.yml').read_text()
        self.assertIn('workflow_run:', workflow)
        self.assertIn('types: [completed]', workflow)
        self.assertIn('workflows: [' + publisher.SOURCE_NAME + ']', workflow)
        for condition in [
            "github.event.workflow_run.conclusion == 'success'",
            "github.event.workflow_run.event == 'push'",
            "github.event.workflow_run.head_branch == 'main'",
            'github.event.workflow_run.head_repository.full_name == github.repository',
        ]:
            self.assertIn(condition, workflow)
        self.assertIn('contents: write', workflow)
        self.assertIn('actions: read', workflow)
        self.assertNotIn('packages:', workflow)
        self.assertIn('cancel-in-progress: false', workflow)
        self.assertIn('plugin-release-${{ github.event.workflow_run.head_sha }}', workflow)
        self.assertIn('scripts/test-publish-release.py', workflow)
        for forbidden in ['docker/', 'docker ', './gradlew', 'gradle.sh', 'npm run build']:
            self.assertNotIn(forbidden, workflow)


class GitHubTransportTests(unittest.TestCase):
    def test_actions_zip_and_release_asset_use_distinct_accept_headers(self):
        result = publisher.subprocess.CompletedProcess([], 0, stdout=b'ZIP', stderr=b'')
        with patch.object(publisher.subprocess, 'run', return_value=result) as run:
            client = publisher.GitHub()
            self.assertEqual(client.download('repos/example/actions/artifacts/1/zip'), b'ZIP')
            self.assertNotIn('-H', run.call_args.args[0])
            self.assertEqual(client.download('repos/example/releases/assets/2'), b'ZIP')
            self.assertIn('Accept: application/octet-stream', run.call_args.args[0])


if __name__ == '__main__':
    unittest.main(verbosity=2)
