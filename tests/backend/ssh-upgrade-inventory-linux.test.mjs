import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {upgradeInventoryCommand} from '../../desktop/platform/terminal-service/upgrade-inventory-probe.mjs';

const wsl=process.env.STUDIO_WORKSPACE_TEST_WSL;
function shell(command,...args){
 const prefix=wsl?['-d',wsl,'--exec','/bin/sh']:[];
 return execFileSync(wsl?'wsl.exe':'/bin/sh',[...prefix,'-c',command,'inventory-fixture',...args],
  {encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']}).trim();
}

for(const physical of [false,true])test('read-only offline upgrade inventory verifies '+(physical?'workspace-local ownership':'legacy ownership'),{skip:process.platform!=='linux'&&!wsl},t=>{
 const home=shell('mktemp -d /tmp/aimlab-inventory.XXXXXXXX');
 assert.match(home,/^\/tmp\/aimlab-inventory\.[a-zA-Z0-9]+$/);
 t.after(()=>shell('case "$1" in /tmp/aimlab-inventory.*) rm -r -- "$1" ;; esac',home));
 const runtimeId='a'.repeat(20);
 const root=home+(physical?'/work/.aimatterlab/job-service':'/.local/state/gpu-sampling-studio/ssh-services/example');
 const seed=`import json,os,socket,sqlite3,sys
from pathlib import Path
root=Path(sys.argv[1]); runtime=root/'runtimes'/sys.argv[2];runtime.mkdir(parents=True,exist_ok=True)
(root/'ssh-service.json').write_text(json.dumps(dict(schema_version=1,role='ssh-login-service',profile_id='example')))
if root.name=='job-service':
    import pwd
    owner=root.parent.parent/'.aimatterlab-job-service.json'
    identity=dict(account=pwd.getpwuid(os.getuid()).pw_name,uid=os.getuid(),hostname=socket.gethostname(),machineId=Path('/etc/machine-id').read_text().strip())
    owner.write_text(json.dumps(dict(schema=1,state='registered',namespace='example',service_root=str(root),identity=identity)))
    owner.chmod(0o600)
db=sqlite3.connect(root/'worker.sqlite')
db.execute('PRAGMA journal_mode=WAL')
db.execute('CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY,data TEXT)')
db.execute('CREATE TABLE IF NOT EXISTS objects (kind TEXT,id TEXT,data TEXT)')
db.execute("DELETE FROM objects WHERE kind='project'")
for project in [dict(id='fixture-project'),dict(id='private-conversation',conversation_scope='owned-chat')]:
    db.execute('INSERT INTO objects VALUES(?,?,?)',('project',project['id'],json.dumps(project)))
row=dict(id='original',status=sys.argv[3],project_id='fixture-project',name='Fixture job')
if sys.argv[4]=='lost':row['tracking_schema']=42
for item in [row,{**row,'id':'private-run','project_id':'private-conversation','name':'Private task'}]:
    db.execute('INSERT OR REPLACE INTO runs VALUES(?,?)',(item['id'],json.dumps(item)))
db.commit();db.close()
print(json.dumps(dict(uid=os.getuid(),hostname=socket.gethostname(),machineId=Path('/etc/machine-id').read_text().strip())))`;
 for(const [status,contract,active,lost] of [['succeeded','known',0,0],['running','known',1,0],['running','lost',1,1]]){
  const hostIdentity=JSON.parse(shell('python3 -c "$1" "$2" "$3" "$4" "$5"',seed,root,runtimeId,status,contract));
  const source={root,runtimeId,port:21001,hostIdentity};
  const before=shell('sha256sum -- "$1/worker.sqlite"',root);
  const probe=upgradeInventoryCommand(source);
  const result=probe.decode(shell('export HOME="$1"; /bin/sh -c "$2"',home,probe.command));
  assert.deepEqual([result.trackedCount,result.unfinishedCount,result.lostCount],[2,active*2,lost*2]);
  assert.deepEqual(result.taskRows.map(row=>row.id),active||lost?['original']:[]);
  assert.equal(result.taskDetailScope,'desktop-projects');
  assert(!JSON.stringify(result).includes('Private task'));
  assert.equal(shell('sha256sum -- "$1/worker.sqlite"',root),before);
  assert.equal(shell('test ! -e "$1/worker.sqlite-wal" && test ! -e "$1/worker.sqlite-shm" && echo clean',root),'clean');
  const other=upgradeInventoryCommand({...source,hostIdentity:{...hostIdentity,uid:hostIdentity.uid+1}});
  assert.throws(()=>shell('export HOME="$1"; /bin/sh -c "$2"',home,other.command));
 }
 const hostIdentity=JSON.parse(shell('python3 -c "$1" "$2" "$3" "$4" "$5"',seed,root,runtimeId,'succeeded','known'));
 const current=upgradeInventoryCommand({root,runtimeId,port:21001,hostIdentity});
 const writeReceipt='import json,sys;from pathlib import Path;(Path(sys.argv[1])/"service-controller.json").write_text(json.dumps(dict(schema=1,runtime_id=sys.argv[2],port=int(sys.argv[3]))))';
 shell('python3 -c "$1" "$2" "$3" "$4"',writeReceipt,root,runtimeId,'21001');
 const markProtected='import json,sys;from pathlib import Path;p=Path(sys.argv[1])/"ssh-service.json";d=json.loads(p.read_text());d.update(schema_version=2,runtime_id=sys.argv[2],port=21001);p.write_text(json.dumps(d))';
 shell('python3 -c "$1" "$2" "$3"',markProtected,root,runtimeId);
 assert.equal(current.decode(shell('export HOME="$1"; /bin/sh -c "$2"',home,current.command)).trackedCount,2);
 shell('python3 -c "$1" "$2" "$3" "$4"',writeReceipt,root,runtimeId,'21002');
 assert.throws(()=>shell('export HOME="$1"; /bin/sh -c "$2"',home,current.command));
});
