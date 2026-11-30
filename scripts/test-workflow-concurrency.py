import pathlib
import unittest

import yaml


class WorkflowConcurrencyTest(unittest.TestCase):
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
