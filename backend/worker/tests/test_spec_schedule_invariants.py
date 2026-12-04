"""Check bounded recovery and source ownership through worker schedule routes."""

from itertools import combinations_with_replacement, product
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from studio_worker.compute.managed_schedules import ManagedSchedules
from studio_worker.infrastructure.store import Store
from studio_worker.transport.routes import dispatch


class SpecManagedScheduleInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-spec-schedule-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.clock = 1000
        self.original = self.new_service()
        self.reopened = self.new_service()
        self.original.store.put('project', {'id': 'project', 'policy': {}})

    def new_service(self):
        store = Store(self.root)
        self.addCleanup(store.db.close)
        service = SimpleNamespace(root=self.root, store=store, ssh_service_mode=False)
        service.managed_schedules = ManagedSchedules(service, lambda: self.clock)
        return service

    @staticmethod
    def call(service, name, data):
        return dispatch(service, 'POST', '/api/managed-schedules/' + name, data, True)

    def create(self, number):
        source = 'fixture-source-' + str(number)
        scope = {'provider': 'codex', 'threadId': 'fixture-chat', 'taskId': 'owner',
                 'projectId': 'project', 'runId': None}
        row = self.call(self.original, 'upsert', {'sourceId': source, 'kind': 'wake_agent',
            'scope': scope, 'mutationId': 'new-test', 'wakeText': 'Check this workflow',
            'intervalSeconds': 5, 'maxRuns': 2, 'expiresAt': 1020, 'timeoutSeconds': 3})
        return source, row

    def test_bounded_resume_preserves_round_ids_limits_and_delivery_ownership(self):
        times = (1000, 1004, 1005, 1006, 1010, 1015, 1019, 1020, 1030)
        count = 0
        for time_pair, resume_flags in product(combinations_with_replacement(times, 2), product((False, True), repeat=2)):
            self.clock = 1000
            source, row = self.create(count)
            count += 1
            scope, original_id = row['scope'], row['id']
            expected_rounds = []
            next_due = 1005
            phase = 'scheduled'
            for now, resume in zip(time_pair, resume_flags):
                self.clock = now
                # On a resumed timeline, crossed boundaries are skipped even if
                # they coincide with this check. A normal tick may claim one.
                if phase == 'scheduled':
                    if now >= 1020:
                        phase = 'expired'
                    elif next_due <= now:
                        if not resume:
                            expected_rounds.append(next_due)
                            if len(expected_rounds) == 2:
                                phase = 'exhausted'
                        while next_due <= now:
                            next_due += 5
                service = self.reopened if resume else self.original
                view = self.call(service, 'pump', {'sourceId': source, 'resume': resume})
                self.assertEqual(len(view['schedules']), 1)
                actual = view['schedules'][0]
                message = (time_pair, resume_flags, now)
                self.assertEqual((actual['id'], actual['scope']), (original_id, scope), message)
                self.assertEqual((actual['expiresAt'], actual['maxRuns']), (1020, 2), message)
                self.assertEqual((actual['count'], actual['delegationCount'], actual['status']),
                                 (len(expected_rounds), len(expected_rounds), phase), message)
                self.assertEqual(actual['nextAt'], next_due if phase == 'scheduled' else None, message)
                deliveries = view['deliveries']
                self.assertEqual([event['dueAt'] for event in deliveries], expected_rounds, message)
                self.assertEqual([event['occurrence'] for event in deliveries], list(range(1, len(deliveries) + 1)))
                self.assertEqual(len({event['id'] for event in deliveries}), len(deliveries))
                self.assertTrue(all(event['scope'] == scope and event['sourceId'] == source
                                    and event['scheduleId'] == original_id for event in deliveries))
            for event in deliveries:
                action = {'sourceId': source, 'deliveryId': event['id']}
                with self.assertRaisesRegex(PermissionError, 'original worker source'):
                    self.call(self.reopened, 'ack', {**action, 'sourceId': 'unrelated-worker'})
                self.assertEqual(self.call(self.original, 'ack', action), self.call(self.reopened, 'ack', action))
            snapshot = self.call(self.reopened, 'pump', {'sourceId': source, 'resume': True})
            self.assertEqual(snapshot['deliveries'], [])
            self.assertEqual(snapshot['schedules'][0]['count'], len(expected_rounds))
        self.assertEqual(count, 180)


if __name__ == '__main__':
    unittest.main()
