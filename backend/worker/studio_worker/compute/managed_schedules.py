"""Durable, desktop-driven schedules. Reads never dispatch or observe a scheduler."""

import math
import secrets
import threading
import time

from studio_worker.compute.managed_child import checked_target, prepare_child
from studio_worker.infrastructure.upgrade_inventory import INTERRUPTED
from studio_worker.compute.managed_schedule_policy import (
    MAX_BUDGET, SCHEDULE_KINDS, TAKEOVER_KEYS, UPSERT_KEYS, fields, fingerprint, identifier,
    normalize_scope, plan_snapshot, previous_sources, project_parent, project_run, schedule_plan,
)


SCHEDULE = 'managed-schedule'
ROUND = 'managed-schedule-round'
MUTATION = 'managed-schedule-mutation'
DELIVERY = 'managed-schedule-delivery'
DELEGATION = 'managed-schedule-delegation'
PLAN_IDENTITY = 'managed-schedule-identity'
MANUAL_OBSERVATION = 'managed-schedule-manual-observation'
TERMINAL_JOBS = ('succeeded', 'failed', 'cancelled')
ACTIVE_JOBS = ('queued', 'running')
CHILD_OBSERVATION_SECONDS = 15
BUILTIN_MONITOR = 'managed-submit'
UNCONFIRMED_SUBMISSION_REASONS = ('submission_unconfirmed', 'interrupted_child_submission', 'execution_unconfirmed')


class ManagedSchedules:
    def __init__(self, service, clock=time.time):
        self.service, self.store, self.clock = service, service.store, clock
        self._pump_lock = threading.Lock()
        self._dispatch_token = object()
        self._poll_token = object()
        self._manual_poll_token = object()
        self._cancel_token = object()
        self.explicit_run_inspect = object()
        self.explicit_parent_cancel = object()
        self._dispatching = set()
        self._cancelling = set()
        self._manually_observing = {}

    def _read(self, source, schedule_id):
        row = self.store.get(SCHEDULE, identifier(schedule_id))
        if row['sourceId'] != source:
            raise PermissionError('This schedule belongs to a different original worker source')
        return row

    def _rows(self, source):
        return self.store.objects_by_source(SCHEDULE, source)

    def _public(self, row):
        internal = ('script', 'wakeText', 'parent', 'action', 'budgetSourceId')
        summary = {**{key: value for key, value in row.items() if key not in internal}, **plan_snapshot(row)}
        summary['delegationCount'] = self._budget(row)['count']
        if summary['status'] not in ('scheduled', 'running') or summary['count'] >= summary['maxRuns']:
            summary['nextAt'] = None
        return summary

    def _budget(self, row):
        key = fingerprint([row.get('budgetSourceId', row['sourceId']), self._task_scope(row), row['delegationId']])
        return self.store.get(DELEGATION, key) if self.store.db_exists(DELEGATION, key) else {'id': key, 'count': 0}

    def _put(self, row, *records):
        row['stateRevision'] += 1
        row['updatedAt'] = self.clock()
        self.store.put_many([(SCHEDULE, row), *records])
        return row

    @staticmethod
    def _new_schedule(schedule_id, source, scope, kind, key, delegation, reference, plan, now):
        return {'schemaVersion': 1, 'id': schedule_id, 'sourceId': source, 'scope': scope, 'kind': kind,
                'key': key, 'delegationId': delegation, 'parent': reference, 'createdAt': now, 'stateRevision': 0,
                'revision': 0, 'count': 0, 'active': None, 'lastResult': None, 'stopRequestedAt': None,
                'cancellation': None, 'nextAt': now + plan['intervalSeconds']}

    def submit_monitor_owner(self, run, data):
        fields(data, ('schemaVersion', 'sourceId', 'scope'), ('schemaVersion', 'sourceId', 'scope'))
        if type(data['schemaVersion']) is not int or data['schemaVersion'] != 1 or run.get('managed_child'):
            raise ValueError('Use the supported managed parent monitor schema')
        scope = normalize_scope(data['scope'], 'poll')
        if (scope['runId'], scope['projectId']) != (run['id'], run['project_id']):
            raise PermissionError('The job monitor must belong to this original run and project')
        owner = {'sourceId': identifier(data['sourceId']), 'scope': scope}
        existing = run.get('managed_submit_monitor')
        if existing and any(existing[key] != value for key, value in owner.items()):
            raise PermissionError('The job already belongs to another original monitor scope')
        return owner

    def enrollment(self, owner):
        """Build the monitor in the submit reservation's lock. The caller commits both rows together."""
        source, scope = owner['sourceId'], owner['scope']
        _, reference = project_parent(self.service, scope)
        existing = [row for row in self._rows(source) if row['kind'] == 'poll' and
                    row['scope'] == scope and row['parent'] == reference]
        if existing:
            plan = max(existing, key=lambda row: (row['createdAt'], row['id']))
            return {**owner, 'scheduleId': plan['id']}, ()

        key = 'built-in-status'
        delegation = 'managed-submit-' + scope['runId']
        kind = 'poll'
        now = self.clock()
        plan = schedule_plan({'kind': kind, 'key': key}, None, now)
        del plan['name']  # Desktop uses the translated poll label.
        schedule_id = fingerprint([source, scope, kind, key, delegation])
        row = self._new_schedule(schedule_id, source, scope, kind, key, delegation, reference, plan, now)
        row.update(plan, origin=BUILTIN_MONITOR, stateRevision=1, revision=1, updatedAt=now, status='scheduled')
        identity = fingerprint([source, scope, kind, delegation, None, None, None, None])
        records = ((SCHEDULE, row), (PLAN_IDENTITY, {'id': identity, 'owner': schedule_id}))
        return {**owner, 'scheduleId': schedule_id}, records

    def _delegation_source(self, record, previous):
        sources = {row.get('budgetSourceId', row['sourceId'])
                   for source in [record['sourceId'], *previous] for row in self._rows(source)
                   if row['delegationId'] == record['delegationId'] and self._task_scope(row) == self._task_scope(record)}
        if len(sources) > 1:
            raise ValueError('Multiple original delegation budgets exist; select the original schedule')
        return next(iter(sources), record['sourceId'])

    def _original_plan(self, source, schedule_id, identity):
        row = self._read(source, schedule_id)
        if row['id'] != schedule_id or [row['scope'], row['kind'], row['key'], row['delegationId']] != identity:
            raise ValueError('The saved original schedule no longer matches the requested scope and plan')
        return row

    def _upsert_owner(self, data, scope, kind, key, delegation, previous):
        source, mutation = data['sourceId'], identifier(data['mutationId'])
        expected = data.get('expectedRevision')
        existing_only, replay_only = data.get('existingOnly', False), data.get('replayOnly', False)
        if type(existing_only) is not bool or type(replay_only) is not bool or existing_only and replay_only:
            raise ValueError('Invalid managed schedule takeover request')
        identity = [scope, kind, key, delegation]
        schedule_id = fingerprint([source, *identity])
        if existing_only:
            if data.get('scheduleId') != schedule_id or type(expected) is not int or expected < 1:
                raise ValueError('Read the exact original schedule and its revision before editing')
        elif 'scheduleId' in data:
            raise ValueError('A schedule ID requires an existing original schedule')
        payload = {k: v for k, v in data.items() if k not in TAKEOVER_KEYS}
        request_hash = fingerprint(payload)
        mutation_id = fingerprint([schedule_id, mutation])
        old = self._original_plan(source, schedule_id, identity) if self.store.db_exists(SCHEDULE, schedule_id) else None
        if existing_only and old is None:
            raise ValueError('The requested original schedule does not exist')
        matches, historical = [], False
        origins = [source] if existing_only else [source, *previous]
        if replay_only:
            origins = previous
        for origin in origins:
            candidate = schedule_id if origin == source else fingerprint([origin, *identity])
            receipt_id = mutation_id if origin == source else fingerprint([candidate, mutation])
            if self.store.db_exists(MUTATION, receipt_id):
                receipt = self.store.get(MUTATION, receipt_id)
                original_hash = request_hash if origin == source else fingerprint({**payload, 'sourceId': origin})
                if receipt['scheduleId'] != candidate or receipt['requestSha256'] != original_hash:
                    raise ValueError('Managed schedule mutation was already used for another request')
                matches.append(self._original_plan(origin, candidate, identity))
            elif origin != source and self.store.db_exists(SCHEDULE, candidate):
                historical = True
        if len(matches) > 1:
            raise ValueError('Multiple original mutation receipts exist; select the original schedule')
        if not matches and (historical or replay_only):
            raise ValueError('Read the original schedule and use its exact ID and revision before editing')
        return schedule_id, mutation_id, request_hash, old, matches[0] if matches else None

    def upsert(self, data):
        fields(data, UPSERT_KEYS, ('sourceId', 'scope', 'kind', 'mutationId'))
        source, kind = identifier(data['sourceId']), data['kind']
        if kind not in SCHEDULE_KINDS:
            raise ValueError('Unknown managed schedule kind')
        scope = normalize_scope(data['scope'], kind)
        key = identifier(data['key']) if kind == 'script' else identifier(data.get('key', kind))
        delegation = identifier(data.get('delegationId', scope['taskId']))
        previous = previous_sources(data, source)
        with self.store.lock:
            schedule_id, mutation_id, request_hash, old, replay = self._upsert_owner(data, scope, kind, key, delegation, previous)
            if replay is not None:
                return self._public(replay)
            expected = data.get('expectedRevision')
            if (expected is not None and (type(expected) is not int or expected < 0) or
                    (old['revision'] if old else None) != expected):
                raise ValueError('Managed schedule revision changed; read its current record before editing')
            now = self.clock()
            if old:
                self._schedule_state(old, now)
                if old['status'] not in ('scheduled', 'running'):
                    raise ValueError('This schedule preserves its completed or unconfirmed execution budget')
            plan = schedule_plan({**data, 'key': key}, old, now)
            parent, reference = project_parent(self.service, scope, old and old.get('parent'))
            if kind == 'script':
                if reference['kind'] != 'cluster' or not parent.get('submit_attempted'):
                    raise PermissionError('A temporary script requires the original submitted Slurm or LSF run')
                checked_target(self.service, parent, plan['timeoutSeconds'], plan['script']['resources'])
            if kind == 'action' and plan['action']['type'] == 'read_log' and reference['kind'] != 'cluster':
                raise ValueError('The scheduled log action requires an original Slurm or LSF run')
            record = old or self._new_schedule(schedule_id, source, scope, kind, key, delegation, reference, plan, now)
            if not old:
                budget_source = self._delegation_source(record, previous)
                if budget_source != source:
                    record['budgetSourceId'] = budget_source
            if self._budget(record)['count'] >= MAX_BUDGET:
                raise ValueError('The original delegation has used its 336 execution credits')
            identity = fingerprint([record.get('budgetSourceId', source), scope, kind, delegation, plan.get('script', {}).get('sha256'),
                                    plan.get('script', {}).get('language'), plan.get('action'), plan.get('wakeText')])
            if self.store.db_exists(PLAN_IDENTITY, identity) and self.store.get(PLAN_IDENTITY, identity)['owner'] != schedule_id:
                raise ValueError('This control action or script already belongs to a logical schedule in this delegation')
            edited = not old or any(old.get(field) != value for field, value in plan.items())
            if old and old['intervalSeconds'] != plan['intervalSeconds']:
                record['nextAt'] = now + plan['intervalSeconds']
            record.update(plan, revision=record['revision'] + int(edited))
            self._schedule_state(record, now)
            records = [(MUTATION, {'id': mutation_id, 'scheduleId': schedule_id, 'requestSha256': request_hash,
                                   'revision': record['revision']}),
                       (PLAN_IDENTITY, {'id': identity, 'owner': schedule_id})]
            if reference and reference['kind'] == 'cluster' and (kind in ('poll', 'wake_agent') or
                    kind == 'action' and plan['action']['type'] == 'status') and not parent.get('managed_schedule_parent'):
                records.append(('cluster-run', {**parent, 'managed_schedule_parent': True}))
            self._put(record, *records)
            return self._public(record)

    def _schedule_state(self, row, now):
        if row.get('status') == INTERRUPTED:
            return
        if row['stopRequestedAt'] is not None:
            row['status'] = 'stopped'
        elif row.get('status') in ('completed', 'exhausted', 'expired', 'unknown'):
            return
        elif row['active']:
            row['status'] = 'running'
        elif row['count'] >= row['maxRuns'] or self._budget(row)['count'] >= MAX_BUDGET:
            row['status'] = 'exhausted'
        elif now >= row['expiresAt']:
            row['status'] = 'expired'
        else:
            row['status'] = 'scheduled'

    def status(self, data):
        fields(data, ('sourceId', 'scheduleId'), ('sourceId', 'scheduleId'))
        with self.store.lock:
            row = self._read(identifier(data['sourceId']), data['scheduleId'])
            history = self.store.schedule_rounds(row['id'], limit=12)
            detail = {**self._public(row), 'history': history}
            if row['kind'] == 'script':
                detail['script'] = row['script']
            return detail

    def list(self, data):
        fields(data, ('sourceId',), ('sourceId',))
        return [self._public(row) for row in self._rows(identifier(data['sourceId']))]

    def snapshot(self, data):
        fields(data, ('sourceId',), ('sourceId',))
        source = identifier(data['sourceId'])
        with self.store.lock:
            return {'sourceId': source, 'observedAt': self.clock(),
                    'runs': [project_run(row) for row in (*self.store.runs(), *self.store.list('cluster-run'))],
                    'schedules': [self._public(row) for row in self._rows(source)]}

    @staticmethod
    def _observes_status(row):
        return row['kind'] == 'poll' or row['kind'] == 'action' and row['action']['type'] == 'status'

    @staticmethod
    def _terminal(observation):
        return observation['status'] in TERMINAL_JOBS or observation['schedulerTerminal']

    def _observe_cluster_run(self, parent, *, managed, timeout, use_saved_terminal=False):
        current, observation = parent, project_run(parent)
        if parent['status'] == INTERRUPTED:
            return observation, False
        if not use_saved_terminal or not self._terminal(observation):
            token = secrets.token_hex(16) if use_saved_terminal else None
            current = self.service.clusters.poll(parent['id'], managed=managed, timeout=timeout,
                                                 observation_token=token)
            if token is not None and current.get('observation_token') != token:
                # A competing check may have updated the shared job record.
                # Its result belongs in the current snapshot, outside this receipt.
                return observation, False
            # poll returns the run with a public cluster profile. The pinned snapshot supplies
            # the scheduler for this projection without reading a newer run row.
            observation = project_run({**current, 'cluster_snapshot': parent['cluster_snapshot']})

        exit_receipt = current.get('exit')
        if observation['schedulerTerminal'] or (
                observation['status'] in TERMINAL_JOBS and isinstance(exit_receipt, dict) and
                exit_receipt.get('nonce') == parent['nonce'] and type(exit_receipt.get('exit_code')) is int):
            return observation, True
        token = current.get('observation_token')
        verified = (observation['status'] in ACTIVE_JOBS and observation['observedAt'] is not None and
                    bool(observation['jobId']) and current.get('identity_verified') is True and
                    token is not None and token != parent.get('observation_token'))
        return observation, verified

    def observe_once(self, data):
        fields(data, ('sourceId', 'scheduleId', 'requestId'), ('sourceId', 'scheduleId', 'requestId'))
        source, request = identifier(data['sourceId']), identifier(data['requestId'])
        with self.store.lock:
            row = self._read(source, data['scheduleId'])
            if (row['status'] != 'exhausted' or not self._observes_status(row) or
                    (row.get('parent') or {}).get('kind') != 'cluster'):
                raise PermissionError('Manual observation requires an exhausted monitor of an original cluster job')
            parent, _ = project_parent(self.service, row['scope'], row['parent'])
            if parent['status'] in ('draft', 'ready') or not (parent.get('job_id') or parent.get('submit_attempted')):
                raise PermissionError('Manual observation requires an original submission')
            run_id = parent['id']
            observation = project_run(parent)
            key = fingerprint([source, row['id'], request])
            receipt = {'id': key, 'sourceId': source, 'scheduleId': row['id'], 'requestId': request,
                       'runId': run_id, 'startedAt': self.clock(), 'status': 'started'}
            if self.store.db_exists(MANUAL_OBSERVATION, key):
                previous = self.store.get(MANUAL_OBSERVATION, key)
                if previous['status'] == 'started' and self._manually_observing.get(run_id) == key:
                    return self._manual_result(row, request, 'in_progress', observation)
                recorded = previous.get('run')
                if (previous['status'] in ('observed', 'unknown') and isinstance(recorded, dict) and
                        recorded.get('id') == run_id and recorded.get('projectId') == observation['projectId'] and
                        'status' in recorded and 'observedAt' in recorded):
                    return self._manual_result(row, request, previous['status'], recorded)
                # Legacy or interrupted receipts cannot prove which run projection they saw.
                # Keep its identity for the client and send the current evidence in the snapshot.
                unconfirmed = {**observation, 'status': 'unknown', 'observedAt': None,
                               'schedulerState': None, 'schedulerTerminal': False}
                return self._manual_result(row, request, 'unknown', unconfirmed)
            if run_id in self._manually_observing:
                return self._manual_result(row, request, 'in_progress', observation)
            self.store.put(MANUAL_OBSERVATION, receipt)
            self._manually_observing[run_id] = key
        status = 'unknown'
        try:
            observation, verified = self._observe_cluster_run(
                parent, managed=self._manual_poll_token, timeout=30, use_saved_terminal=True)
            if verified:
                status = 'observed'
        finally:
            with self.store.lock:
                self._manually_observing.pop(run_id)
                self.store.put(MANUAL_OBSERVATION, {**receipt, 'status': status, 'finishedAt': self.clock(),
                                                    'run': observation})
        return self._manual_result(row, request, status, observation)

    def _manual_result(self, row, request, status, observation):
        return {'sourceId': row['sourceId'], 'scheduleId': row['id'], 'requestId': request, 'status': status,
                'run': observation, 'snapshot': self.snapshot({'sourceId': row['sourceId']})}

    def _advance(self, row, now):
        interval = row['intervalSeconds']
        row['nextAt'] += (1 + max(0, math.floor((now - row['nextAt']) / interval))) * interval

    def _claim(self, row, now):
        occurrence = row['count'] + 1
        config = plan_snapshot(row)
        active = {'id': fingerprint([row['id'], occurrence]), 'occurrence': occurrence, 'dueAt': row['nextAt'],
                  'startedAt': now, 'deadlineAt': now + row['timeoutSeconds'], 'nextCheckAt': now,
                  'configSha256': fingerprint(config), 'phase': 'dispatching', 'childId': None, 'jobId': None}
        receipt = {**active, 'scheduleId': row['id'], 'sourceId': row['sourceId'], 'scope': row['scope'],
                   'plan': config, 'status': 'started'}
        row.update(count=occurrence, active=active, status='running')
        self._advance(row, now)
        budget = self._budget(row)
        self._put(row, (ROUND, receipt), (DELEGATION, {**budget, 'count': budget['count'] + 1}))
        return row

    def _active(self, owned):
        row = self._read(owned['sourceId'], owned['id'])
        active = row['active']
        if not active or active['id'] != owned['active']['id']:
            return None
        return row

    def _dispatchable(self, owned):
        row = self._active(owned)
        return bool(row and row['stopRequestedAt'] is None and
                    self.clock() < min(row['active']['deadlineAt'], row['expiresAt']))

    def _owned_child(self, run):
        binding = run.get('managed_child', {})
        row = self._read(binding['sourceId'], binding['scheduleId'])
        active = row['active'] or {}
        if (row['scope'] == binding['scope'] and active.get('childId') == run['id'] and
                active.get('occurrence') == binding['occurrence'] and active.get('configSha256') == binding['configSha256']):
            return row
        return None

    def can_submit_child(self, run, token):
        return token is self._dispatch_token and (row := self._owned_child(run)) is not None and self._dispatchable(row)

    def can_cancel_child(self, run, token):
        row = self._owned_child(run) if token is self._cancel_token else None
        return bool(row and row['active'].get('cancelAttemptedAt') is not None)

    @staticmethod
    def _awaiting_child_receipt(row):
        active = row['active']
        return (row['status'] != INTERRUPTED and row['stopRequestedAt'] is None and active['childId'] and
                active.get('cancelAttemptedAt') is None and (active['phase'] == 'submitting' or
                active['phase'] == 'unconfirmed' and
                (row.get('lastResult') or {}).get('reason') in UNCONFIRMED_SUBMISSION_REASONS))

    def _child_receipt_deadline(self, row):
        active = row['active']
        plan = self.store.get(ROUND, active['id'])['plan']
        return min(active['deadlineAt'], row['expiresAt'], plan.get('expiresAt', row['expiresAt']))

    def can_poll(self, run, token):
        if run.get('managed_child'):
            if token not in (self._poll_token, self._cancel_token, self.explicit_run_inspect):
                return False
            row = self._owned_child(run)
            if row is None or row['status'] == INTERRUPTED:
                return False
            active = row['active']
            if token is self._cancel_token:
                return True
            if row['stopRequestedAt'] is not None or active.get('cancelAttemptedAt') is not None:
                return False
            if token is self.explicit_run_inspect:
                return bool(run.get('submit_attempted') and self._awaiting_child_receipt(row)
                            and active['id'] not in self._dispatching)
            if run['status'] == 'unknown':
                return bool(run.get('submit_attempted') and self._awaiting_child_receipt(row)
                            and self.clock() < self._child_receipt_deadline(row))
            return True
        if token is self.explicit_run_inspect or token is self.explicit_parent_cancel:
            return True
        if token is self._manual_poll_token:
            return run['id'] in self._manually_observing
        return (isinstance(token, tuple) and token[0] is self._poll_token and
                token[1]['scope']['runId'] == run['id'] and run['id'] not in self._manually_observing and
                self._dispatchable(token[1]))

    def _remaining(self, row):
        return max(1, math.ceil(row['active']['deadlineAt'] - self.clock()))

    def inspect_run(self, identifier):
        observed = self.service.clusters.poll(identifier, managed=self.explicit_run_inspect)
        if observed.get('managed_child') and observed['status'] in TERMINAL_JOBS:
            with self.store.lock:
                child = self.service.clusters.raw(identifier)
                row = self._owned_child(child)
                if row and self._awaiting_child_receipt(row):
                    self.service.clusters.allowed(child['project_id'], child['cluster_id'])
                    self._finish_child(row, child)
        return observed

    def _finish(self, owned, result, *, retain_child=False, cancellation=None, next_check_at=None):
        with self.store.lock:
            row = self._active(owned)
            if row is None:
                return
            active = row['active']
            recovered = result['status'] in TERMINAL_JOBS and self._awaiting_child_receipt(row)
            if retain_child:
                active.update(phase='unconfirmed', nextCheckAt=next_check_at)
            observed = result.get('run')
            if observed and observed['id'] == active['childId'] and observed['jobId'] is not None:
                active['jobId'] = observed['jobId']
            now = self.clock()
            result = {'occurrence': active['occurrence'], 'dueAt': active['dueAt'], 'finishedAt': now, **result}
            receipt = self.store.get(ROUND, active['id'])
            if recovered:
                receipt.pop('reason', None)
                row['status'] = 'running'
            records = [(ROUND, {**receipt, **active, **result})]
            # Publish each occurrence and its delivery in the same transaction.
            if row['kind'] == 'wake_agent' and receipt['plan'].get('wakeText') and result['status'] == 'succeeded' and row['stopRequestedAt'] is None:
                event = {'id': active['id'], 'scheduleId': row['id'], 'sourceId': row['sourceId'], 'scope': row['scope'],
                         'occurrence': active['occurrence'], 'dueAt': active['dueAt'], 'observedAt': result['observedAt'],
                         'text': receipt['plan']['wakeText']}
                records.append((DELIVERY, {**event, 'state': 'pending'}))
            row['lastResult'] = {key: value for key, value in result.items() if key != 'output'}
            row['active'] = active if retain_child else None
            if cancellation is not None:
                row['cancellation'] = cancellation
            elif row['stopRequestedAt'] is not None and not active['childId']:
                row['cancellation'] = {'status': 'not_needed', 'childId': None, 'signalSent': False}
            if self._observes_status(row) and result['status'] == 'succeeded' and result.get('run') and self._terminal(result['run']):
                row['status'] = 'completed'
            elif result['status'] == 'unknown' and row.get('origin') != BUILTIN_MONITOR:
                row['status'] = 'unknown'
            if row['nextAt'] <= now:
                self._advance(row, now)
            self._schedule_state(row, now)
            self._put(row, *records)

    def _finish_child(self, row, child):
        self._finish(row, {'status': child['status'], 'childId': child['id'], 'run': project_run(child),
                           'exit': child.get('exit')}, retain_child=child['status'] == 'unknown')

    def _remember_unconfirmed_submission(self, owned, child):
        with self.store.lock:
            row = self._active(owned)
            if row is None:
                return
            now = self.clock()
            deadline = self._child_receipt_deadline(row)
            remaining = deadline - now
            interval = CHILD_OBSERVATION_SECONDS
            if row['active']['phase'] == 'submitting':
                # Give a short round one chance to read its original receipt before it expires.
                interval = min(interval, remaining / 2)
            next_check = (min(deadline, now + interval)
                          if remaining > 0 and self._awaiting_child_receipt(row) else None)
            self._finish(row, {'status': 'unknown', 'childId': child['id'], 'reason': 'submission_unconfirmed',
                               'run': project_run(child)},
                         retain_child=True, next_check_at=next_check)

    def _watch_child(self, row, child):
        active = row['active']
        receipt = self.store.get(ROUND, active['id'])
        if self._awaiting_child_receipt(row):
            row['status'] = 'running'
            last = row.get('lastResult') or {}
            if last.get('occurrence') == active['occurrence']:
                row['lastResult'] = None
            for field in ('finishedAt', 'reason'):
                receipt.pop(field, None)
        active.update(phase='watching', jobId=child['job_id'], status=child['status'],
                      nextCheckAt=min(active['deadlineAt'], self.clock() + CHILD_OBSERVATION_SECONDS))
        self._put(row, (ROUND, {**receipt, **active}))

    def _observe_round(self, row, parent):
        now = self.clock()
        if parent is None:
            return {'status': 'succeeded', 'observedAt': now, 'evidence': 'timer_due'}
        if parent['status'] == INTERRUPTED:
            return {'status': 'unknown', 'observedAt': None, 'reason': INTERRUPTED, 'run': project_run(parent)}
        clusters = self.service.clusters
        if row['kind'] == 'action' and row['action']['type'] == 'read_log':
            action = row['action']
            log = clusters.read(parent['id'], action['name'], action['offset'], limit=16384,
                                timeout=min(40, self._remaining(row)))
            if not isinstance(log.get('text'), str) or type(log.get('offset')) is not int:
                raise ValueError('Missing bounded log receipt')
            if log.get('present') is not True:
                return {'status': 'not_run', 'observedAt': self.clock(), 'reason': 'log_not_present'}
            return {'status': 'succeeded', 'observedAt': self.clock(), 'evidence': 'bounded_log',
                    'output': {'name': action['name'], 'offset': log['offset'], 'text': log['text'][:16384]}}
        if row['parent']['kind'] == 'cluster':
            observation, verified = self._observe_cluster_run(
                parent, managed=(self._poll_token, row), timeout=min(40, self._remaining(row)))
            observed_at = observation['observedAt'] if verified else None
        else:
            observation = project_run(parent)
            observed_at = observation['observedAt']
            verified = bool(observed_at and observation['status'] != 'unknown')
        status = 'succeeded' if verified or observation['status'] in ('draft', 'ready') else 'unknown'
        return {'status': status, 'observedAt': observed_at, 'evidence': 'run_state', 'run': observation}

    def _submit_child(self, row, parent):
        child = prepare_child(self.service, row, row['active'], parent)
        with self.store.lock:
            if not self._dispatchable(row):
                return self._finish(row, {'status': 'skipped', 'reason': 'stopped_or_expired_before_dispatch'})
            current = self._active(row)
            active = current['active']
            active.update(childId=child['id'], phase='submitting')
            self._put(current, ('cluster-run', child), (ROUND, {**self.store.get(ROUND, active['id']), **active}))
        try:
            self.service.clusters.submit(child['id'], managed=self._dispatch_token, timeout=min(90, self._remaining(row)))
        except (PermissionError, ValueError, OSError):
            # The existing cluster submission path commits its own durable
            # unknown reservation before invoking the real scheduler.
            stored = self.service.clusters.raw(child['id'])
            if stored.get('submit_attempted'):
                self._remember_unconfirmed_submission(row, stored)
                return
            self.service.clusters.merge(child['id'], status='failed', error='Managed child did not reach submission')
            raise
        with self.store.lock:
            current = self._active(row)
            stored = self.service.clusters.raw(child['id'])
            if stored['status'] == 'unknown':
                self._remember_unconfirmed_submission(row, stored)
                return
            self._watch_child(current, stored)

    def _execute(self, row):
        try:
            if not self._dispatchable(row):
                self._finish(row, {'status': 'skipped', 'reason': 'stopped_or_expired_before_dispatch'})
                return
            parent, _ = project_parent(self.service, row['scope'], row['parent'])
            if row['kind'] == 'script':
                self._submit_child(row, parent)
            else:
                result = self._observe_round(row, parent)
                if self.clock() >= row['active']['deadlineAt']:
                    result = {'status': 'timed_out', 'reason': 'control_action_deadline'}
                self._finish(row, result)
        except (PermissionError, ValueError, KeyError):
            self._finish(row, {'status': 'blocked', 'reason': 'authorized_target_or_action_unavailable'})
        except Exception:
            current = self._active(row)
            linked = current and current['active'].get('childId')
            child = self.service.clusters.raw(linked) if linked else None
            if child and child.get('submit_attempted'):
                self._remember_unconfirmed_submission(row, child)
            else:
                self._finish(row, {'status': 'unknown', 'reason': 'execution_unconfirmed'})
        finally:
            with self.store.lock:
                self._dispatching.discard(row['active']['id'])
                current = self._active(row)
            if current and current['stopRequestedAt'] is not None:
                self._cancel_active(current)

    def _cancel_active(self, owned, *, timed_out=False):
        with self.store.lock:
            row = self._active(owned)
            if not row:
                return
            active = row['active']
            if active['id'] in self._dispatching or active.get('cancelAttemptedAt') is not None:
                return
            cancellation = {'status': 'not_needed', 'childId': active['childId'], 'signalSent': False}
            if not active['childId']:
                return self._finish(row, {'status': 'skipped', 'reason': 'stopped_before_child_submission'}, cancellation=cancellation)
            child = self.service.clusters.raw(active['childId'])
            if child['status'] in TERMINAL_JOBS or not child.get('submit_attempted'):
                return self._finish(row, {'status': child['status'] if child['status'] in TERMINAL_JOBS else 'skipped',
                                          'childId': child['id'], 'run': project_run(child)}, cancellation=cancellation)
            active.update(phase='cancel_claimed', cancelAttemptedAt=self.clock(), nextCheckAt=None, timedOut=timed_out)
            cancellation.update(status='unconfirmed', signalSent=None)
            row['cancellation'] = cancellation
            self._put(row, (ROUND, {**self.store.get(ROUND, active['id']), **active}))
            self._cancelling.add(active['id'])
        try:
            self._send_cancellation(row, child, cancellation, timed_out)
        finally:
            with self.store.lock:
                self._cancelling.discard(active['id'])

    def _send_cancellation(self, row, child, cancellation, timed_out):
        try:
            self.service.clusters.cancel(child['id'], managed=self._cancel_token, timeout=12)
        except Exception:
            pass
        child = self.service.clusters.raw(child['id'])
        if child['status'] in TERMINAL_JOBS:
            cancellation.update(status='confirmed' if child['status'] == 'cancelled' else 'not_needed',
                                signalSent=(child.get('cancellation') or {}).get('signal_sent'))
            return self._finish(row, {'status': 'timed_out' if timed_out else child['status'], 'childId': child['id'],
                                      'run': project_run(child)}, cancellation=cancellation)
        signal = (child.get('cancellation') or {}).get('signal_sent')
        cancellation.update(status='unconfirmed', signalSent=signal)
        if signal is True:
            with self.store.lock:
                current = self._active(row)
                active = current['active']
                active.update(phase='verify_cancel', nextCheckAt=self.clock() + 5)
                current['cancellation'] = {**cancellation, 'status': 'requested'}
                self._put(current, (ROUND, {**self.store.get(ROUND, active['id']), **active}))
                return
        self._finish(row, {'status': 'unknown', 'reason': 'timeout_unconfirmed' if timed_out else 'cancellation_unconfirmed',
                           'childId': child['id'], 'run': project_run(child)}, retain_child=True, cancellation=cancellation)

    def _verify_cancellation(self, row):
        clusters = self.service.clusters
        # No second signal. A lost confirmation leaves the exact child record
        # and reports uncertainty, including across a worker restart.
        with self.store.lock:
            current = self._active(row)
            active = current['active']
            cancellation = {**current['cancellation'], 'status': 'unconfirmed'}
            if active['phase'] == 'cancel_claimed':
                # Only the child receipt can say whether the original signal reached the scheduler.
                child = clusters.raw(active['childId'])
                cancellation['signalSent'] = (child.get('cancellation') or {}).get('signal_sent')
                active.setdefault('timedOut', current['stopRequestedAt'] is None)
            active.update(phase='verify_cancel_claimed', nextCheckAt=None)
            current['cancellation'] = cancellation
            self._put(current)
        try:
            clusters.poll(active['childId'], managed=self._cancel_token, timeout=12)
        except Exception:
            pass
        child = clusters.raw(active['childId'])
        status = child['status']
        if status in TERMINAL_JOBS:
            cancellation['status'] = 'confirmed' if status == 'cancelled' else 'finished'
            return self._finish(row, {'status': 'timed_out' if active['timedOut'] else status,
                                      'run': project_run(child), 'childId': child['id']}, cancellation=cancellation)
        self._finish(row, {'status': 'unknown', 'reason': 'cancellation_unconfirmed',
                           'run': project_run(child), 'childId': child['id']}, retain_child=True, cancellation=cancellation)

    def stop(self, data):
        fields(data, ('sourceId', 'scheduleId'), ('sourceId', 'scheduleId'))
        source = identifier(data['sourceId'])
        with self.store.lock:
            row = self._read(source, data['scheduleId'])
            if row['status'] == INTERRUPTED:
                return self._public(row)
            active = row['active']
            if row['stopRequestedAt'] is None:
                state = 'requested' if active else 'not_needed'
                row.update(status='stopped', stopRequestedAt=self.clock(),
                           cancellation=row['cancellation'] or {'status': state, 'signalSent': False, 'childId': active and active['childId']})
                pending = [(DELIVERY, {**event, 'state': 'suppressed'}) for event in self._pending(source)
                           if event['scheduleId'] == row['id']]
                self._put(row, *pending)
        if active:
            self._cancel_active(row)
        return self._public(self._read(source, row['id']))

    def _maintain(self, row):
        active, now = row['active'], self.clock()
        if active['phase'] in ('cancel_claimed', 'verify_cancel', 'verify_cancel_claimed'):
            return self._verify_cancellation(row)
        if row['stopRequestedAt'] is not None:
            return self._cancel_active(row)
        if active['phase'] == 'dispatching' or not active['childId']:
            self._finish(row, {'status': 'unknown', 'reason': 'interrupted_round'})
            return
        child = self.service.clusters.raw(active['childId'])
        recovering = (child['status'] == 'unknown' and child.get('submit_attempted')
                      and self._awaiting_child_receipt(row))
        if not recovering and child['status'] not in ACTIVE_JOBS and child['status'] not in TERMINAL_JOBS:
            self._finish(row, {'status': 'unknown', 'reason': 'interrupted_child_submission', 'childId': child['id']},
                         retain_child=bool(child.get('submit_attempted')))
            return
        if child['status'] in ACTIVE_JOBS and now >= active['deadlineAt']:
            return self._cancel_active(row, timed_out=True)
        remaining = self._child_receipt_deadline(row) - now if recovering else self._remaining(row)
        if recovering and remaining <= 0:
            return self._remember_unconfirmed_submission(row, child)
        observation_failed = False
        if recovering or child['status'] in ACTIVE_JOBS:
            try:
                self.service.clusters.poll(child['id'], managed=self._poll_token, timeout=min(40, remaining))
                child = self.service.clusters.raw(active['childId'])
            except Exception:
                observation_failed = True
        with self.store.lock:
            current = self._active(row)
            if current is None or current['stopRequestedAt'] is not None:
                return
            if recovering and (observation_failed or child['status'] == 'unknown'):
                self._remember_unconfirmed_submission(current, child)
            elif observation_failed:
                self._finish(current, {'status': 'unknown', 'reason': 'child_observation_unavailable', 'childId': child['id']},
                             retain_child=True)
            elif child['status'] not in ACTIVE_JOBS:
                self._finish_child(current, child)
            else:
                self._watch_child(current, child)

    def _pending(self, source):
        interrupted = {row['id'] for row in self._rows(source) if row['status'] == INTERRUPTED}
        return sorted((event for event in self.store.list(DELIVERY) if event['sourceId'] == source and event['state'] == 'pending'
                       and event['scheduleId'] not in interrupted),
                      key=lambda item: (item['dueAt'], item['id']))

    def ack(self, data):
        fields(data, ('sourceId', 'deliveryId'), ('sourceId', 'deliveryId'))
        source = identifier(data['sourceId'])
        with self.store.lock:
            event = self.store.get(DELIVERY, identifier(data['deliveryId']))
            if event['sourceId'] != source:
                raise PermissionError('Notification belongs to the original worker source')
            if event['state'] == 'pending':
                self.store.put(DELIVERY, {**event, 'state': 'accepted', 'acceptedAt': self.clock()})
            return {'id': event['id']}

    @staticmethod
    def _task_scope(row):
        return tuple(row['scope'][key] for key in ('provider', 'threadId', 'taskId', 'projectId'))

    def _skip_missed(self, source, skip):
        now = self.clock()
        with self.store.lock:
            for row in self._rows(source):
                if row['id'] not in skip and row['status'] == 'scheduled' and row['nextAt'] <= now:
                    self._advance(row, now)
                    self._schedule_state(row, now)
                    self._put(row)

    def _step(self, source, skip, previous):
        now = self.clock()
        with self.store.lock:
            schedules = self._rows(source)
            candidates = []
            busy = {self._task_scope(row) for row in schedules if row['active']}
            for origin in previous:
                busy.update(self._task_scope(row) for row in self._rows(origin) if row['active'])
            for row in schedules:
                active = row['active']
                if row['id'] in skip or row['status'] == INTERRUPTED:
                    continue
                if active:
                    # Recover interrupted sends by observing only after the live sender is gone.
                    # The pump lock already excludes an in-process verification read.
                    interrupted = (active['phase'] in ('cancel_claimed', 'verify_cancel_claimed') and
                                   active['id'] not in self._cancelling)
                    check_at = now if interrupted else active['nextCheckAt']
                    if check_at is None and self._awaiting_child_receipt(row):
                        child = self.store.get('cluster-run', active['childId'], default=None)
                        if child and (child['status'] in TERMINAL_JOBS or
                                      child.get('submit_attempted') and now < self._child_receipt_deadline(row)):
                            check_at = now
                    if check_at is not None and check_at <= now:
                        candidates.append((check_at, row['id'], row))
                    continue
                status = row['status']
                self._schedule_state(row, now)
                if status != row['status']:
                    self._put(row)
                if row['status'] == 'scheduled' and row['nextAt'] <= now and self._task_scope(row) not in busy:
                    candidates.append((row['nextAt'], row['id'], row))
            if not candidates:
                return
            _, _, row = min(candidates)
            maintain = row['active'] is not None
            if not maintain:
                self._claim(row, now)
                self._dispatching.add(row['active']['id'])
        if maintain:
            self._maintain(row)
        else:
            self._execute(row)

    def pump(self, data):
        fields(data, ('sourceId', 'resume', 'skipScheduleIds', 'previousSourceIds'), ('sourceId',))
        source = identifier(data['sourceId'])
        previous = previous_sources(data, source)
        resume, skip = data.get('resume', False), data.get('skipScheduleIds', [])
        if type(resume) is not bool or not isinstance(skip, list) or len(skip) > 1024:
            raise ValueError('Invalid desktop dispatch control')
        skip = {identifier(value) for value in skip}
        if resume:
            self._skip_missed(source, skip)
        if self._pump_lock.acquire(blocking=False):
            try:
                self._step(source, skip, previous)
                with self.store.lock:
                    # A sibling may have spent the last shared credit during this dispatch.
                    for row in self._rows(source):
                        if row['id'] not in skip and row['status'] == 'scheduled' and self._budget(row)['count'] >= MAX_BUDGET:
                            self._schedule_state(row, self.clock())
                            self._put(row)
            finally:
                self._pump_lock.release()
        with self.store.lock:
            view = self.snapshot({'sourceId': source})
            pending = [event for event in self._pending(source) if event['scheduleId'] not in skip]
            view['deliveries'] = [{key: value for key, value in event.items() if key != 'state'} for event in pending[:64]]
            return view
