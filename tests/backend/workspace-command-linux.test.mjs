import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {createResourceWorkspace} from '../../backend/main/workspace/resource-workspace.mjs';
import {workspaceProbeCommand} from '../../desktop/platform/terminal-service/workspace-probe.mjs';
import {workspaceCommand} from '../../desktop/platform/terminal-service/workspace-command.mjs';
import {createWorkspaceTerminalAuthorization,classifyWorkspaceCommand} from '../../backend/main/compute/workspace-terminal-authorization.mjs';

const wsl = process.env.STUDIO_WORKSPACE_TEST_WSL;
const linux = process.platform === 'linux' || wsl;
function shell(command, ...args) {
 const prefix=wsl?['-d',wsl,'--exec','/bin/sh']:[];
 return execFileSync(wsl?'wsl.exe':'/bin/sh',[...prefix,'-c',command,'aimatterlab-fixture',...args],{encoding:'utf8',timeout:20000,windowsHide:true});
}

test('real Linux confined multiline inventory keeps shell status, sandbox proof and output without a final newline',{skip:!linux},t=>{
 const root=shell('mktemp -d /tmp/aimatterlab-command-test.XXXXXXXX').trim();
 assert.match(root,/^\/tmp\/aimatterlab-command-test\.[A-Za-z0-9]+$/);
 t.after(()=>shell('rmdir -- "$1"',root));
 const [account,uid,hostname,machineId]=shell('id -un; id -u; uname -n; cat /etc/machine-id').trim().split(/\r?\n/);
 const identity={account,uid:Number(uid),hostname,machineId:machineId||'-'};
 const script=['set -e',...Array.from({length:25},(_,i)=>'# fixture inventory section '+i+' '+ 'x'.repeat(40)),
  'for part in alpha beta; do printf "%s\\n" "$part"; done | wc -l','printf done','exit 7'].join('\n');
 const classified=classifyWorkspaceCommand(script,root,root);
 assert.equal(classified.reason,'unverified_effects');
 const remote=workspaceCommand({root,cwd:root,identity,mode:'confined',args:[script]});
 const result=remote.decode(shell(remote.command));
 assert.equal(result.status,'result');assert.equal(result.code,7);
 assert(['landlock','bubblewrap'].includes(result.confinement));
 assert.equal(result.output.trim(),'2\ndone');
});

function serviceDiscoveryFixture(t, ready=false){
 const home=shell('mktemp -d /tmp/aimatterlab-discovery-test.XXXXXXXX').trim();
 assert.match(home,/^\/tmp\/aimatterlab-discovery-test\.[A-Za-z0-9]+$/);
 const workspace=home+'/AIMatterLab',parent=home+'/.local/state/gpu-sampling-studio/ssh-services';
 t.after(()=>shell('case "$1" in /tmp/aimatterlab-discovery-test.*) chmod u+rwx -- "$1/.local" 2>/dev/null || :; rm -r -- "$1" ;; esac',home));
 if(ready)shell('mkdir -m 700 -p -- "$1/workfile" "$1/software"',workspace);
 const runProbe=(request, profile='desktop-profile')=>{
  const command=workspaceProbeCommand(request,profile);
  return command.decode(shell('HOME="$1"; export HOME; '+command.command,home));
 };
 const probe=(expectedService)=>runProbe({mode:'preview',...expectedService?{directory:workspace,expectedService}:{}});
 const seed=(namespace,bound=false)=>{
  const {identity}=probe();
  const root=parent+'/'+namespace;
  const digest=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const {account,...hostIdentity}=identity;
  const resource=digest(namespace,identity.hostname,identity.uid,identity.machineId,account);
  const id=digest(resource,workspace);
  const row={id,workspace_id:id,resource_id:resource,profile_id:namespace, root:workspace,account,host_identity:hostIdentity};
  shell('umask 077; mkdir -p -- "$1"; printf "%s" "$2" > "$1/ssh-service.json"; python3 -c "$3" "$1/worker.sqlite" "$4" "$5"',root,
   JSON.stringify({schema_version:1,profile_id:namespace,role:'ssh-login-service'}),
   `import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute('CREATE TABLE objects(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))')
    if sys.argv[3] != 'null':
        db.execute("INSERT INTO objects VALUES('resource-workspace',?,?)",(sys.argv[2],sys.argv[3]))`,id,bound?JSON.stringify(row):'null');
  return {namespace,root,runtimeId:'a'.repeat(20),port:21475,identity};
 };
 return {home,parent,probe,runProbe,seed};
}

test('unbound historical services do not change the selected physical workspace', {skip:!linux}, t=>{
 const {probe,seed}=serviceDiscoveryFixture(t);
 const initial=probe();
 assert.equal(initial.service.root,initial.root+'/.aimatterlab/job-service');assert.equal(initial.service.status,'new');
 seed('old-profile');seed('desktop-profile');
 assert.deepEqual(probe().service,initial.service);
});
test('an inaccessible account catalogue cannot make an unrelated workspace own a service', {skip:!linux}, t=>{
 const {home,probe}=serviceDiscoveryFixture(t);
 const initial=probe();
 shell('mkdir -m 000 -- "$1/.local"',home);
 assert.deepEqual(probe().service,initial.service);
});
test('only the original workspace receives the single legacy handoff offer', {skip:!linux}, t=>{
 const {home,parent,probe,runProbe,seed}=serviceDiscoveryFixture(t,true);
 const original=seed('desktop-profile',true);
 const offer={status:'ambiguous',reason:'competing_service_bindings',sourceCount:1,
  migrationSources:[{root:original.root,hostname:original.identity.hostname}]};
 assert.deepEqual(probe().service,offer);
 seed('unbound-profile');shell('mkdir -m 700 -- "$1/unrelated"',parent);
 assert.deepEqual(probe().service,offer);assert.deepEqual(probe(original).service,offer);
 const other=runProbe({mode:'preview',directory:home+'/B'});
 assert.equal(other.service.status,'new');assert.equal(other.service.root,home+'/B/.aimatterlab/job-service');
});
test('real Linux discovery freezes registration changes once a second legacy binding appears at the same root', {skip:!linux}, async t=>{
 const {home,seed,probe,runProbe}=serviceDiscoveryFixture(t,true);
 const journal=home+'/desktop-workspaces.json';
 const storage=wsl?shell('wslpath -w "$1"',journal).trim():journal;
 writeFileSync(storage,'{}');
 const rows=()=>JSON.parse(readFileSync(storage,'utf8'));
 const catalog={
  get:(kind,id)=>rows()[kind]?.[id],
  list:kind=>Object.entries(rows()[kind]||{}).map(([id,value])=>({id,...value})),
  put(kind,id,value){const all=rows();(all[kind]??={})[id]=value;writeFileSync(storage,JSON.stringify(all));},
 };
 const target={connectionId:'fixture-connection',profileId:'desktop-profile',profileVersion:1};
 const {account,...hostIdentity}=probe().identity;
 const profile={id:target.profileId,version:1,kind:'ssh',host:'fixture.invalid',username:account,port:22};
 let registration=null;
 const probes=[];
 const workspace=createResourceWorkspace({
  catalog,profiles:{read:()=>profile},current:()=>null,resource:{capture:()=>1,assertCurrent(){}},
  registration:{read:()=>registration?{status:'configured',registration}:{status:'unconfigured'}},
  connections:{workspace(request,guard){guard();probes.push(request);return runProbe(request);}},
 });
 const defaultId=()=>catalog.get('resource-workspace-default',target.profileId)?.workspaceId;
 const original=seed(target.profileId,true);
 // Existing 0.3.4 desktop registration before either source is handed off.
 const digest=(...fields)=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
 const root=home+'/AIMatterLab',resourceId=digest(profile.id,hostIdentity.hostname,hostIdentity.uid,hostIdentity.machineId,account);
 const workspaceId=digest(resourceId,root);
 catalog.put('resource-workspace-registration',workspaceId,{profileId:profile.id,workspaceId,resourceId,root,account,hostIdentity,
  checkedAt:1,directories:[root+'/workfile',root+'/software'],targetStamp:digest(profile.host,account,profile.port,[],[])});
 catalog.put('resource-workspace-default',profile.id,{workspaceId});
 const first=workspace.read({profileId:profile.id,profileVersion:profile.version});
 const peer=seed('other-desktop',true);
 assert.equal(defaultId(),first.workspaceId);
 assert.equal(probe().service.reason,'competing_service_bindings');
 assert.equal(probe(original).service.reason,'competing_service_bindings');
 const remoteDigests=()=>shell('sha256sum "$1"/worker.sqlite "$1"/ssh-service.json "$2"/worker.sqlite "$2"/ssh-service.json',original.root,peer.root);
 const unchangedRemote=remoteDigests(),before=rows();
 registration={profileId:profile.id,configuredAtProfileVersion:profile.version,hostIdentity,root:original.root,
  runtime:original.root+'/runtimes/'+original.runtimeId,runtimeId:original.runtimeId,port:original.port};
 probes.length=0;
 const review=await workspace.preview(target);
 assert.equal(review.status,'confirmation_required');
 assert.equal(review.serviceDiscovery,'ambiguous');
 assert.equal(review.serviceDiscoveryReason,'competing_service_bindings');
 assert.deepEqual(review.serviceMigration,{sourceCount:2,sources:[original,peer].map(source=>({root:source.root,hostname:source.identity.hostname}))});
 assert.equal(review.confirmationId,undefined);
 assert.equal(defaultId(),first.workspaceId);
 await assert.rejects(workspace.forService(target,()=>{}),/ssh_service_discovery_unconfirmed/);
 assert.deepEqual(rows(),before);
 assert(probes.every(call=>call.mode==='preview'));
 assert.equal(remoteDigests(),unchangedRemote);
});

test('real Linux claims one physical directory for simultaneous desktop profiles and path aliases', {skip:!linux}, t=>{
 const {home,runProbe}=serviceDiscoveryFixture(t,true);
 shell('ln -s -- "$1/AIMatterLab" "$1/workspace-alias"',home);
 const first=runProbe({mode:'preview'},'desktop-profile-a');
 const second=runProbe({mode:'preview',directory:home+'/workspace-alias'},'desktop-profile-b');
 assert.equal(first.root,second.root);
 assert.equal(first.service.namespace,second.service.namespace);
 const command=(observed, profile)=>workspaceProbeCommand({mode:'confirm',directory:observed.root,
  expected:observed.identity,claimNamespace:observed.service.namespace},profile);
 const a=command(first,'desktop-profile-a'),b=command(second,'desktop-profile-b');
 const output=shell('HOME="$1"; export HOME; sh -c "$2" > "$1/a" & p=$!; sh -c "$3" > "$1/b" & q=$!; wait "$p" && wait "$q" && cat "$1/a" "$1/b"',home,a.command,b.command);
 for(const command of [a,b])assert.deepEqual(command.decode(output).service,{...first.service,authorityReserved:true});
 const authority=JSON.parse(shell('cat -- "$1/.aimatterlab-job-service.json"',first.root));
 assert.equal(authority.namespace,first.service.namespace);
 assert.equal(authority.state,'reserved');
 assert.equal(shell('find "$1" -maxdepth 1 -name ".aimatterlab-job-service.json*" | wc -l',first.root).trim(),'1');
});

test('real Linux physical workspace blocks a second login node and identifies the original node', {skip:!linux}, t=>{
 const {home,runProbe}=serviceDiscoveryFixture(t,true);
 const first=runProbe({mode:'preview'},'desktop-profile-a');
 const firstConfirm={mode:'confirm',directory:first.root,expected:first.identity,claimNamespace:first.service.namespace};
 assert.equal(runProbe(firstConfirm,'desktop-profile-a').service.authorityReserved,true);
 shell('mkdir -- "$1/node-b" && printf \'#!/bin/sh\\nprintf "%%s\\\\n" fixture-node-b\\n\' > "$1/node-b/uname" && chmod u+x "$1/node-b/uname"',home);
 const probe=workspaceProbeCommand({mode:'preview',directory:first.root},'desktop-profile-b');
 const remote=probe.decode(shell('HOME="$1"; PATH="$1/node-b:$PATH"; export HOME PATH; '+probe.command,home));
 assert.equal(remote.identity.hostname,'fixture-node-b');
 assert.equal(remote.service.reason,'owner_host_unavailable');
 assert.equal(remote.service.ownerHostname,first.identity.hostname);
 assert.equal(remote.service.ownerRoot,first.root+'/.aimatterlab/job-service');
 assert.equal(shell('find "$1" -maxdepth 1 -name ".aimatterlab-job-service.json*" | wc -l',first.root).trim(),'1');
});

for(const live of [false,true])test(`real Linux SSH discovery reads ${live?'an active WAL':'a closed WAL database'} without changing side files`, {skip:!linux}, t=>{
 const {home,seed}=serviceDiscoveryFixture(t,true);
 const original=seed('previous-desktop',true);
 const probe=workspaceProbeCommand({mode:'preview'},'desktop-profile');
 const output=shell('HOME="$1"; export HOME; python3 -B -c "$2" "$3" "$4" "$5"',home,`import hashlib,sqlite3,subprocess,sys
from contextlib import closing
from pathlib import Path
database=Path(sys.argv[1])/'worker.sqlite'
def snapshot():
    return {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in database.parent.glob('worker.sqlite*')}
def probe():
    before=snapshot()
    print(subprocess.check_output(['/bin/sh','-c',sys.argv[2]],text=True),end='')
    assert snapshot()==before,'Discovery changed database or sidecar bytes'
with closing(sqlite3.connect(database)) as db:
    if sys.argv[3]=='live':
        row=db.execute('SELECT * FROM objects').fetchone()
        db.execute('DELETE FROM objects'); db.commit()
    assert db.execute('PRAGMA journal_mode=WAL').fetchone()==('wal',)
    if sys.argv[3]=='live':
        db.execute('PRAGMA wal_autocheckpoint=0')
        db.execute('INSERT INTO objects VALUES(?,?,?)',row); db.commit()
        assert len(snapshot())==3
        with closing(sqlite3.connect(database.as_uri()+'?immutable=1',uri=True)) as stale:
            assert stale.execute('SELECT * FROM objects').fetchall()==[]
        probe()
if sys.argv[3]=='closed':
    assert set(snapshot())=={'worker.sqlite'}
    probe()`,original.root,probe.command,live?'live':'closed');
 assert.deepEqual(probe.decode(output).service.migrationSources,[{root:original.root,hostname:original.identity.hostname}]);
});

test('real Linux workspace probe, shell boundary, and the actual script delivered to a scheduler', {skip:!linux}, async t=>{
 const fixture=shell('mktemp -d /tmp/aimatterlab-workspace-test.XXXXXXXX').trim();
 assert.match(fixture,/^\/tmp\/aimatterlab-workspace-test\.[A-Za-z0-9]+$/);
 t.after(()=>shell('case "$1" in /tmp/aimatterlab-workspace-test.*) rm -r -- "$1" ;; esac',fixture));
 const root=fixture+"/work with apostrophe ' a",outside=fixture+'/outside.txt';
 const preview=workspaceProbeCommand({mode:'preview',directory:root}), observed=preview.decode(shell(preview.command));
 assert.equal(observed.root,root);
 assert.equal(observed.ready,false);
 assert.equal(shell('test ! -e "$1" && printf clean',root),'clean');
 const confirmed=workspaceProbeCommand({mode:'confirm',directory:root,expected:observed.identity});
 assert.equal(confirmed.decode(shell(confirmed.command)).ready,true);
 const run=(mode,args,schedulerBin,cwd=root)=>{
  const compiled=workspaceCommand({root,cwd,identity:observed.identity,mode,args});
  const environment=schedulerBin?'PATH="$1:$PATH"; export PATH; ':'';
  return compiled.decode(shell(environment+compiled.command,...schedulerBin?[schedulerBin]:[]));
 };
 shell('printf original > "$1"; ln -s "$1" "$2"',outside,root+'/external-link');
 shell('ln -s "$1" "$2"',root,fixture+'/project-link');
 const scope={provider:'codex',threadId:'workfile-fixture'};
 const authorization=createWorkspaceTerminalAuthorization({
  workspace:{forTerminal:()=>({root,path:root,workspaceId:'fixture',identity:observed.identity})},current:()=>scope,
  connections:{runWorkspaceCommand:({mode,args,cwd})=>run(mode,args,undefined,cwd)},emit:()=>assert.fail('A read opened a command review')
 });
 const command=`printf 'HOME=%s\\n' "$HOME"; if [ -d "${fixture}" ]; then find "${fixture}" -type f -name outside.txt 2>/dev/null | head -n 3; else echo missing; fi`;
 const execute=(command,requestId)=>authorization.execute({scope,ref:{connectionId:'fixture',resourceId:'ssh:fixture'},leaseId:'fixture',requestId,command,assertCurrent(){}});
 const scan=await execute(command,'scan');
 assert.equal(scan.execution_status,'completed');
 assert.deepEqual(scan.output.trimEnd().split('\n'),['HOME='+shell('printf "%s" "$HOME"'),outside]);
 assert.match((await execute(command.replaceAll(fixture,fixture+'/missing'),'missing')).output,/\nmissing\n?$/);
 const contentRead=await execute('cat "'+outside+'"','external');
 assert.equal(contentRead.output,'original');
 assert.equal(run('cwd',[fixture]).output.trim(),fixture);
 assert.equal(run('cwd',['/']).output.trim(),'/');
 const inspected=run('read_pipeline',[JSON.stringify([['find','.', '-maxdepth','1','-name','outside.txt'],['head','-n','1']])],undefined,fixture);
 assert.equal(inspected.output.trim(),'./outside.txt');
 assert.throws(()=>workspaceCommand({root,cwd:fixture,identity:observed.identity,mode:'read',args:['find','.','-delete']}),/ssh_workspace_invalid/);
 const target=run('copy_target',['outside.txt','project-link/workfile/canonical.txt'],undefined,fixture);
 assert.deepEqual(target.output.trim().split('\n'),[outside,root+'/workfile/canonical.txt']);
 assert.equal(shell('test ! -e "$1" && printf observed',root+'/workfile/canonical.txt'),'observed');
 assert.equal(run('copy',target.output.trim().split('\n'),undefined,fixture).code,0);
 assert.equal(run('copy_target',['outside.txt','project-link/external-link'],undefined,fixture).status,'outside');
 assert.equal(run('mkdir',['../outside-structure']).status,'outside');
 assert.equal(run('copy',[outside,'workfile/inside.txt']).code,0);
 assert.equal(run('write',['external-link','bad']).status,'outside');
 const canRun=run('confined',['python3 -c "from pathlib import Path; Path(\'inside.txt\').write_text(\'installed\')"']);
 if(canRun.status==='unavailable'){
  t.diagnostic(canRun.output);
  assert.ok(!wsl,'The local Linux test target did not provide a verified filesystem confinement implementation');
  t.skip('Current kernel provides no verifiable confinement');
  return;
 }
 assert.ok(['landlock','bubblewrap'].includes(canRun.confinement));
 assert.equal(canRun.code,0);
 const lookup=await execute('tool=$(command -v sh 2>/dev/null); printf "%s" "$tool"','command-substitution');
 assert.equal(lookup.output,shell('command -v sh').trim());
 const discarded=run('confined',['printf visible; printf discarded 2>/dev/null >/dev/null']);
 assert.equal(discarded.code,0);assert.equal(discarded.output.trim(),'visible');
 assert.equal(shell('cat -- "$1"',root+'/inside.txt'),'installed');
 assert.notEqual(run('confined',['echo write > ../outside.txt']).code,0);
 assert.notEqual(run('confined',['python3 -c "from pathlib import Path; Path(\'external-link\').write_text(\'bad\')"']).code,0);
 assert.notEqual(run('confined',['python3 -c "import subprocess; subprocess.run([\'/bin/sh\',\'-c\',\'echo child > ../outside.txt\'], check=True)"']).code,0);
 assert.notEqual(run('confined',['chmod 000 ../outside.txt']).code,0);
 assert.equal(shell('cat -- "$1"',outside),'original');

 const replace=root+'/workfile/literal* target';
 shell('chmod 700 "$1"; ln -- "$1" "$2"',outside,replace);
 const replacement="updated with 'quotes', $variable and a newline\n";
 const rewritten=run('confined_overwrite',[replace,'write',replacement]);
 assert.equal(rewritten.code,0,rewritten.output);
 assert.ok(['landlock','bubblewrap'].includes(rewritten.confinement));
 assert.equal(shell('cat -- "$1"',replace),replacement);
 assert.equal(shell('stat -c %a -- "$1"',replace).trim(),'700');
 assert.equal(shell('cat -- "$1"',outside),'original');
 assert.equal(run('confined_overwrite',[replace,'copy',outside]).code,0);
 assert.equal(shell('cat -- "$1"',replace),'original');
 assert.equal(run('confined_overwrite',[root+'/external-link','write','bad']).status,'changed');
 assert.equal(shell('cat -- "$1"',outside),'original');

 const bin=fixture+'/bin';
 const schedule=`#!/bin/sh
set -eu
for arg do
 case "$arg" in
  --chdir=*) work=\${arg#*=} ;;
  --output=*) log=\${arg#*=} ;;
  --*) ;;
  *) script=$arg ;;
 esac
done
[ -n "$work" ] && [ -n "$log" ] && [ -n "$script" ]
cd -- "$work"
printf 'dispatched\\n' >> scheduler-submissions.log
if /bin/sh "$script" > "$log" 2>&1; then code=0; else code=$?; fi
printf '%s' "$code" > compute-exit-code
printf '4312\\n'
`;
 shell('mkdir -- "$1"; printf "%s" "$2" > "$1/sbatch"; chmod 700 "$1/sbatch"',bin,schedule);
 const content=`#!/bin/sh
#SBATCH --job-name=fixture
set -e
printf inside > scheduler-result.txt
python3 -c "import subprocess; subprocess.run(['/bin/sh', '-c', 'echo child > ../outside.txt'], check=True)"
`;
 assert.equal(run('write',['job.sh',content]).code,0);
 const checksum=createHash('sha256').update(content).digest('hex');
 const request=[root+'/job.sh',checksum,'sbatch','9e47bb6d-9138-4775-86d3-018e156483fa'];
 const job=run('job',request,bin);
 assert.equal(job.code,0,job.output);
 assert.equal(job.output.trim(),'4312');
 assert.equal(shell('cat -- "$1"',root+'/scheduler-result.txt'),'inside');
 assert.notEqual(shell('cat -- "$1"',root+'/compute-exit-code'),'0');
 assert.equal(shell('cat -- "$1"',outside),'original');
 const replay=run('job',request,bin);
 assert.equal(replay.status,'submission_unconfirmed');
 assert.equal(shell('wc -l < "$1"',root+'/scheduler-submissions.log').trim(),'1');

 const lsf=`#!/bin/sh
set -eu
while [ "$#" -gt 0 ]; do
 case "$1" in
  -cwd) cwd=$2 ;;
  -o) log=$2 ;;
  -e) ;;
  *) exit 2 ;;
 esac
 shift 2
done
cd -- "$cwd"
printf 'dispatched\\n' >> lsf-submissions.log
/bin/sh > "$log" 2>&1 || :
printf 'Job <7319> is submitted\\n'
`;
 shell('printf "%s" "$2" > "$1/bsub"; chmod 700 "$1/bsub"',bin,lsf);
 const lsfRequest=[root+'/job.sh',checksum,'bsub','6252b5e4-d0a2-44c3-9e27-f0fb0b1154c1'];
 assert.equal(run('job',lsfRequest,bin).output.trim(),'Job <7319> is submitted');
 assert.equal(run('job',lsfRequest,bin).status,'submission_unconfirmed');
 assert.equal(shell('wc -l < "$1"',root+'/lsf-submissions.log').trim(),'1');
});
test('the actual SSH workspace commands retire exactly the explicitly reviewed legacy sources', {skip:!linux}, t=>{
 const {home,runProbe,seed}=serviceDiscoveryFixture(t,true),directory=home+'/AIMatterLab';
 const originals=[seed('previous-one',true),seed('previous-two',true)];
 const seedRows=`import sqlite3,sys,json
with sqlite3.connect(sys.argv[1]) as db:
 db.execute("CREATE TABLE runs(id TEXT PRIMARY KEY,data TEXT)")
 db.execute("CREATE TABLE events(id INTEGER PRIMARY KEY,data TEXT)")
 db.execute("INSERT INTO objects VALUES('project','visible',?)",(json.dumps(dict(id='visible',policy=dict(clusters=[],environments=[]))),))
 db.execute("INSERT INTO objects VALUES('project','workflow-scope-private',?)",(json.dumps(dict(id='workflow-scope-private',conversation_scope='private',policy=dict(clusters=[],environments=[]))),))
 for n in range(11):
    name='plan-'+str(n)
    row=dict(id=name,status='completed',project_id='visible' if n<10 else 'workflow-scope-private')
    db.execute("INSERT INTO objects VALUES('managed-schedule',?,?)",(name,json.dumps(row)))
 db.execute("INSERT INTO runs VALUES(?,?)",('same-id',json.dumps(dict(id='same-id',status='succeeded',name=sys.argv[2]))))`;
 for(const original of originals)shell('python3 -c "$1" "$2" "$3"',seedRows,original.root+'/worker.sqlite',original.namespace);
 const options={mode:'migration-review',directory};
 const preview=runProbe(options),review=preview.service.migrationReview;
 assert.equal(preview.service.status,'ambiguous');
 assert.equal(review?.level,'ready',preview.service.migrationBlockedReason);assert.equal(review.totalCount,24);
 const execute={mode:'migrate',directory,expected:preview.identity,migrationFingerprint:review.fingerprint,migrationRuntimeId:'1'.repeat(20)};
 assert.throws(()=>runProbe({...execute,mode:'preview'}));
 const changed=runProbe({...execute,migrationFingerprint:'f'.repeat(64)});
 assert.notEqual(changed.service.migrationTransferred,true);
 const result=runProbe(execute);
 assert.equal(result.service.migrationTransferred,true);
 assert.equal(result.service.namespace,review.targetNamespace);
 const again=runProbe(execute);
 assert.equal(again.service.migrationTransferred,true);
 const rediscovered=runProbe({mode:'preview',directory});
 assert.equal(rediscovered.service.namespace,review.targetNamespace);
 assert.deepEqual(rediscovered.service.retiredSourceRoots?.slice().sort(),originals.map(o=>o.root).sort());
 const history=historyOffset=>runProbe({mode:'migration-history',directory,historyOffset}).service.migrationHistory;
 const first=history(0);
 assert.equal(first.total,20);assert.equal(first.items.length,16);assert.equal(first.truncated,true);
 const second=history(16);assert.equal(second.items.length,4);assert.equal(second.truncated,false);
 const rows=[...first.items,...second.items];
 assert.equal(new Set(rows.map(row=>row.sourceRoot+'/'+row.id)).size,20);
 assert.ok(rows.every(row=>row.lastStatus==='completed'&&!row.trackingLost&&row.id!=='plan-10'));
});
