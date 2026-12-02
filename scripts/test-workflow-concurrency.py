import pathlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

import yaml


class PublicationWorkflowTest(unittest.TestCase):
    def setUp(self):
        root = pathlib.Path(__file__).resolve().parents[1]
        self.workflow = yaml.safe_load((root / '.github/workflows/publish.yml').read_text())
        self.steps = self.workflow['jobs']['publish']['steps']

    def test_successful_source_ci_remains_the_only_publication_trigger(self):
        trigger = self.workflow.get('on', self.workflow.get(True))
        self.assertEqual(trigger, {'workflow_run': {
            'workflows': ['AMIS independent checks'], 'types': ['completed']}})
        self.assertEqual(self.workflow['permissions'], {'contents': 'write', 'actions': 'read'})
        self.assertEqual(self.workflow['jobs']['publish']['if'],
                         "github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository")
        self.assertEqual(self.steps[0]['with']['ref'], '${{ github.event.workflow_run.head_sha }}')
        restore = next(step for step in self.steps if step.get('name') == 'Download the successful source run artifact without rebuilding')
        self.assertIn('gh run download "$SOURCE_RUN_ID"', restore['run'])
        self.assertIn('--name "amis-foundation-$SOURCE_SHA"', restore['run'])
        self.assertIn('python3 scripts/restore-ci-artifact.py . .work/source-ci-artifact', restore['run'])
        staging = next(step for step in self.steps if step.get('name') == 'Stage exact tested bytes and completed source CI proof')
        self.assertEqual(staging['run'], 'python3 scripts/package-release.py .work/release-image')
        self.assertFalse(any(step.get('uses', '').startswith('docker/') for step in self.steps))
        commands = '\n'.join(step.get('run', '') for step in self.steps)
        for forbidden in ['gradle', 'npm ', 'docker ', 'prepare-host.sh']:
            self.assertNotIn(forbidden, commands)

    def test_release_and_receipt_are_separate_complete_artifacts(self):
        uploads = [step for step in self.steps if step.get('uses') == 'actions/upload-artifact@v4']
        self.assertEqual(len(uploads), 3)
        release, receipt, permanent_receipt = uploads
        self.assertEqual(permanent_receipt['with']['name'], 'plugin-release-${{ github.event.workflow_run.head_sha }}')
        self.assertEqual(release['id'], 'publish')
        self.assertNotIn('if', release)
        self.assertEqual(release['with'], {
            'name': 'kestra-amis-apps', 'path': '.work/release-image/release/',
            'include-hidden-files': True, 'if-no-files-found': 'error', 'retention-days': 90})
        self.assertEqual(receipt['if'], 'always()')
        self.assertEqual(receipt['with']['name'], 'amis-publication-${{ github.event.workflow_run.head_sha }}')
        self.assertTrue(receipt['with']['include-hidden-files'])
        self.assertEqual(receipt['with']['if-no-files-found'], 'error')
        self.assertEqual(receipt['with']['retention-days'], 90)
        self.assertEqual(receipt['with']['path'].splitlines(), [
            '.work/publication-receipt.json', '.work/release-image/release/release-provenance.json'])

    def run_receipt(self, digest, artifact_id='123', run_id='456'):
        step = next(step for step in self.steps if 'PUBLISHED_ARTIFACT_ID' in step.get('env', {}))
        self.assertEqual(step['env'], {
            'PUBLISHED_ARTIFACT_ID': '${{ steps.publish.outputs.artifact-id }}',
            'PUBLISHED_DIGEST': '${{ steps.publish.outputs.artifact-digest }}'})
        script = step['run'].split("python3 - <<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            payload = root / '.work/release-image/release'
            payload.mkdir(parents=True)
            provenance = {'commit': 'a' * 40, 'sourceCi': {'runId': 789, 'conclusion': 'success'}, 'jarSha256': 'b' * 64}
            (payload / 'release-provenance.json').write_text(json.dumps(provenance))
            result = subprocess.run([sys.executable, '-c', script], cwd=root, capture_output=True, text=True,
                                    env={**os.environ, 'PUBLISHED_DIGEST': digest,
                                         'PUBLISHED_ARTIFACT_ID': artifact_id, 'GITHUB_RUN_ID': run_id})
            receipt = root / '.work/publication-receipt.json'
            return result, json.loads(receipt.read_text()) if receipt.exists() else None

    def test_receipt_binds_upload_identity_and_preserves_source_proof(self):
        for digest in ['c' * 64, 'sha256:' + 'c' * 64]:
            with self.subTest(digest=digest):
                result, receipt = self.run_receipt(digest)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(receipt, {
                    'artifact': {'id': 123, 'name': 'kestra-amis-apps', 'digest': 'sha256:' + 'c' * 64, 'runId': 456},
                    'sourceCommit': 'a' * 40, 'sourceCi': {'runId': 789, 'conclusion': 'success'},
                    'jarSha256': 'b' * 64, 'publisherRunId': '456'})

    def test_receipt_rejects_invalid_upload_outputs_without_writing_success(self):
        for digest, artifact_id, run_id in [
            ('', '123', '456'), ('sha256:' + 'A' * 64, '123', '456'),
            ('sha256:bad', '123', '456'), ('c' * 64, '', '456'),
            ('c' * 64, '0', '456'), ('c' * 64, '-1', '456'),
            ('c' * 64, '123', 'invalid'), ('c' * 64, '123', '0')]:
            with self.subTest(digest=digest, artifact_id=artifact_id, run_id=run_id):
                result, receipt = self.run_receipt(digest, artifact_id, run_id)
                self.assertNotEqual(result.returncode, 0)
                self.assertIsNone(receipt)


class WorkflowConcurrencyTest(unittest.TestCase):
    def test_documentation_only_changes_do_not_start_checks(self):
        root = pathlib.Path(__file__).resolve().parents[1]
        workflow = yaml.safe_load((root / '.github/workflows/foundation.yml').read_text())
        trigger = workflow.get('on', workflow.get(True))
        for event in ['push', 'pull_request']:
            self.assertEqual(trigger[event]['paths-ignore'], ['docs/**', '*.md', '**/*.md'])
        self.assertIn('workflow_dispatch', trigger)

    def test_latest_run_replaces_same_branch_or_pull_request(self):
        root = pathlib.Path(__file__).resolve().parents[1]
        workflow = yaml.safe_load((root / '.github/workflows/foundation.yml').read_text())
        self.assertEqual(workflow['concurrency'], {
            'group': 'amis-independent-${{ github.head_ref || github.ref }}',
            'cancel-in-progress': True,
        })
        self.assertIn('domain-and-thin-jar', workflow['jobs'])
        self.assertNotIn('concurrency', workflow['jobs']['domain-and-thin-jar'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
