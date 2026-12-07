import {observedClusterJobId} from '../../../contracts/compute/run-operation-receipt.mjs';

/** Desktop index of resource use. Run states and execution receipts belong to their original worker. */
const STYLE = 'compute-resource-style';
const HISTORY = 'conversation-compute-history';
const RUNS = 'conversation-compute-run';
const runKey = (scope,sourceId,runId) => JSON.stringify([scope.provider,scope.threadId,scope.taskId,scope.projectId,sourceId,runId]);
const paletteSize = 12;
const scopeKey = (provider, threadId) => JSON.stringify([provider, threadId]);
const sameRunScope=(row,scope)=>['provider','threadId','projectId','taskId'].every(field=>(row[field]??null)===(scope[field]??null));

function compatibleReplacements(sources) {
  const compatible = new Map();
  for (const {id, readSourceIds = []} of sources) for (const previous of readSourceIds) {
    const replacements = compatible.get(previous) ?? new Set();
    replacements.add(id);
    compatible.set(previous,replacements);
  }
  return compatible;
}
const evidenceTime = run => Math.max(0, ...[run?.observedAt,run?.updatedAt].filter(Number.isFinite));

export function createConversationActivity({catalog,now=()=>Date.now()/1000}) {
  let lastObservationStartedAt;
  function nextObservationStartedAt(){
    lastObservationStartedAt??=catalog.list(RUNS).reduce((latest,row)=>Math.max(latest,row.lastObservation?.startedAt||0),0);
    lastObservationStartedAt=Math.max(Math.floor(now()*1000),lastObservationStartedAt+1);
    return lastObservationStartedAt;
  }
  function style(profile) {
    const profileId = profile.profileId || profile.id;
    const previous = catalog.get(STYLE, profileId);
    const local = profile.kind === 'wsl' || profile.kind === 'local';
    const label = local ? 'local' : profile.name;
    if (previous?.label === label && previous.kind === profile.kind) return previous;
    let color = previous?.color;
    if (color === undefined) {
      const uses = Array(paletteSize).fill(0);
      for (const item of catalog.list(STYLE)) if (Number.isInteger(item.color) && item.color < paletteSize && item.color >= 0) uses[item.color]++;
      // Reserve the first choice of local resources when the palette is otherwise empty.
      const start = local ? 0 : 1;
      color = start;
      for (let offset = 1; offset < paletteSize; offset++) {
        const candidate = (start + offset) % paletteSize;
        if (uses[candidate] < uses[color]) color = candidate;
      }
    }
    const result = {profileId, label, kind:profile.kind, color};
    catalog.put(STYLE, profileId, result);
    return result;
  }
  function acquired(scope, resource) {
    if (!scope?.threadId || !scope.provider || !resource?.profileId) return;
    style(resource);
    const key = scopeKey(scope.provider, scope.threadId);
    const history = catalog.get(HISTORY, key) || {provider:scope.provider,threadId:scope.threadId,profileIds:[]};
    if (!history.profileIds.includes(resource.profileId)) catalog.put(HISTORY, key, {...history,profileIds:[...history.profileIds,resource.profileId]});
  }
  function recordRun({scope,sourceId,observedSourceId=sourceId,resourceId,kind,runId,workerProjectId,observation,operation,observationStartedAt}) {
    if (!scope?.provider || !scope.threadId || !sourceId || !runId || !['run','cluster-run'].includes(kind)) throw Error('managed_run_identity_invalid');
    const id=runKey(scope,sourceId,runId), previous=catalog.get(RUNS,id);
    if(!previous&&!workerProjectId&&!scope.projectId)throw Error('managed_run_identity_invalid');
    if(previous&&(previous.kind!==kind||workerProjectId&&(previous.workerProjectId||previous.projectId)!==workerProjectId))throw Error('managed_run_identity_changed');
    const row=previous??{provider:scope.provider,threadId:scope.threadId,taskId:scope.taskId??null,projectId:scope.projectId??null,...workerProjectId&&workerProjectId!==scope.projectId?{workerProjectId}:{},sourceId,runId,kind};
    if(observation?.id===runId&&observation.kind===kind&&typeof resourceId==='string'&&
       /^[a-z_]{1,64}$/.test(observation.status||'')&&Number.isSafeInteger(observationStartedAt)&&observationStartedAt>0&&
       observationStartedAt>(previous?.lastObservation?.startedAt||0)){
      const status=observation.status,jobId=observedClusterJobId(observation.job_id)?observation.job_id:undefined;
      const at=Math.floor(now()*1000);
      const conflict=observation.reconciliation_evidence?.conflict;
      catalog.put(RUNS,id,{...row,lastObservation:{resourceId,status:conflict?'unknown':status,...observedSourceId!==sourceId?{observedSourceId}:{},...jobId&&!conflict?{jobId}:{},
       ...conflict?{reconciliationConflict:conflict}:{},operation,at,startedAt:observationStartedAt}});
    }else if(!previous)catalog.put(RUNS,id,row);
  }
  function runsInConversation(scope){
    return catalog.computeRunsForConversation?.(scope?.provider,scope?.threadId)??catalog.list(RUNS);
  }
  function runsFor(scope){return runsInConversation(scope).filter(row=>sameRunScope(row,scope));}
  function runConversations(permits, sources, linkedRuns = catalog.list(RUNS)) {
    const compatibleSources = compatibleReplacements(sources);
    return linkedRuns.filter(row => !row.taskId && row.lastObservation && permits(row)).flatMap(row => {
      const {provider, threadId, projectId, kind, runId, sourceId} = row;
      return [...new Set([sourceId, ...(compatibleSources.get(sourceId) ?? [])])]
        .map(source => ({provider, threadId, projectId, kind, runId, sourceId:source}));
    });
  }
  function modelObservations(scope,attempts=[]){
    if(!scope.provider||!scope.threadId)return [];
    const prior=new Set(attempts.map(row=>runKey(row,row.sourceId,row.runId)));
    const candidates=attempts.some(row=>row.provider!==scope.provider||row.threadId!==scope.threadId)?catalog.list(RUNS):runsInConversation(scope);
    return candidates.filter(row=>row.lastObservation&&
     (sameRunScope(row,scope)||prior.has(runKey(row,row.sourceId,row.runId))))
      .sort((a,b)=>b.lastObservation.startedAt-a.lastObservation.startedAt)
      .slice(0,12).map(({runId,kind,sourceId,lastObservation:{startedAt,...observation}})=>({runId,kind,sourceId,...observation}));
  }
  function runProject(scope,sourceId,runId){
    const row=catalog.get(RUNS,runKey(scope,sourceId,runId));return row?.workerProjectId||row?.projectId;
  }
  function runKind(scope,sourceId,runId) {
    return catalog.get(RUNS,runKey(scope,sourceId,runId))?.kind;
  }
  function snapshot({resources = [], sources = [], historicalRunSources = [], turns = [], tasks = [], permitsRunConversation} = {}) {
    const linkedRuns = catalog.list(RUNS);
    const runLinks = permitsRunConversation && runConversations(permitsRunConversation, historicalRunSources, linkedRuns);
    const conversations = new Map();
    const styles = new Map(catalog.list(STYLE).map(item => [item.profileId, item]));
    const online = new Set(resources.map(resource => resource.profileId));
    function row(scope) {
      const key = scopeKey(scope.provider, scope.threadId);
      if (!conversations.has(key)) conversations.set(key, {provider:scope.provider,threadId:scope.threadId,replying:false,nextWakeAt:null,badges:[]});
      return conversations.get(key);
    }
    function badge(owner, profileId) {
      if (!styles.has(profileId)) return null;
      let item = owner.badges.find(b => b.profileId === profileId);
      if (!item) {
        item = {...styles.get(profileId),status:online.has(profileId) ? 'idle' : 'offline',observedAt:null};
        owner.badges.push(item);
      }
      return item;
    }
    for (const history of catalog.list(HISTORY)) {
      const owner = row(history);
      for (const profileId of history.profileIds) badge(owner, profileId);
    }
    for (const turn of turns) if (turn?.provider && turn.threadId && turn.busy !== false) row(turn).replying = true;
    const linksBySource = sources.length && Map.groupBy(linkedRuns, link => link.sourceId);
    const tasksBySource = sources.length && Map.groupBy(tasks, task => task.workerSourceId);
    const compatible = compatibleReplacements(historicalRunSources);
    const bySource = new Map(sources.map(source => [source.id,{source,runs:new Map((source.runs || []).map(run=>[run.id,run]))}]));
    for (const source of sources) {
      const observations = bySource.get(source.id).runs;
      const intervals=new Map();
      for(const plan of source.schedules||[]){
        if(!['scheduled','running'].includes(plan.status)||!plan.intervalSeconds)continue;
        for(const runId of [plan.scope.runId,plan.active?.childId].filter(Boolean))
          intervals.set(runId,Math.max(intervals.get(runId)||0,plan.intervalSeconds));
      }
      const observe = (owner, runId, projectId, kind) => {
        let run = observations.get(runId), connected = source.connected;
        // An upgraded runtime can read the same data directory. Prefer its
        // newer receipt for this run without suppressing another active job.
        for(const id of compatible.get(source.id) ?? []){
          const replacement=bySource.get(id), next=replacement?.runs.get(runId);
          if(!next||!replacement.source.connected||replacement.source.profileId!==source.profileId||
             !projectId||next.projectId!==projectId||(next.scheduler?'cluster-run':'run')!==kind||
             run?.jobId&&next.jobId!==run.jobId||evidenceTime(next)<=evidenceTime(run))continue;
          run=next;connected=true;
        }
        const item = badge(owner, source.profileId);
        if (!item || !run) return;
        const timestamp=Number.isFinite(run.observedAt)&&run.observedAt>0?run.observedAt:null;
        item.observedAt = Math.max(item.observedAt || 0, timestamp || 0) || null;
        if (!online.has(source.profileId)) { item.status='offline'; return; }
        if (!connected) { if(item.status==='idle')item.status='unknown'; return; }
        if (run.status === 'running' && timestamp && now()-timestamp <= (intervals.get(run.id)||60)+120) item.status='running';
        else if (run.status === 'running' && item.status==='idle') item.status='unknown';
        else if (item.status !== 'running' && run.status === 'queued') item.status='queued';
        else if (item.status === 'idle' && run.status === 'unknown') item.status='unknown';
      };
      for (const link of linksBySource.get(source.id) ?? []) observe(row(link),link.runId,link.workerProjectId||link.projectId,link.kind);
      for (const task of tasksBySource.get(source.id) ?? []) {
        if (!task.provider || !task.threadId) continue;
        for (const artifact of task.artifacts || []) {
          if (artifact.kind === 'cluster-run' || artifact.kind === 'run') observe(row(task),artifact.id,artifact.projectId||task.projectId,artifact.kind);
        }
      }
      for (const plan of source.schedules || []) {
        if (!plan.scope?.threadId || !plan.scope.provider) continue;
        const owner = row(plan.scope);
        badge(owner, source.profileId);
        const parent=observations.get(plan.scope.runId);
        observe(owner,plan.scope.runId,plan.scope.projectId,plan.parent?.kind==='cluster'||parent?.scheduler?'cluster-run':'run');
        if (plan.active?.childId) observe(owner,plan.active.childId,plan.scope.projectId,'cluster-run');
        if (source.connected && plan.kind === 'wake_agent' && ['active','scheduled','running'].includes(plan.status) && !plan.stopRequestedAt && plan.nextAt) {
          owner.nextWakeAt = owner.nextWakeAt === null ? plan.nextAt : Math.min(owner.nextWakeAt, plan.nextAt);
        }
      }
    }
    return {resources,conversations:[...conversations.values()],sources:sources.map(source=>({...source,name:styles.get(source.profileId)?.label||source.kind})),
      ...permitsRunConversation?{runConversations:runLinks}:{}};
  }
  return {style,label:profileId=>catalog.get(STYLE,profileId)?.label,acquired,recordRun,runKind,runProject,runsFor,runConversations,nextObservationStartedAt,modelObservations,snapshot,forget(provider,threadId){catalog.remove(HISTORY,scopeKey(provider,threadId));}};
}
