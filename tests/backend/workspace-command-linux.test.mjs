import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {createResourceWorkspace} from '../../backend/main/workspace/resource-workspace.mjs';
import {workspaceProbeCommand} from '../../desktop/platform/terminal-service/workspace-probe.mjs';
import {workspaceCommand} from '../../desktop/platform/terminal-service/workspace-command.mjs';
import {createWorkspaceTerminalAuthorization} from '../../backend/main/compute/workspace-terminal-authorization.mjs';

const wsl = process.env.STUDIO_WORKSPACE_TEST_WSL;
const linux = process.platform === 'linux' || wsl;
function shell(command, ...args) {
 const prefix=wsl?['-d',wsl,'--exec','/bin/sh']:[];
 return execFileSync(wsl?'wsl.exe':'/bin/sh',[...prefix,'-c',command,'aimatterlab-fixture',...args],{encoding:'utf8',timeout:20000,windowsHide:true});
}

function serviceDiscoveryFixture(t, ready=false){
 const home=shell('mktemp -d /tmp/aimatterlab-discovery-test.XXXXXXXX').trim();
 assert.match(home,/^\/tmp\/aimatterlab-discovery-test\.[A-Za-z0-9]+$/);
 const workspace=home+'/AIMatterLab',parent=home+'/.local/state/gpu-sampling-studio/ssh-services';
 t.after(()=>shell('case "$1" in /tmp/aimatterlab-discovery-test.*) chmod u+rwx -- "$1/.local" 2>/dev/null || :; rm -r -- "$1" ;; esac',home));
 if(ready)shell('mkdir -m 700 -p -- "$1/workfile" "$1/software"',workspace);
 const runProbe=(request)=>{
  const command=workspaceProbeCommand(request,'desktop-profile');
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

test('real Linux SSH discovery recognizes zero, one, and two old service layouts before workspace setup', {skip:!linux}, t=>{
 const {probe,seed}=serviceDiscoveryFixture(t);
 assert.equal(probe().service.status,'new');
 seed('old-profile');
 assert.deepEqual(probe().service,{status:'unknown',reason:'unbound_offline'});
 seed('desktop-profile');
 assert.deepEqual(probe().service,{status:'ambiguous'});
});

test('real Linux SSH discovery separates a missing namespace from an inaccessible ancestor', {skip:!linux}, t=>{
 const {home,probe}=serviceDiscoveryFixture(t);
 assert.equal(probe().service.status,'new');
 assert.notEqual(shell('id -u').trim(),'0','POSIX denial fixture must not run as root');
 shell('mkdir -m 000 -- "$1/.local"',home);
 assert.deepEqual(probe().service,{status:'unknown',reason:'layout_unverified'});
});

test('real Linux SSH discovery can verify the recorded original independently of unrelated namespaces', {skip:!linux}, t=>{
 const {parent,probe,seed}=serviceDiscoveryFixture(t,true);
 const original=seed('desktop-profile',true);
 assert.deepEqual(probe().service,{status:'offline',namespace:original.namespace,root:original.root});
 seed('second-bound-profile',true);
 assert.deepEqual(probe().service,{status:'ambiguous'});
 assert.deepEqual(probe(original).service,{status:'offline',namespace:original.namespace,root:original.root});
 shell('mkdir -m 700 -- "$1/unrelated"',parent);
 assert.deepEqual(probe().service,{status:'unknown',reason:'receipt_unverified'});
 assert.deepEqual(probe(original).service,{status:'offline',namespace:original.namespace,root:original.root});
 assert.equal(probe({...original,identity:{...original.identity,machineId:'other-machine'}}).service.status,'unknown');
 assert.equal(probe({...original,root:parent+'/different'}).service.status,'unknown');
 shell('mv -- "$1/worker.sqlite" "$1/missing-database"',original.root);
 assert.equal(probe(original).service.status,'unknown');
});

test('real Linux discovery restores a historical service namespace only after workspace confirmation', {skip:!linux}, async t=>{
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
 const original=seed(target.profileId,true);
 const {account,...hostIdentity}=original.identity;
 const profile={id:target.profileId,version:1,kind:'ssh',host:'fixture.invalid',username:account,port:22};
 let registration=null;
 const probes=[];
 const workspace=createResourceWorkspace({
  catalog,profiles:{read:()=>profile},current:()=>null,resource:{capture:()=>1,assertCurrent(){}},
  registration:{read:()=>registration?{status:'configured',registration}:{status:'unconfigured'}},
  connections:{workspace(request,guard){guard();probes.push(request);return runProbe(request);}},
 });
 const defaultId=()=>catalog.get('resource-workspace-default',target.profileId)?.workspaceId;
 const confirm=async()=>{const preview=await workspace.preview(target);assert.equal(preview.status,'confirmation_required');return workspace.confirm({...target,confirmationId:preview.confirmationId});};
 const first=await confirm();
 shell('mv -- "$1" "$2/original-held"',original.root,home);
 const peer=seed('other-desktop',true);
 const drifted=await confirm();
 assert.notEqual(drifted.workspaceId,first.workspaceId);
 assert.equal(defaultId(),drifted.workspaceId);
 shell('mv -- "$1/original-held" "$2"',home,original.root);
 assert.equal(probe().service.status,'ambiguous');
 const remoteDigests=()=>shell('sha256sum "$1"/worker.sqlite "$1"/ssh-service.json "$2"/worker.sqlite "$2"/ssh-service.json',original.root,peer.root);
 const unchangedRemote=remoteDigests(),before=rows();
 registration={profileId:profile.id,configuredAtProfileVersion:profile.version,hostIdentity,root:original.root,
  runtime:original.root+'/runtimes/'+original.runtimeId,runtimeId:original.runtimeId,port:original.port};
 probes.length=0;
 const review=await workspace.preview(target);
 assert.equal(review.status,'confirmation_required');
 assert.equal(review.serviceDiscovery,'offline');
 assert.equal(review.existingServiceRoot,original.root);
 assert.equal(probes.some(call=>call.expectedService?.root===original.root),true);
 assert.equal(defaultId(),drifted.workspaceId);
 workspace.cancel({...target,confirmationId:review.confirmationId});
 assert.deepEqual(rows(),before);
 assert(probes.every(call=>call.mode==='preview'));
 const accepted=await confirm();
 assert.equal(accepted.workspaceId,first.workspaceId);
 const expected=structuredClone(before);
 expected['resource-workspace-default'][target.profileId]={workspaceId:first.workspaceId};
 assert.deepEqual(rows(),expected);
 const handoff=await workspace.forService(target,()=>{});
 assert.equal(handoff.workspaceId,first.workspaceId);
 assert.deepEqual(handoff.serviceObservation,{status:'offline',namespace:original.namespace,root:original.root});
 assert.equal(remoteDigests(),unchangedRemote);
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
 assert.deepEqual(probe.decode(output).service,{status:'offline',namespace:original.namespace,root:original.root});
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
