"""Page through the last recorded observations of retired schedules and workflows."""
import json
from contextlib import closing
from pathlib import Path
import sqlite3

if 'verify_migration_database_fence' not in globals():
    from studio_worker.infrastructure.sqlite_snapshot import observe_database
    from studio_worker.workspace.service_authority import (
        migration_records, owner_identity, read_private_authority, read_workspace_migration, read_workspace_owner, verified_retired_service,
    )
    from studio_worker.workspace.service_migration import _project_id, verify_migration_database_fence


def workspace_migration_history(workspace, identity, offset):
    record = read_workspace_migration(workspace)
    owner = read_workspace_owner(workspace)
    if (not record or record['state'] != 'transferred' or not owner or owner_identity(owner) != record['owner'] or
            owner['identity'] != identity or type(offset) is not int or offset < 0):
        raise PermissionError('Original workspace handoff is unconfirmed')
    total, page = 0, []
    archives = [(generation, source) for generation in migration_records(record) for source in generation['sources']]
    for generation, source in archives:
        root = Path(source['root'])
        if verified_retired_service(root, read_private_authority(root / 'ssh-service.json')) != generation:
            raise PermissionError('Original job service retirement is unconfirmed')
        losses = {(item['kind'], item['id']) for item in source['losses']}

        def collect(path, parameters):
            nonlocal total
            with closing(sqlite3.connect(path.as_uri() + parameters, uri=True, timeout=3)) as db:
                verify_migration_database_fence(db, generation['token'])
                visible = set()
                for identifier, raw in db.execute("SELECT id,data FROM objects WHERE kind='project'"):
                    project = json.loads(raw)
                    if (project.get('id') == identifier and not project.get('conversation_scope') and
                            not identifier.startswith('workflow-scope-')):
                        visible.add(identifier)
                records = db.execute("""SELECT kind,id,data FROM objects
                    WHERE kind IN ('managed-schedule','roadmap-state','workflow-execution') ORDER BY kind,id""")
                for kind, identifier, raw in records:
                    row = json.loads(raw)
                    if _project_id(row) not in visible:
                        continue
                    if offset <= total and len(page) < 16:
                        if row.get('id') != identifier or not isinstance(row.get('status'), str):
                            raise ValueError('Invalid archived task observation')
                        tracking = row.get('tracking') or {}
                        page.append({'sourceRoot':str(root), 'kind':kind, 'id':identifier,
                                     'lastStatus':tracking.get('lastStatus') or row['status'],
                                     'trackingLost':(kind, identifier) in losses or row['status'] == 'tracking_interrupted'})
                    total += 1
        observe_database(root / 'worker.sqlite', collect)
    return {'root':str(workspace), 'total':total, 'offset':offset, 'items':page, 'truncated':offset + len(page) < total}
