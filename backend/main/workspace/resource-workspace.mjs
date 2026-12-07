import {managedComputeSetupNames} from '../../../contracts/agent/managed-compute-capabilities.mjs';
/** Desktop records for the SSH account's confirmed root and actual session directories. */
import {createHash, randomUUID} from 'node:crypto';
import {posix} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {absoluteWorkspace, observedIdentity, workspaceCandidate} from '../../../desktop/platform/terminal-service/workspace-probe.mjs';
import {sameHostedTarget} from '../compute/managed-ssh-hosting.mjs';
import {resourceFingerprint} from '../compute/managed-compute-aliases.mjs';

const REGISTRATION = 'resource-workspace-registration';
const DEFAULT = 'resource-workspace-default';
const SESSION = 'resource-workspace-session';
const refFields = ['connectionId', 'profileId', 'profileVersion'];
const confirmationUnknown = new Set(['ssh_workspace_unconfirmed', 'ssh_workspace_timeout', 'ssh_control_timeout', 'ssh_control_unavailable', 'ssh_channel_unavailable', 'terminal_unavailable']);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const fail = code => { throw Error(code); };
const sameTarget = (left, right) => refFields.every(key => left?.[key] === right?.[key]);
const hostOf = ({hostname, uid, machineId}) => ({hostname, uid, machineId});
const targetOf = profile => hash(profile.host, profile.username, profile.port, profile.proxy_jump || [], profile.via || []);
const layout = root => [posix.join(root, 'workfile'), posix.join(root, 'software')];
const serviceAt = root => posix.join(root,'.aimatterlab/job-service');
const resourceOf = (profileId, identity) => hash(profileId, identity.hostname, identity.uid, identity.machineId, identity.account);
const blockedDiscovery = service => ['owner_host_unavailable','competing_service_bindings','identity_mismatch'].includes(service?.reason);
const dateOf = value => {
  const local = new Date(value);
  return [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
};

function exact(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !required.includes(key) && !optional.includes(key)) ||
      required.some(key => !Object.hasOwn(value, key))) fail('ssh_workspace_invalid');
}

function publicWorkspace(record) {
  const {resourceId, workspaceId, profileId, account, root, directories, checkedAt, hostIdentity} = record;
  return {resourceId, workspaceId, profileId, account, root, directories, checkedAt, hostname: hostIdentity.hostname};
}

function receiptView(receipt, status) {
  const {resource_id: resourceId, workspace_id: workspaceId, root, path, date, task_number: taskNumber, checked_at: checkedAt} = receipt;
  return {status, resourceId, workspaceId, root, path, date, taskNumber, checkedAt};
}

export function matchesResourceWorkspaceReceipt(receipt, workspace, owner) {
  return !!receipt && receipt.resource_id === workspace.resourceId && receipt.workspace_id === workspace.workspaceId &&
    receipt.provider === owner.provider && receipt.thread_id === owner.threadId && receipt.root === workspace.root &&
    /^\d{4}-\d{2}-\d{2}$/.test(receipt.date || '') && Number.isSafeInteger(receipt.task_number) && receipt.task_number >= 1 &&
    receipt.path === posix.join(workspace.root, 'workfile', receipt.date, 'task-' + receipt.task_number) &&
    Number.isSafeInteger(receipt.checked_at) && receipt.checked_at > 0;
}

export const resourceSessionWorkspaceTool = {
  name: managedComputeSetupNames.workspace,
  description: 'Find the actual confirmed workfile path for this conversation on its compute resource. A conversation receives a directory when the first calculation workflow is confirmed. Returns the last confirmed path if offline. Pass a saved profile_id to select among this conversation鈥檚 resources. Does not create files or issue a job.',
  annotations: {readOnlyHint: true},
  inputSchema: {type: 'object', properties: {profile_id: {type: 'string', minLength: 1, maxLength: 200}}, additionalProperties: false},
};

export function createResourceWorkspace({catalog, profiles, connections, resource, worker, current, registration, activateMigration, adoptMigratedWorkspace, now = Date.now, emit = () => {}, uuid = randomUUID}) {
  const challenges = new Map();
  const migrationApprovals = new Map();
  const profileFor = ({profileId, profileVersion}) => {
    if (!identifier(profileId) || !Number.isSafeInteger(profileVersion) || profileVersion < 1) fail('ssh_workspace_invalid');
    const profile = profiles.read({id: profileId, version: profileVersion});
    if (profile.kind !== 'ssh' || profile.id !== profileId || profile.version !== profileVersion) fail('ssh_workspace_changed');
    return profile;
  };
  const registrationKey = (profileId, workspaceId) => hash('ssh-workspace-alias', profileId, workspaceId);
  const registrationOf = (workspaceId, profileId) => {
    const saved = profileId && catalog.get(REGISTRATION, registrationKey(profileId, workspaceId)) || catalog.get(REGISTRATION, workspaceId);
    if (!saved) return null;
    if (profileId && saved.profileId !== profileId) return null;
    if (!absoluteWorkspace(saved.root) || saved.workspaceId !== workspaceId || !identifier(saved.profileId) ||
        !observedIdentity({...saved.hostIdentity, account: saved.account}) ||
        !identifier(saved.serviceNamespace ?? saved.profileId) ||
        saved.resourceId !== resourceOf(saved.serviceNamespace ?? saved.profileId, {...saved.hostIdentity, account: saved.account}) ||
        workspaceId !== hash(saved.resourceId, saved.root) || !equal(saved.directories, layout(saved.root))) fail('ssh_workspace_record_invalid');
    return saved;
  };
  function defaultFor(profileId) {
    const active = catalog.get(DEFAULT, profileId);
    return active && registrationOf(active.workspaceId, profileId);
  }
  function read(value) {
    exact(value, ['profileId', 'profileVersion']);
    const profile = profileFor(value), saved = defaultFor(profile.id);
    const common = {...value, resourceName: profile.name};
    return saved?.targetStamp === targetOf(profile)
      ? {...publicWorkspace(saved), ...common, status: 'confirmed', source: 'confirmed'}
      : {...common, status: 'unconfigured'};
  }
  function ownerGuard(value, profile) {
    const ticket = resource.capture(), owner = structuredClone(current());
    return () => {
      resource.assertCurrent(ticket);
      if (!equal(owner, current()) || !equal(profile, profileFor(value))) fail('ssh_workspace_changed');
    };
  }
  async function probe(ref, guard, options) {
    if (!identifier(ref.connectionId)) fail('ssh_workspace_invalid');
    guard();
    const result = await connections.workspace({...Object.fromEntries(refFields.map(key => [key, ref[key]])), ...options}, guard);
    guard();
    if (!result || typeof result.ready !== 'boolean' || !observedIdentity(result.identity) || !workspaceCandidate(result.root) ||
        !result.conflict && !absoluteWorkspace(result.root) || result.conflict && !workspaceCandidate(result.conflict)) fail('ssh_workspace_unconfirmed');
    return result;
  }
  function recordedTarget(ref, workspace) {
    const view = registration?.read({profileId: ref.profileId, profileVersion: ref.profileVersion},{persistLegacy:false});
    const saved = view?.registration;
    if (!saved) return undefined;
    const local = saved.root === serviceAt(workspace.root);
    const namespace = local ? workspace.serviceNamespace ?? ref.profileId : typeof saved.root === 'string' ? posix.basename(saved.root) : '';
    const recovering = namespace !== (workspace.serviceNamespace ?? ref.profileId);
    if (view.reason === 'configuration_changed' || saved.profileId !== ref.profileId ||
        saved.configuredAtProfileVersion !== ref.profileVersion || !equal(saved.hostIdentity, workspace.hostIdentity) ||
        !identifier(namespace) || !absoluteWorkspace(saved.root) || !local && !saved.root.endsWith('/.local/state/gpu-sampling-studio/ssh-services/' + namespace) ||
        !/^[0-9a-f]{20}$/.test(saved.runtimeId || '') || saved.runtime !== saved.root + '/runtimes/' + saved.runtimeId ||
        !Number.isInteger(saved.port) || saved.port < 1024 || saved.port > 65535) {
      if (recovering) fail('ssh_service_registration_identity_changed');
      return undefined;
    }
    const identity = {...workspace.hostIdentity, account: workspace.account};
    const expectedService = {namespace, root: saved.root, runtimeId: saved.runtimeId, port: saved.port, identity};
    if (!recovering) return {expectedService};
    // The service and the account identify one historical registration at this physical root.
    const originalWorkspaceId = hash(resourceOf(namespace, identity), workspace.root);
    const original = registrationOf(originalWorkspaceId, ref.profileId);
    if (!original || original.targetStamp !== workspace.targetStamp || original.root !== workspace.root ||
        original.account !== workspace.account || !equal(original.hostIdentity, workspace.hostIdentity) ||
        (original.serviceNamespace ?? ref.profileId) !== namespace) fail('ssh_service_registration_identity_changed');
    return {expectedService, originalWorkspaceId};
  }
  async function probeWorkspace(ref, guard, options, workspace) {
    if (!workspace) return probe(ref, guard, options);
    let found;
    if (options.directory !== workspace.root) {
      // A user-entered alias may resolve to this same physical workspace on the SSH host.
      found = await probe(ref, guard, options);
      if (found.root !== workspace.root || found.conflict) return found;
    }
    const target = recordedTarget(ref, workspace);
    if (!target) return found ?? probe(ref, guard, options);
    const {expectedService, originalWorkspaceId} = target;
    const fresh = () => {
      guard();
      if (!equal(recordedTarget(ref, workspace), target)) fail('ssh_workspace_changed');
    };
    if (!originalWorkspaceId && !found) found = await probe(ref, fresh, options);
    const observed = found?.service;
    if (blockedDiscovery(observed)) return found;
    // A second desktop may still have the retiring service as its default.
    // Its original binding remains intact until the user confirms the verified successor.
    if (observed?.retiredSourceRoots?.includes(expectedService.root) &&
        found.root===workspace.root && equal(found.identity,expectedService.identity)) {
      return {...found,retiredSource:{root:expectedService.root,
        targetRoot:observed.root ?? serviceAt(found.root)}};
    }
    // A peer desktop may have updated the runtime at the same registered endpoint;
    // the service attachment checks that live manifest before adopting it.
    const otherService = ['existing','offline'].includes(observed?.status) &&
      (observed.namespace !== expectedService.namespace || observed.root !== expectedService.root ||
       observed.status === 'existing' && observed.port !== expectedService.port);
    if (!originalWorkspaceId && found && !otherService && !['unknown','ambiguous','new'].includes(observed?.status)) return found;
    const scoped = await probe(ref, fresh, {mode: originalWorkspaceId ? options.mode : 'preview', directory: workspace.root, expectedService,
      ...originalWorkspaceId && options.mode === 'confirm' ? {expected: options.expected, claimNamespace: options.claimNamespace} : {}});
    const service = scoped.service;
    if (blockedDiscovery(service)) return scoped;
    if (scoped.ready && !scoped.conflict && scoped.root === workspace.root && equal(scoped.identity, expectedService.identity) &&
        service?.root === expectedService.root && service.namespace === expectedService.namespace &&
        (service.status === 'offline' || service.status === 'existing' && service.runtimeId === expectedService.runtimeId && service.port === expectedService.port)) {
      return originalWorkspaceId ? {...scoped, originalService:target} : scoped;
    }
    if (originalWorkspaceId || otherService) fail('ssh_service_discovery_unconfirmed');
    if (found.service.status !== 'new') return found;
    return scoped.service?.status === 'unknown' ? scoped : {...scoped,service:{status:'unknown',reason:'identity_mismatch'}};
  }
  function legacyRoot(profile, identity) {
    const old = catalog.list('cluster-base-workspace').filter(record => record.profileId === profile.id && absoluteWorkspace(record.root) && identifier(record.workspaceId));
    const host = hostOf(identity);
    const matched = old.find(record => record.id === hash(profile.id, record.root, host));
    return matched ? posix.join(matched.root, 'projects', matched.workspaceId, 'inputs') : undefined;
  }
  function separateDirectories(ref, found) {
    const saved = registration?.read({profileId: ref.profileId, profileVersion: ref.profileVersion},{persistLegacy:false})?.registration;
    const privateRoot = equal(saved?.hostIdentity, hostOf(found.identity)) ? saved.root : null;
    const inside = (path, parent) => path === parent || path.startsWith(parent + '/');
    if (privateRoot && layout(found.root).some(path => inside(privateRoot, path) || inside(path, privateRoot) && !inside(path, privateRoot + '/projects')))
      return {...found, conflict: found.root};
    return found;
  }
  function namespace(profile, found, saved) {
    if (found.service?.namespace && ['new','existing','offline'].includes(found.service.status)) return found.service.namespace;
    if (saved && saved.root === found.root && equal(saved.hostIdentity, hostOf(found.identity)) && saved.account === found.identity.account)
      return saved.serviceNamespace ?? profile.id;
    return found.service?.status === 'new'
      ? 'ws-' + hash(found.identity.hostname, found.identity.uid, found.identity.machineId, found.identity.account, found.root)
      : profile.id;
  }
  const view = (ref, profile, found, source, extra = {}) => ({
    ...Object.fromEntries(refFields.map(key => [key, ref[key]])), resourceName: profile.name,
    account: found.identity.account, hostname: found.identity.hostname, root: found.root,
    directories: layout(found.root), checkedAt: now(), source, ...extra,
    ...(found.conflict ? {conflict: found.conflict} : {}),
    ...(found.service ? {serviceDiscovery: found.service.status} : {}),
    ...(found.service?.reason ? {serviceDiscoveryReason: found.service.reason} : {}),
    ...(found.service && (found.service.status === 'existing' || found.service.status === 'offline' || found.service.ownerRoot || found.originalService)
      ? {existingServiceRoot: found.service.root ?? found.service.ownerRoot} : {}),
    ...(found.service?.retiredSourceRoots?.length ? {retiredSourceCount:found.service.retiredSourceRoots.length} : {}),
    ...(found.service?.ownerHostname ? {serviceOwnerHostname: found.service.ownerHostname} : {}),
    ...(found.service?.migrationSources ? {serviceMigration: {sourceCount: found.service.sourceCount, sources: found.service.migrationSources}} : {}),
  });
  async function preview(value) {
    exact(value, refFields, ['directory']);
    if (value.directory !== undefined && !workspaceCandidate(value.directory)) fail('ssh_workspace_invalid');
    const profile = profileFor(value), guard = ownerGuard(value, profile), saved = defaultFor(profile.id);
    const previousReview = migrationApprovals.get(value.connectionId);
    if (previousReview && (!previousReview.operation || previousReview.complete)) migrationApprovals.delete(value.connectionId);
    const intent = {id: uuid(), guard, ref: value, expiresAt: now() + 10 * 60 * 1000};
    challenges.set(value.connectionId, intent);
    if (challenges.size > 64) challenges.delete(challenges.keys().next().value);
    const fresh = () => {
      guard();
      if (challenges.get(value.connectionId) !== intent || now() > intent.expiresAt) fail('ssh_workspace_changed');
    };
    const storedRoot = saved?.targetStamp === targetOf(profile) ? saved.root : undefined;
    let found = await probeWorkspace(value, fresh, {mode: 'preview', directory: value.directory ?? storedRoot}, storedRoot ? saved : undefined);
    let resourceId = resourceOf(namespace(profile, found, saved), found.identity);
    let source = value.directory === undefined ? 'suggested' : 'custom';
    if (value.directory === undefined && storedRoot && !blockedDiscovery(found.service) &&
        (!equal(saved.hostIdentity, hostOf(found.identity)) || saved.account !== found.identity.account)) {
      found = await probe(value, fresh, {mode: 'preview'});
      resourceId = resourceOf(namespace(profile, found, saved), found.identity);
    }
    if (!found.originalService && !blockedDiscovery(found.service) && value.directory === undefined && !storedRoot) {
      const legacy = legacyRoot(profile, found.identity);
      if (legacy) {
        found = await probe(value, fresh, {mode: 'preview', directory: legacy});
        resourceId = resourceOf(namespace(profile, found, saved), found.identity);
        source = 'legacy';
      }
    }
    found = separateDirectories(value, found);
    if (found.ready && !found.conflict && !blockedDiscovery(found.service) &&
        (found.service?.status !== 'new' || found.service.authorityReserved) && storedRoot === found.root && resourceId === saved.resourceId) {
      return view(value, profile, found, 'confirmed', {status: 'confirmed', resourceId, workspaceId: saved.workspaceId});
    }
    intent.found = found;
    intent.previous = saved?.workspaceId ?? null;
    intent.source = source;
    return view(value, profile, found, source, {status: 'confirmation_required',
      ...found.conflict || blockedDiscovery(found.service) ? {} : {confirmationId: intent.id}});
  }
  async function migrationHistory(value) {
    exact(value,[...refFields,'directory','offset']);
    if (!absoluteWorkspace(value.directory)||!Number.isSafeInteger(value.offset)||value.offset<0) fail('ssh_workspace_invalid');
    const guard=ownerGuard(value,profileFor(value));
    const result=await probe(value,guard,{mode:'migration-history',directory:value.directory,historyOffset:value.offset});
    const history=result.service?.migrationHistory;
    if (!result.ready||result.conflict||!history||result.root!==value.directory||history.root!==result.root||
        history.offset!==value.offset) fail('workspace_migration_unavailable');
    return history;
  }
  async function reviewMigration(value) {
    exact(value, [...refFields,'directory']);
    if (!absoluteWorkspace(value.directory)) fail('ssh_workspace_invalid');
    const profile = profileFor(value), guard = ownerGuard(value, profile);
    const key = value.connectionId;
    for(const [connection,review] of migrationApprovals){
      if((!review.operation || review.complete) && now()>review.expiresAt)migrationApprovals.delete(connection);
    }
    const previous = migrationApprovals.get(key);
    if (previous?.operation && !previous.complete) fail('workspace_migration_unavailable');
    const entry = {id:uuid(), ref:Object.fromEntries(refFields.map(field=>[field,value[field]])),
      previous:defaultFor(profile.id)?.workspaceId, guard, expiresAt:now()+600000};
    migrationApprovals.set(key,entry);
    const fresh = () => {
      guard();
      if (migrationApprovals.get(key)!==entry || defaultFor(profile.id)?.workspaceId!==entry.previous ||
          now()>entry.expiresAt) fail('workspace_migration_review_changed');
    };
    const found = separateDirectories(value,await probe(entry.ref,fresh,{mode:'migration-review',directory:value.directory}));
    const service = found.service;
    const sources = (service?.migrationSources??[]).map(({root,hostname})=>({root,hostname}));
    const summary = {root:found.root,targetRoot:'',sources,totalCount:0,lossCount:0,unfinishedCount:0};
    if (!found.ready || found.conflict || found.root!==value.directory || service?.reason!=='competing_service_bindings' ||
        !service.migrationReview || sources.length!==service.sourceCount) {
      migrationApprovals.delete(key);
      return {...summary,level:'blocked',reason:service?.migrationBlockedReason??service?.reason??'workspace_migration_unavailable'};
    }
    const review = service.migrationReview;
    const targetRuntimeId=worker?.bundledRuntimeId;
    if(!/^[0-9a-f]{20}$/.test(targetRuntimeId))fail('workspace_migration_unavailable');
    Object.assign(entry,{found,review,sources,fresh,profile,targetRuntimeId});
    return {...summary,targetRoot:review.targetRoot,level:review.level,totalCount:review.totalCount,
      lossCount:review.lossCount,unfinishedCount:review.unfinishedCount,approvalId:entry.id,
      tasks:review.tasks.map(task=>({id:task.id,sourceRoot:task.sourceRoot,
        ...(typeof task.name==='string'&&{name:task.name.slice(0,200)}),trackingLost:task.trackingLost===true})),
      ...(review.tasksTruncated&&{tasksTruncated:true})};
  }
  async function migrate(value) {
    exact(value,[...refFields,'approvalId']);
    const entry=migrationApprovals.get(value.connectionId);
    if (!entry?.review || entry.id!==value.approvalId || !sameTarget(value,entry.ref)) fail('workspace_migration_review_changed');
    entry.guard();
    if(entry.complete && defaultFor(entry.profile.id)?.workspaceId!==entry.completedWorkspaceId)fail('workspace_migration_review_changed');
    if (entry.operation) return entry.operation;
    entry.fresh();
    if(worker.bundledRuntimeId!==entry.targetRuntimeId)fail('workspace_migration_review_changed');
    const {found,review,ref,profile,sources}=entry;
    entry.operation=(async()=>{
      const result=await probe(ref,entry.fresh,{mode:'migrate',directory:found.root,expected:found.identity,
        migrationFingerprint:review.fingerprint,migrationRuntimeId:entry.targetRuntimeId});
      if (!result.ready || result.root!==found.root || !equal(result.identity,found.identity) ||
          result.service?.migrationTransferred!==true || result.service.namespace!==review.targetNamespace) {
        migrationApprovals.delete(ref.connectionId);
        fail(result.service?.status==='ambiguous'?'workspace_migration_review_changed':'workspace_migration_unavailable');
      }
      const resourceId=resourceOf(review.targetNamespace,result.identity),workspaceId=hash(resourceId,result.root);
      const saved={resourceId,workspaceId,profileId:profile.id,account:result.identity.account,root:result.root,
        directories:layout(result.root),checkedAt:now(),hostIdentity:hostOf(result.identity),targetStamp:targetOf(profile),
        serviceNamespace:review.targetNamespace};
      const persist=()=>{
        entry.fresh();
        registration?.archiveRetiredSource?.(profile,saved.hostIdentity,sources.map(row=>row.root),review.targetRoot);
        const key=review.targetNamespace===profile.id?workspaceId:registrationKey(profile.id,workspaceId);
        catalog.put(REGISTRATION,key,saved);
        catalog.put(DEFAULT,profile.id,{workspaceId});
      };
      if (catalog.transaction) catalog.transaction(persist); else persist();
      challenges.delete(ref.connectionId);
      let migrationActivation;
      if(activateMigration){
        const guard=()=>{
          entry.guard();
          if(defaultFor(profile.id)?.workspaceId!==workspaceId||worker.bundledRuntimeId!==entry.targetRuntimeId)
            fail('workspace_migration_review_changed');
        };
        try{
          const workspace={...defaultFor(profile.id),serviceObservation:result.service};
          const client=await activateMigration({ref,profile,workspace,targetRoot:review.targetRoot,
            targetRuntimeId:entry.targetRuntimeId,retiredRoots:sources.map(row=>row.root),guard});
          await registerWithWorker(workspace,async(method,path,data)=>{
            const reply=await client.forward(method,path,data,false,10000,guard);
            if(reply.status!==200)fail('ssh_workspace_unconfirmed');
            return reply.data;
          });
          await adoptMigratedWorkspace?.({ref,workspace,targetRoot:review.targetRoot,targetRuntimeId:entry.targetRuntimeId,
            retiredRoots:sources.map(row=>row.root),guard});
          guard();migrationActivation='ready';
        }catch{
          // Remote retirement is durable. Offer recovery at this exact successor if activation failed.
          migrationActivation='needs_attention';
        }
      }
      entry.complete=true;entry.completedWorkspaceId=workspaceId;
      emit();
      return view(ref,profile,result,'confirmed',{status:'confirmed',resourceId,workspaceId,...migrationActivation&&{migrationActivation}});
    })().catch(error=>{
      if (confirmationUnknown.has(error.message)) entry.operation=null;
      else if (migrationApprovals.get(ref.connectionId)===entry) migrationApprovals.delete(ref.connectionId);
      throw error;
    });
    return entry.operation;
  }
  function challenge(value) {
    exact(value, [...refFields, 'confirmationId']);
    const intent = challenges.get(value.connectionId);
    if (!intent || value.confirmationId !== intent.id || !sameTarget(value, intent.ref) || now() > intent.expiresAt) fail('ssh_workspace_changed');
    return intent;
  }
  function cancel(value) {
    const intent = challenge(value);
    if (!intent.operation) challenges.delete(value.connectionId);
    return {cancelled: !intent.operation};
  }
  async function confirm(value) {
    const intent = challenge(value), profile = profileFor(value);
    intent.guard();
    const assertProfileCurrent = () => {
      if (profiles.read({id: profile.id}).version !== profile.version) fail('ssh_workspace_changed');
    };
    assertProfileCurrent();
    if (intent.operation) return intent.operation;
    if (!intent.found || intent.found.conflict || (defaultFor(profile.id)?.workspaceId ?? null) !== intent.previous) fail('ssh_workspace_changed');
    const fresh = () => {
      intent.guard();
      assertProfileCurrent();
      if (challenges.get(value.connectionId) !== intent || (defaultFor(profile.id)?.workspaceId ?? null) !== intent.previous) fail('ssh_workspace_changed');
    };
    const {root: directory, identity: expected} = intent.found;
    const claimable = ['existing','offline','new'].includes(intent.found.service?.status);
    const checked = async (mode) => {
      const saved = defaultFor(profile.id);
      if (intent.found.originalService && !equal(recordedTarget(value,saved),intent.found.originalService)) fail('ssh_workspace_changed');
      const found = await probeWorkspace(value, fresh, {mode, directory, ...mode === 'confirm' ? {expected,
        ...claimable?{claimNamespace:namespace(profile,intent.found,saved)}:{}} : {}},
        saved?.targetStamp === targetOf(profile) ? saved : undefined);
      if (!equal(found.identity, expected) || found.root !== directory || !equal(found.retiredSource,intent.found.retiredSource) ||
          !blockedDiscovery(found.service) && !equal(found.originalService,intent.found.originalService)) fail('ssh_workspace_changed');
      return found;
    };
    intent.operation = (async () => {
      // A lost receipt may follow successful directory creation. On explicit retry,
      // read the original target before considering any further writes.
      let found = intent.recheck ? separateDirectories(value, await checked('preview')) : null;
      if (!found?.conflict && !blockedDiscovery(found?.service) &&
          (!found?.ready || claimable && !found.service?.authorityReserved)) {
        if (now() > intent.expiresAt) fail('ssh_workspace_changed');
        found = await checked('confirm');
      }
      if (found.conflict || blockedDiscovery(found.service) || found.service?.claimChanged)
        return view(value, profile, found, intent.source, {status: 'confirmation_required'});
      if (!found.ready) fail('ssh_workspace_unconfirmed');
      if (['existing','offline','new'].includes(intent.found.service?.status) && ['unknown','ambiguous'].includes(found.service?.status))
        return view(value, profile, found, intent.source, {status:'confirmation_required'});
      const selectedNamespace = namespace(profile, intent.found, defaultFor(profile.id));
      if (found.service?.namespace && selectedNamespace !== found.service.namespace ||
          intent.found.service?.status !== 'existing' && found.service?.association === 'review') fail('ssh_workspace_changed');
      const resourceId = resourceOf(selectedNamespace, found.identity), workspaceId = hash(resourceId, found.root);
      const saved = {...publicWorkspace({resourceId, workspaceId, profileId: profile.id, account: found.identity.account, root: found.root,
        directories: layout(found.root), checkedAt: now(), hostIdentity: hostOf(found.identity)}), hostIdentity: hostOf(found.identity), targetStamp: targetOf(profile),
        ...(selectedNamespace !== profile.id ? {serviceNamespace: selectedNamespace} : {})};
      const key = selectedNamespace === profile.id ? workspaceId : registrationKey(profile.id, workspaceId);
      const save = () => {
        fresh();
        if (found.retiredSource) registration.archiveRetiredSource(profile,saved.hostIdentity,[found.retiredSource.root],found.retiredSource.targetRoot);
        if (found.originalService) {
          // The historical registration is already present. Only restore its default selection.
          if (!equal(recordedTarget(value,defaultFor(profile.id)),found.originalService)) fail('ssh_workspace_changed');
        } else catalog.put(REGISTRATION, key, saved);
        catalog.put(DEFAULT, profile.id, {workspaceId});
      };
      if (catalog.transaction) catalog.transaction(save); else save();
      emit();
      return view(value, profile, found, 'confirmed', {status: 'confirmed', resourceId, workspaceId});
    })();
    try {
      return await intent.operation;
    } catch (error) {
      if (confirmationUnknown.has(error.message)) {
        intent.recheck = true;
        intent.operation = null;
      }
      throw error;
    }
  }
  async function assertHandoff(ref, assertCurrent = () => {}) {
    const profile = profileFor(ref), saved = defaultFor(profile.id);
    if (!saved || saved.targetStamp !== targetOf(profile)) fail('ssh_workspace_confirmation_required');
    const guard = () => {
      assertCurrent();
      if (!equal(profile, profileFor(ref)) || defaultFor(profile.id)?.workspaceId !== saved.workspaceId) fail('ssh_workspace_changed');
    };
    const found = await probeWorkspace(ref, guard, {mode: 'preview', directory: saved.root}, saved);
    if (blockedDiscovery(found.service)) fail('ssh_service_discovery_unconfirmed');
    if (!found.ready || found.conflict || found.root !== saved.root || resourceOf(namespace(profile,found,saved), found.identity) !== saved.resourceId) fail('ssh_workspace_confirmation_required');
    if (found.service?.status === 'new' && found.service.namespace && !found.service.authorityReserved) fail('ssh_workspace_confirmation_required');
    const serviceNamespace=saved.serviceNamespace??profile.id;
    const serviceObservation=found.service?.status==='new'
      ? {...found.service,namespace:serviceNamespace,root:serviceAt(found.root)}
      : found.service;
    return {...structuredClone(saved), ...serviceObservation ? {serviceObservation} : {}};
  }
  function resolveHostedResourceWorkspace(resourceId, {profileId, hostIdentity} = {}) {
    if (!resourceId && !profileId) return null;
    const active = profileId ? defaultFor(profileId) :
      catalog.list(DEFAULT).map(({workspaceId,id}) => registrationOf(workspaceId,id)).find(row => row?.resourceId === resourceId);
    if (!active || resourceId && active.resourceId !== resourceId || hostIdentity && !equal(active.hostIdentity, hostOf(hostIdentity))) return null;
    return structuredClone(active);
  }
  function resolveHistoricalWorkspace({profileId, profileVersion, resourceId, hostIdentity, sourceId, serviceRoot}) {
    const profile = profileFor({profileId, profileVersion});
    const matches = catalog.list(REGISTRATION).filter(row => row.profileId === profileId && row.targetStamp === targetOf(profile) &&
      (!resourceId || row.resourceId === resourceId) && (!serviceRoot?.endsWith('/.aimatterlab/job-service') || serviceAt(row.root)===serviceRoot) && equal(row.hostIdentity, hostIdentity));
    if (matches.length === 1) return registrationOf(matches[0].workspaceId, profileId);
    const hosted = catalog.get('managed-ssh-hosting', profileId);
    if (!hosted || hosted.profileVersion !== profileVersion || !sourceId ||
        !(hosted.legacySourceId === sourceId || Object.values(hosted.leases ?? {}).some(lease => lease.service?.sourceId === sourceId))) return null;
    const matched = matches.find(row => row.workspaceId === hosted.workspace?.workspaceId);
    const workspace = matched && registrationOf(matched.workspaceId, profileId);
    return workspace && sameHostedTarget(hosted, {profileId,profileVersion,targetFingerprint:resourceFingerprint(profile),
      workspaceRegistration:workspace}) ? workspace : null;
  }
  async function forService(ref, guard) {
    const saved=read({profileId:ref.profileId,profileVersion:ref.profileVersion});
    if(saved.status==='confirmed')return assertHandoff(ref,guard);
    const found=await probe(ref,guard,{mode:'preview'});
    if(['unknown','ambiguous'].includes(found.service?.status))return {
      profileId:ref.profileId,hostIdentity:hostOf(found.identity),serviceObservation:found.service,
    };
    if(found.service)fail('ssh_workspace_confirmation_required');
    return null;
  }
  async function registerWithWorker(saved, request) {
    const record = registrationOf(saved?.workspaceId, saved?.profileId);
    const {serviceObservation, ...persisted} = saved;
    if (!record || !equal(record, persisted)) fail('ssh_workspace_changed');
    const data = {resource_id: saved.resourceId, workspace_id: saved.workspaceId, profile_id: saved.serviceNamespace ?? saved.profileId,
      root: saved.root, account: saved.account, host_identity: saved.hostIdentity};
    const response = await request('POST', '/api/resource-workspace/register', data);
    if (!equal(response, {id: saved.workspaceId, ...data})) fail('ssh_workspace_unconfirmed');
    return response;
  }
  function forTerminal(ref, scope) {
    const profile = profileFor(ref), active = defaultFor(profile.id);
    if (!active || active.targetStamp !== targetOf(profile) || scope.checkCurrent?.() !== true) fail('ssh_workspace_confirmation_required');
    const row = catalog.get(SESSION, hash(active.resourceId, scope.provider, scope.threadId));
    const saved = row ? registrationOf(row.workspaceId, profile.id) : active;
    if (!saved || saved.resourceId !== active.resourceId) fail('ssh_workspace_changed');
    return {workspaceId:saved.workspaceId, root:saved.root,
      path:row?.receipt ? verifiedReceipt(row.receipt, saved, scope).path : saved.root,
      identity:{...saved.hostIdentity, account:saved.account}};
  }
  function connectionContext(owner, assertCurrent) {
    const identity = structuredClone(worker.identity), connection = worker.connection, epoch = worker.connectionEpoch;
    const guard = () => {
      assertCurrent();
      const selected = current();
      if (selected?.provider !== owner.provider || selected.threadId !== owner.threadId || worker.connection !== connection ||
          worker.connectionEpoch !== epoch || !equal(worker.identity, identity)) fail('ssh_workspace_changed');
    };
    return {identity, request: async (...args) => { guard(); const result = await worker.request(...args); guard(); return result; }};
  }
  function verifiedReceipt(receipt, saved, owner) {
    if (!matchesResourceWorkspaceReceipt(receipt, saved, owner)) fail('ssh_workspace_unconfirmed');
    return receipt;
  }
  function executionRegistration(task, identity) {
    const active = resolveHostedResourceWorkspace(undefined, {profileId: identity.profileId, hostIdentity: identity.hostIdentity});
    if (!active) fail('ssh_workspace_confirmation_required');
    if (identity.root?.endsWith('/.aimatterlab/job-service') && identity.root!==serviceAt(active.root)) fail('ssh_workspace_changed');
    const key = hash(active.resourceId, task.provider, task.threadId);
    const prior = catalog.get(SESSION, key);
    const saved = prior ? registrationOf(prior.workspaceId, identity.profileId) : active;
    if (!saved || active.resourceId !== saved.resourceId) fail('ssh_workspace_changed');
    return {key, saved, prior};
  }
  function toolExecutionTarget(task) {
    if(worker.identity?.kind!=='ssh')return null;
    const {saved}=executionRegistration(task,worker.identity);
    return {resourceId:'ssh:'+worker.identity.profileId,workspaceId:saved.workspaceId};
  }
  function knownForExecution(task) {
    if (worker.identity?.kind !== 'ssh') return null;
    const {saved, prior} = executionRegistration(task, worker.identity);
    return prior?.receipt ? verifiedReceipt(prior.receipt, saved, task) : null;
  }
  async function forExecution({task, requestId}, assertCurrent = () => {}) {
    assertCurrent();
    if (worker.identity?.kind !== 'ssh') return null;
    const {identity, request} = connectionContext(task, assertCurrent);
    const {key, saved, prior} = executionRegistration(task, identity);
    const date = prior?.date || dateOf(now());
    if (!prior) catalog.put(SESSION, key, {provider: task.provider, threadId: task.threadId, profileId: saved.profileId,
      resourceId: saved.resourceId, workspaceId: saved.workspaceId, date, requestId});
    await registerWithWorker(saved, request);
    const receipt = await request('POST', '/api/resource-workspace/allocate', {resource_id: saved.resourceId, workspace_id: saved.workspaceId,
      provider: task.provider, thread_id: task.threadId, date});
    // A previous desktop may have claimed the original workspace. The running
    // worker's recorded path is authoritative, using a known old registration.
    const bound = receipt?.workspace_id === saved.workspaceId ? saved : registrationOf(receipt?.workspace_id, saved.profileId);
    if (!bound || bound.resourceId !== saved.resourceId) fail('ssh_workspace_unconfirmed');
    verifiedReceipt(receipt, bound, task);
    catalog.put(SESSION, key, {provider: task.provider, threadId: task.threadId, profileId: bound.profileId,
      resourceId: bound.resourceId, workspaceId: bound.workspaceId, date: receipt.date, requestId: prior?.requestId ?? requestId, receipt});
    emit();
    return receipt;
  }
  async function forSession(value = {}, scope) {
    exact(value, [], ['profileId']);
    if (value.profileId !== undefined && !identifier(value.profileId)) fail('ssh_workspace_invalid');
    const owner = scope || current();
    if (scope && scope.checkCurrent?.() !== true) fail('ssh_workspace_changed');
    if (!owner?.provider || !owner.threadId) return {status: 'unassigned'};
    const selected = resource.peek(), identity = worker.identity;
    const workspaces = catalog.sessionWorkspacesForConversation?.(owner.provider, owner.threadId) ?? catalog.list(SESSION);
    const rows = workspaces.filter(row => row.provider === owner.provider && row.threadId === owner.threadId &&
      (!value.profileId || value.profileId === row.profileId));
    if (!rows.length) return {status: 'unassigned'};
    const matched = rows.filter(row => row.profileId === (value.profileId || selected?.profileId || identity?.profileId));
    const candidates = matched.length ? matched : rows;
    const results = [];
    for (const row of candidates) {
      const saved = registrationOf(row.workspaceId, row.profileId);
      if (!saved || saved.resourceId !== row.resourceId) continue;
      let receipt = row.receipt, status = 'last_confirmed';
      if (identity?.kind === 'ssh' && identity.profileId === saved.profileId && (!identity.root?.endsWith('/.aimatterlab/job-service') || identity.root===serviceAt(saved.root)) && equal(hostOf(identity.hostIdentity), saved.hostIdentity)) {
        try {
          const assertCurrent = () => { if (scope && scope.checkCurrent?.() !== true) fail('ssh_workspace_changed'); };
          const remote = await connectionContext(owner, assertCurrent).request('POST', '/api/resource-workspace/session',
            {resource_id: saved.resourceId, provider: owner.provider, thread_id: owner.threadId});
          if (remote) {
            receipt = verifiedReceipt(remote, saved, owner);
            status = 'verified';
            const {id, ...record} = row;
            catalog.put(SESSION, id, {...record, receipt});
          }
        } catch {
          // Last confirmed paths remain available after a disconnect or move.
        }
      }
      if (receipt) results.push({...receiptView(verifiedReceipt(receipt, saved, owner), status), profileId: saved.profileId});
    }
    if (scope && scope.checkCurrent?.() !== true || current()?.provider !== owner.provider || current()?.threadId !== owner.threadId) fail('ssh_workspace_changed');
    if (results.length === 1) return results[0];
    return results.length ? {status: 'multiple', workspaces: results} : {status: 'unassigned'};
  }
  return {read, preview, confirm, cancel, reviewMigration, migrate, migrationHistory, assertHandoff, forService, resolveHostedResourceWorkspace, resolveHistoricalWorkspace, registerWithWorker, toolExecutionTarget, knownForExecution, forExecution, forSession, forTerminal,
    publicWorkspace, callSessionTool: (args, scope) => { exact(args, [], ['profile_id']); return forSession(args.profile_id === undefined ? {} : {profileId: args.profile_id}, scope); }};
}
