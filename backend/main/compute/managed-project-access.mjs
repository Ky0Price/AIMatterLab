import {randomUUID} from 'node:crypto';

// Only trusted desktop settings change these SSH terminal permissions. Worker project policies still govern jobs.
const kind='managed-project-terminal-access';
const id=(projectId,profileId)=>JSON.stringify([projectId,profileId]);
export function managedProjectAccess({catalog}) {
  function includes(projectId,resource) {
    if(!projectId||!resource?.targetFingerprint)return false;
    const saved=catalog.get(kind,id(projectId,resource.profileId));
    return saved?.target===resource.targetFingerprint&&saved.allowed!==false;
  }
  function terminalDecision(scope,resource) {
    const saved=scope.projectId&&catalog.get(kind,id(scope.projectId,resource.profileId));
    if(saved&&saved.target===resource.targetFingerprint)return saved.allowed===false?'denied':true;
    // Publication and the human's resource choice can open an ordinary chat's
    // channel. The resource controller tracks which live channel already exists.
    return !scope.taskId;
  }
  function set(projectId,resource,allowed) {
    if(typeof projectId!=='string'||!projectId.trim()||projectId.length>512||/[\x00-\x1f]/.test(projectId)||
      resource?.kind!=='ssh'||!resource.targetFingerprint||typeof allowed!=='boolean')throw Error('invalid_project_resource_access');
    const key=id(projectId,resource.profileId);
    catalog.put(kind,key,{projectId,profileId:resource.profileId,target:resource.targetFingerprint,allowed,revision:randomUUID()});
    return {allowed};
  }
  function terminalRevision(scope,resource) {
    if(!scope.projectId||resource.kind!=='ssh')return 0;
    // Read the committed decision's revision so another connection's revoke and re-grant also fences pending work.
    return catalog.get(kind,id(scope.projectId,resource.profileId))?.revision??0;
  }
  function display(read) {
    const matching=resource=>resource.targetFingerprint?read(resource.profileId)
      .filter(entry=>entry.profileId===resource.profileId&&entry.target===resource.targetFingerprint):[];
    return {
      projects:resource=>matching(resource).filter(entry=>entry.allowed!==false).map(entry=>entry.projectId),
      decisions:resource=>matching(resource).map(entry=>({projectId:entry.projectId,allowed:entry.allowed!==false})),
    };
  }
  function displaySnapshot() {
    // Limit the read to one synchronous UI projection. Authorization still reads the current row.
    let byProfile;
    return display(profileId=>{
      byProfile??=Map.groupBy(catalog.list(kind),entry=>entry.profileId);
      return byProfile.get(profileId)??[];
    });
  }
  return {includes,set,terminalDecision,terminalRevision,...display(()=>catalog.list(kind)),displaySnapshot};
}
