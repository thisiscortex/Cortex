"""Offline regression for the message-snapshot shape observed in live sidechat."""
import contextlib
import importlib.util
import io
import json
import pathlib
import unittest
from unittest.mock import mock_open, patch


class ChatGptStreamTest(unittest.TestCase):
    def run_reply(self, events, stream=False):
        spec = importlib.util.spec_from_file_location('codex_send', pathlib.Path(__file__).with_name('codex_send.py'))
        module = importlib.util.module_from_spec(spec)
        # Import eagerly reads auth/device files; fixtures never read user stores.
        with patch('builtins.open', mock_open(read_data='{"tokens":{"access_token":"fixture","account_id":"fixture"}}')):
            spec.loader.exec_module(module)
        wire = iter(('data: ' + json.dumps(event) + '\n').encode() for event in events)
        output = io.StringIO()
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(module.sys, 'stdin', io.StringIO(json.dumps({'message': 'synthetic QA', 'stream': stream}))))
            stack.enter_context(patch.object(module.sys, 'stdout', output))
            stack.enter_context(patch.object(module, 'headers', return_value={}))
            stack.enter_context(patch.object(module, 'http_json', return_value={}))
            stack.enter_context(patch.object(module.urllib.request, 'urlopen', return_value=wire))
            module.main()
        return [json.loads(line) for line in output.getvalue().splitlines()]

    def snapshot(self, text, role='assistant', content_type='text'):
        return {'v': {'message': {'author': {'role': role}, 'content': {'content_type': content_type, 'parts': [text]}}}}

    def test_initial_snapshot_token_is_kept_in_new_and_streamed_replies(self):
        # Captured protocol: root add, abbreviated full snapshot containing '<',
        # then append and a patch list. No account data is used in this fixture.
        events = [
            'v1', {'type': 'input_message', 'conversation_id': 'qa'},
            {'p': '', 'o': 'add', 'v': {'message': {'author': {'role': 'assistant'}}}},
            self.snapshot('', 'system'), self.snapshot('<'),
            {'p': '/message/content/parts/0', 'o': 'append', 'v': 'box>WIRE'},
            {'p': '', 'o': 'patch', 'v': [
                {'p': '/message/content/parts/0', 'o': 'append', 'v': ' QA</box>'},
                {'p': '/message/status', 'o': 'replace', 'v': 'finished_successfully'},
            ]},
            {'type': 'message_stream_complete'},
        ]
        expected = '<box>WIRE QA</box>'
        self.assertEqual(self.run_reply(events)[0], {'reply': expected, 'conversation_id': 'qa'})
        streamed = self.run_reply(events, True)
        self.assertEqual(''.join(event['text'] for event in streamed if event['type'] == 'delta'), expected)
        self.assertEqual(streamed[-1]['reply'], expected)

    def test_snapshot_only_and_legacy_append_only(self):
        self.assertEqual(self.run_reply([{'p': '', 'o': 'add', **self.snapshot('Full reply')}])[0]['reply'], 'Full reply')
        events = [{'p': '/message/content/parts/0', 'o': 'append', 'v': 'Hello'}, ' world']
        self.assertEqual(self.run_reply(events)[0]['reply'], 'Hello world')

    def test_citations_and_non_text_snapshots(self):
        events = [{'p': '', 'o': 'add', **self.snapshot('ignore', 'user')},
                  self.snapshot('ignore', content_type='thoughts'), self.snapshot(None),
                  self.snapshot('<box>\ue200filecite'),
                  {'p': '/message/content/parts/0', 'o': 'append', 'v': 'hidden\ue201Safe</box>'}]
        streamed = self.run_reply(events, True)
        self.assertEqual(''.join(event['text'] for event in streamed if event['type'] == 'delta'), '<box>Safe</box>')
        self.assertEqual(streamed[-1]['reply'], '<box>Safe</box>')


if __name__ == '__main__':
    unittest.main()
