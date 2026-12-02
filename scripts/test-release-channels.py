import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('channels', Path(__file__).with_name('update-release-channels.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ChannelTests(unittest.TestCase):
    def scenario(self, old=None, relation='ahead', latest=1):
        commit = 'a' * 40
        receipt = {'repository': 'ai-specs/kestra-plugin-rbac', 'sourceCommit': commit, 'releaseId': 1, 'tagName': 'commit-' + commit}
        state = {'dev': old, 'latest': latest}
        calls = []

        def api(path, method='GET', data=None, optional=False):
            calls.append((path, method, data))
            if method == 'PATCH' and path.endswith('/releases/1'):
                state['latest'] = 1
                return {}
            if method in ('PATCH', 'POST'):
                state['dev'] = data['sha']
                return {}
            if path.endswith('/releases/1'):
                return {'id': 1, 'draft': False, 'prerelease': False, 'tag_name': receipt['tagName']}
            if path.endswith('/releases/latest'):
                return {'id': state['latest']}
            if '/compare/' in path:
                return {'status': relation}
            if path.endswith('/tags/dev'):
                return {'object': {'type': 'commit', 'sha': state['dev']}} if state['dev'] else None
            return {'object': {'type': 'commit', 'sha': commit}}

        return receipt, state, calls, api

    def test_first_publication_sets_latest_and_dev(self):
        receipt, state, calls, api = self.scenario()
        self.assertTrue(module.update(receipt, api)['updated'])
        self.assertEqual(state['dev'], receipt['sourceCommit'])
        self.assertTrue(any(data == {'make_latest': 'true'} for _, _, data in calls))

    def test_newer_publication_fast_forwards_dev(self):
        receipt, state, calls, api = self.scenario('b' * 40)
        module.update(receipt, api)
        self.assertTrue(any(data == {'sha': receipt['sourceCommit'], 'force': False} for _, _, data in calls))

    def test_late_older_publication_does_not_move_channels_back(self):
        receipt, state, calls, api = self.scenario('b' * 40, 'behind')
        self.assertFalse(module.update(receipt, api)['updated'])
        self.assertTrue(all(method == 'GET' for _, method, _ in calls))

    def test_identical_current_publication_is_readonly(self):
        receipt, state, calls, api = self.scenario('a' * 40)
        self.assertFalse(module.update(receipt, api)['updated'])
        self.assertTrue(all(method == 'GET' for _, method, _ in calls))

    def test_divergence_fails_without_mutation(self):
        receipt, state, calls, api = self.scenario('b' * 40, 'diverged')
        with self.assertRaises(AssertionError):
            module.update(receipt, api)
        self.assertTrue(all(method == 'GET' for _, method, _ in calls))


if __name__ == '__main__':
    unittest.main()
