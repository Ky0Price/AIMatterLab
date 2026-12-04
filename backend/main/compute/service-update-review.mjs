import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export const upgradeInventoryPath = '/api/maintenance/upgrade-inventory';
const runtimeId = /^[a-f0-9]{20}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function unavailable() {
  throw Error('service_update_inventory_unavailable');
}

async function readInventory(read, probe) {
  if (read) {
    const response = await read(upgradeInventoryPath).catch(() => null);
    if (response?.status === 200) return response.data;
    const legacyRoute = response?.status === 404 ||
      response?.status === 400 && response.data?.error === 'Unknown route';
    if (!legacyRoute) unavailable();
  }
  if (!probe) unavailable();
  try {
    return await probe();
  } catch {
    // A failed SSH probe provides no evidence about the number of unfinished jobs.
    unavailable();
  }
}

/** Preserve service-wide counts while hiding task details outside visible projects. */
async function visibleTasks(read, rows, alreadyScoped) {
  let visible;
  if (!alreadyScoped) {
    if (!read) return [];
    const reply = await read('/api/projects').catch(() => null);
    if (reply?.status !== 200 || !Array.isArray(reply.data)) return [];
    visible = new Set(reply.data.map(project => project?.id).filter(id => typeof id === 'string' && id));
  }
  return rows.slice(0, 100)
    .filter(row => typeof row?.projectId === 'string' && row.projectId && (!visible || visible.has(row.projectId)) &&
      typeof row.id === 'string' && row.id.length <= 200 &&
      (row.unfinished === true || row.trackingLost === true))
    .map(row => ({
      id: row.id,
      ...(typeof row.name === 'string' && {name: row.name.slice(0, 200)}),
      trackingLost: row.trackingLost === true,
    }));
}

export async function observeServiceUpdate({source, targetRuntimeId, context, read, probe}) {
  if (!source?.root?.startsWith('/') || !Number.isInteger(source.port) ||
      source.port < 1024 || source.port > 65535 || !runtimeId.test(source.runtimeId) ||
      !runtimeId.test(targetRuntimeId)) unavailable();

  const inventory = await readInventory(read, probe);
  if (inventory?.schema !== 1 || !Number.isInteger(inventory.job_record_schema) || inventory.job_record_schema < 1 ||
      !fingerprint.test(inventory.fingerprint) ||
      ![inventory.unfinishedCount, inventory.trackedCount, inventory.lostCount].every(isCount) ||
      inventory.unfinishedCount > inventory.trackedCount || inventory.lostCount > inventory.trackedCount) unavailable();

  const {unfinishedCount, trackedCount, lostCount} = inventory;
  const summary = {
    level: lostCount ? 'danger' : unfinishedCount ? 'warning' : 'ready',
    unfinishedCount,
    totalCount: trackedCount,
    lossCount: lostCount,
  };
  // A source-aware service filters each transferred project's details in its original store.
  const scoped = inventory.taskDetailScope === 'desktop-projects';
  if ((read || scoped) && Array.isArray(inventory.taskRows) && inventory.taskRows.length) {
    summary.tasks = await visibleTasks(read, inventory.taskRows, scoped);
  }
  if (inventory.taskRowsTruncated === true) summary.tasksTruncated = true;
  const proof = {
    source_runtime_id: source.runtimeId,
    source_root: source.root,
    source_port: source.port,
    target_runtime_id: targetRuntimeId,
    fingerprint: inventory.fingerprint,
  };
  return {context, summary, proof};
}

/** Bind each approval to the reviewed connection, target build and actual affected tasks. */
export function createServiceUpdateReviews() {
  const pending = new Map();
  return {
    present(key, snapshot) {
      const approvalId = randomUUID();
      pending.set(key, {snapshot, approvalId});
      return {...snapshot.summary, approvalId};
    },
    authorize(key, snapshot, approvalId) {
      if (approvalId === undefined) {
        if (snapshot.summary.level !== 'ready') throw Error('service_update_review_required');
      } else {
        const previous = pending.get(key);
        if (previous?.approvalId !== approvalId ||
            !isDeepStrictEqual(previous.snapshot.context, snapshot.context) ||
            !isDeepStrictEqual(previous.snapshot.proof, snapshot.proof) ||
            previous.snapshot.summary.level !== snapshot.summary.level) {
          throw Error('service_update_review_changed');
        }
      }
      pending.delete(key);
      return snapshot.proof;
    },
    forget(key) {
      pending.delete(key);
    },
  };
}
