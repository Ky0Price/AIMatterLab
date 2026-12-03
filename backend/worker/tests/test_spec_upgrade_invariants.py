"""Check maintenance classification and the database writer fence against real worker code."""

from pathlib import Path
import sqlite3
import tempfile
from threading import RLock
from types import SimpleNamespace
import unittest

from studio_worker.infrastructure.job_compatibility import JOB_RECORD_SCHEMA, WAIT_FOR_JOBS, reserve_update
from studio_worker.infrastructure.store import Store
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.transport.routes import dispatch
from studio_worker.workspace.roadmap_execution import RoadmapExecutions


class SpecUpgradeInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-spec-upgrade-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.store = Store(self.root)
        self.addCleanup(self.store.db.close)
        self.service = SimpleNamespace(root=self.root, store=self.store, tool_workflow_lock=RLock())

    def activity(self):
        return dispatch(self.service, 'GET', '/api/maintenance/job-activity', {}, True)

    def test_finished_workflow_awaiting_scientific_review_can_survive_incompatible_upgrade(self):
        execution = 'review-fixture'
        snapshot = {
            'steps': [{'id': 'finished-step'}],
            'goals': [{'id': 'deliverable', 'label': 'Result', 'requirements': ['Inspect manually']}],
        }
        self.store.put('roadmap-snapshot', {'id': execution, 'snapshot': snapshot})
        self.store.put('roadmap-state', {
            'id': execution, 'task_id': 'task', 'status': 'running',
            'snapshot_sha256': sha(encoded(snapshot)),
            'nodes': {'finished-step': {'status': 'passed', 'run_id': 'finished-run'}},
            'artifacts': {'deliverable': {'facts': {'frames': 1}}},
        })
        self.store.add_run(dict(id='finished-run', project_id='project', idempotency_key='finished',
                                request_hash='finished', status='succeeded'))
        self.assertTrue(self.activity()['unfinished'])
        controller = RoadmapExecutions(self.service)
        controller.advance(execution)
        observed = dispatch(self.service, 'POST', '/api/workflow/roadmap/status',
                            {'execution_id': execution, 'task_id': 'task'}, True)
        self.assertEqual(observed['status'], 'needs_review')
        self.assertEqual(observed['goals'][0]['status'], 'needs_review')
        self.assertIn('finished_at', observed)
        self.assertEqual(self.store.roadmap_ids(active=True), [])
        self.assertEqual(self.activity(), {'job_record_schema': JOB_RECORD_SCHEMA, 'unfinished': False})
        with reserve_update(self.root, JOB_RECORD_SCHEMA + 1, live_controller=True):
            self.assertEqual(self.store.get('roadmap-state', execution), observed)
        self.assertEqual(self.store.get('roadmap-state', execution), observed)
        self.assertEqual(self.store.run('finished-run')['status'], 'succeeded')

    def test_maintenance_classifies_known_and_unrecognized_states_for_each_work_kind(self):
        cases = {
            'run': (('draft', 'ready', 'succeeded', 'cancelled'), ('queued', 'running', 'unknown', 'new_state')),
            'cluster-run': (('draft', 'ready', 'failed', 'cancelled'), ('queued', 'running', 'unknown', 'new_state')),
            'roadmap-state': (('passed', 'failed', 'cancelled', 'blocked', 'needs_review'),
                              ('running', 'unknown', 'new_state')),
            'workflow-execution': (('planned', 'passed', 'completed', 'stale'),
                                    ('prepared', 'running', 'unknown', 'needs_review', 'new_state')),
            'managed-schedule': (('stopped', 'completed', 'expired', 'exhausted'),
                                 ('scheduled', 'running', 'unknown', 'new_state')),
        }
        checked = 0
        for kind, (finished, unfinished) in cases.items():
            for state in finished + unfinished:
                with self.subTest(kind=kind, state=state):
                    fixture = {'id': 'one', 'status': state}
                    if kind == 'run':
                        self.store.add_run({**fixture, 'project_id': 'project',
                                            'idempotency_key': 'once', 'request_hash': 'hash'})
                    else:
                        self.store.put(kind, fixture)
                    actual = self.activity()['unfinished']
                    with self.store.database_access(), self.store.db:
                        if kind == 'run':
                            self.store.db.execute('DELETE FROM runs WHERE id=?', (fixture['id'],))
                        else:
                            self.store.db.execute('DELETE FROM objects WHERE kind=? AND id=?', (kind, fixture['id']))
                    checked += 1
                    self.assertEqual(actual, state in unfinished)
        self.assertEqual(checked, 41)

    def test_incompatible_update_fences_a_new_writer_and_refuses_already_queued_work(self):
        writer = sqlite3.connect(self.root / 'worker.sqlite', timeout=0.05)
        self.addCleanup(writer.close)
        command = 'INSERT INTO runs VALUES(?,?,?,?,?)'
        row = ('new', 'project', 'once', 'hash', '{"status":"queued"}')
        with reserve_update(self.root, JOB_RECORD_SCHEMA + 1, live_controller=True):
            with self.assertRaisesRegex(sqlite3.OperationalError, 'locked'):
                writer.execute(command, row)
        self.assertFalse(self.activity()['unfinished'])
        with writer:
            writer.execute(command, row)
        self.assertTrue(self.activity()['unfinished'])
        with self.assertRaisesRegex(RuntimeError, WAIT_FOR_JOBS):
            with reserve_update(self.root, JOB_RECORD_SCHEMA + 1, live_controller=True):
                self.fail('safety gate was released with a queued job')
        with reserve_update(self.root, JOB_RECORD_SCHEMA, live_controller=True):
            self.assertEqual(self.store.run('new')['status'], 'queued')


if __name__ == '__main__':
    unittest.main()
