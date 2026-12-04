"""Exercise the shared-schema text grammar through the worker's task entry."""

import unittest

from studio_worker.transport.roadmap import RoadmapError
from studio_worker.transport.task_schema import validate_task


def task(identifier='artifact', label='result', compact='result'):
    return {
        'task_id': 'task', 'name': 'Task', 'steps': [], 'parameters': {}, 'missing_fields': [],
        'roadmap': {
            'schema_version': 1, 'inputs': [], 'outputs': [identifier],
            'resources': [{'id': identifier, 'label': label, 'short_label': compact}],
            'steps': [{'id': 'step', 'label': 'Step', 'tool': 'test.tool', 'inputs': [],
                       'outputs': [{'port': 'result', 'resource': identifier}]}],
        },
    }


class SpecRoadmapTextInvariants(unittest.TestCase):
    def test_identifier_and_compact_label_reject_trailing_line_terminators(self):
        validate_task(task())
        for suffix in ('\n', '\r', '\r\n', '\u2028', '\u2029'):
            with self.subTest(suffix=repr(suffix)):
                with self.assertRaisesRegex(RoadmapError, r'resources\[0\].id: invalid text'):
                    validate_task(task(identifier='artifact' + suffix))
                with self.assertRaisesRegex(RoadmapError, r'resources\[0\].short_label: invalid text'):
                    validate_task(task(compact='result' + suffix))

    def test_display_labels_follow_the_shared_ecmascript_whitespace_set(self):
        whitespace = ('\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006'
                      '\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')
        for character in whitespace:
            with self.subTest(codepoint=hex(ord(character))):
                with self.assertRaisesRegex(RoadmapError, r'resources\[0\].label: invalid text'):
                    validate_task(task(label=character))
                with self.assertRaisesRegex(RoadmapError, r'resources\[0\].short_label: invalid text'):
                    validate_task(task(compact=character + 'result'))
                validate_task(task(label=character + '自由能 🧪' + character))
        for character in '\u001c\u001d\u001e\u001f\u0085\u180e\u200b':
            with self.subTest(codepoint=hex(ord(character))):
                validate_task(task(label=character, compact=character))


if __name__ == '__main__':
    unittest.main()
