import {randomBytes} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {absoluteWorkspace} from './workspace-probe.mjs';
import {readWorkerProbeSource} from './worker-probe-source.mjs';

const quote=text=>"'"+text.replaceAll("'","'\\''")+"'";
const reject=()=>{throw Error('service_update_inventory_unavailable');};
const script=`
import json, os, pwd, re, socket, stat, sys
from pathlib import Path
source=json.loads(sys.argv[1]); root=Path(source['root'])
host={'hostname':socket.gethostname(),'uid':os.getuid(),'machineId':Path('/etc/machine-id').read_text().strip()}
def owned(path,directory):
    info=path.lstat()
    return (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode) and info.st_uid==os.getuid() and not info.st_mode & 0o022
parent=Path.home().resolve()/'.local/state/gpu-sampling-studio/ssh-services'
if root.resolve()!=root or host!=source['hostIdentity'] or not owned(root,True): raise ValueError()
if root.name=='job-service' and root.parent.name=='.aimatterlab':
    owner=read_workspace_owner(root.parent.parent)
    if (not owner or owner['state']!='registered' or owner['service_root']!=str(root) or
            owner['identity']!={**host,'account':pwd.getpwuid(os.getuid()).pw_name}): raise ValueError()
    namespace=owner['namespace']
elif root.parent==parent:
    namespace=root.name
else: raise ValueError()
receipt=root/'ssh-service.json'
if not owned(receipt,False) or receipt.stat().st_size>4096: raise ValueError()
identity=json.loads(receipt.read_bytes())
legacy={'schema_version':1,'role':'ssh-login-service','profile_id':namespace}
protected={**legacy,'schema_version':2,'runtime_id':source['runtimeId'],'port':source['port']}
if identity not in (legacy,protected): raise ValueError()
runtime=root/'runtimes'/source['runtimeId']
if runtime.resolve()!=runtime or not owned(runtime,True) or not owned(root/'worker.sqlite',False): raise ValueError()
controller=root/'service-controller.json'
try:
    if not owned(controller,False) or controller.stat().st_size>4096: raise ValueError()
    latest=json.loads(controller.read_bytes())
    if latest!={'schema':1,'runtime_id':source['runtimeId'],'port':source['port']}: raise ValueError()
except FileNotFoundError:
    pass  # Released 0.3.1 workers predate the durable controller receipt.
marker=root/'job-record-format.json'
try:
    if not owned(marker,False) or marker.stat().st_size>128: raise ValueError()
    schema=json.loads(marker.read_bytes())
except FileNotFoundError:
    schema=1
result=read_upgrade_inventory(root,schema,source['runtimeId'],source['port'],include_details=True,desktop_projects_only=True,offline_probe=True)
while len(json.dumps(result).encode())>24576 and result.get('taskRows'):
    result['taskRows'].pop(); result['taskRowsTruncated']=True
print(sys.argv[2]+json.dumps(result))
`;
export function upgradeInventoryCommand(source,python='python3'){
 const host=source?.hostIdentity;
 if(!absoluteWorkspace(source?.root)||!/^[a-zA-Z0-9_-]{1,100}$/.test(source.root.split('/').at(-1))||
    !/^[a-f0-9]{20}$/.test(source.runtimeId)||!Number.isSafeInteger(source.port)||source.port<1024||source.port>65535||
    !host||typeof host.hostname!=='string'||!Number.isSafeInteger(host.uid)||typeof host.machineId!=='string')reject();
 const library=['infrastructure/sqlite_snapshot.py','workspace/service_authority.py','infrastructure/upgrade_inventory.py']
  .map(file=>readWorkerProbeSource('studio_worker/'+file)).join('\n');
 const program=deflateSync(library+'\n'+script).toString('base64');
 const launch='import base64,zlib;exec(zlib.decompress(base64.b64decode("'+program+'")))';
 const marker='__AIM_JOB_INVENTORY_'+randomBytes(16).toString('hex')+'__';
 const command=[quote(python),'-I','-B','-c',quote(launch),quote(JSON.stringify(source)),quote(marker)].join(' ');
 return {command,decode(output){
  const lines=output.split(/\r?\n/).filter(line=>line.startsWith(marker));
  if(lines.length!==1)reject();
  try{return JSON.parse(lines[0].slice(marker.length));}catch{reject();}
 }};
}
