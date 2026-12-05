"""Fixed workspace probe entry point appended to the worker discovery library."""
import sys


if __name__ == '__main__':
    try:
        expected = json.loads(sys.argv[8]) if len(sys.argv) > 8 else None
        home, workspace, account, host, machine, namespace, layout = sys.argv[1:8]
        selected = workspace
        workspace = str(canonical_owner_workspace(selected))
        arguments = (Path(home), workspace, account, host, machine, namespace, layout == 'ok', expected)
        result = discover(*arguments)
        claim = sys.argv[9] if len(sys.argv) > 9 else ''
        action = sys.argv[10] if len(sys.argv) > 10 else ('confirm' if claim else 'preview')
        if layout == 'ok' and action == 'migration-history' and result.get('retiredSourceRoots'):
            identity = {'account': account, 'hostname': host, 'uid': os.getuid(), 'machineId': machine}
            result['migrationHistory'] = workspace_migration_history(workspace, identity, int(sys.argv[13]))
        if layout == 'ok' and action == 'migration-review':
            identity = {'account': account, 'hostname': host, 'uid': os.getuid(), 'machineId': machine}
            try:
                plan = migration_plan(workspace, identity, result)
                if plan:
                    result = {**result, 'migrationReview': plan[1]}
            except (MigrationConfigurationBlocked, MigrationScopeBlocked) as error:
                result = {**result, 'migrationBlockedReason': error.reason}
        if layout == 'ok' and action == 'migrate':
            identity = {'account': account, 'hostname': host, 'uid': os.getuid(), 'machineId': machine}
            fingerprint = sys.argv[11] if len(sys.argv) > 11 else ''
            runtime = sys.argv[12] if len(sys.argv) > 12 else ''
            try:
                transferred = transfer_workspace_migration(Path(home), workspace, identity, namespace, fingerprint, runtime)
            except (MigrationConfigurationBlocked, MigrationScopeBlocked):
                transferred = None
            result = discover(*arguments)
            if transferred and result.get('namespace') == transferred['owner']['namespace']:
                result = {**result, 'migrationTransferred': True}
            else:
                result = {**result, 'claimChanged': True}
        if claim and action == 'confirm' and layout == 'ok' and result.get('status') in ('new', 'existing', 'offline'):
            if result['namespace'] != claim:
                result = {**result, 'claimChanged': True}
            else:
                root = Path(result['root'])
                identity = {'account': account, 'hostname': host, 'uid': os.getuid(), 'machineId': machine}
                try:
                    claim_workspace_owner(workspace, workspace_owner(claim, str(root), identity))
                    result = {**result, 'authorityReserved': True}
                except PermissionError:
                    # A different login node won since discovery. Return the
                    # original endpoint's identity; never save this as our claim.
                    result = discover(*arguments)
                    if result.get('status') in ('new', 'existing', 'offline'):
                        result = {**result, 'claimChanged': True}
        canonical = str(canonical_owner_workspace(selected))
        if canonical != selected:
            result['canonicalWorkspace'] = canonical
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        result = unknown('probe_unavailable')
    print(json.dumps(result, separators=(',', ':')))
