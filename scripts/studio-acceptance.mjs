// Real Electron, a disposable local WSL worker and the selected Codex subscription.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron} from 'playwright';
import {Catalog} from '../backend/main/workspace/catalog.mjs';
import {desktopRoot,requireLaunchContext,resolveDesktopBinary} from './desktop-launch.mjs';

requireLaunchContext();
const draftOnly=process.argv.includes('--draft-only');
const base=path.resolve(process.env.STUDIO_ACCEPTANCE_OUT||path.join(desktopRoot,'validation/local/studio-acceptance'));
fs.mkdirSync(base,{recursive:true});
const out=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(out,'profile');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-synthetic-'));
const wsl=(args)=>execFileSync('wsl.exe',args,{encoding:'utf8',windowsHide:true,timeout:30000});
let previous={};
if(process.env.STUDIO_ACCEPTANCE_CATALOG){
 const db=new DatabaseSync(process.env.STUDIO_ACCEPTANCE_CATALOG,{readOnly:true});
 try {previous=JSON.parse(db.prepare("SELECT data FROM records WHERE kind='settings' AND id='main'").get()?.data||'{}');}finally{db.close();}
}
const distribution=process.env.STUDIO_ACCEPTANCE_DISTRO||previous.distribution||wsl(['--exec','printenv','WSL_DISTRO_NAME']).trim();
const isolated=JSON.parse(wsl(['-d',distribution,'--exec','python3','-c',
 "import tempfile,socket,os,json; s=socket.socket();s.bind(('127.0.0.1',0));print(json.dumps(dict(workerPort=s.getsockname()[1],workerRoot=tempfile.mkdtemp(prefix='aimatterlab-accept-',dir='/mnt/wsl' if os.access('/mnt/wsl',os.W_OK) else None))))"]));
const catalog=new Catalog(path.join(profile,'studio'));
catalog.put('settings','main',{distribution,...isolated,cwd:work,language:'zh-CN',agentProvider:'codex',...previous.codexPath?{codexPath:previous.codexPath}:{}});
catalog.db.close();
const report={status:'running',scope:'Real desktop, isolated synthetic task, local worker, real provider; no scientific submission',draftOnly,checks:[]};
const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));
const pass=name=>{report.checks.push({name,status:'passed'});save();};
let app,page,promptTicker,stage;
const invoke=(method,data={})=>page.evaluate(([method,data])=>window.studio.invoke(method,data),[method,data]);
async function until(label,read,limit=120000){
 const expires=Date.now()+limit;
 do{const value=await read();if(value)return value;await delay(400);}while(Date.now()<expires);
 throw Error('Timed out waiting for '+label);
}
async function open(){
 const packaged=process.env.STUDIO_ACCEPTANCE_EXECUTABLE;
 app=await _electron.launch({executablePath:packaged||await resolveDesktopBinary(),args:packaged?[]:['.'],cwd:desktopRoot,env:{...process.env,STUDIO_PROFILE_DIR:profile},timeout:90000});
 page=await app.firstWindow({timeout:60000});page.setDefaultTimeout(25000);await page.locator('.composer textarea').waitFor();
 let handling=false;
 promptTicker=setInterval(async()=>{if(handling)return;handling=true;try{
  const choice=await invoke('codex.envImport.pending');
  if(choice?.requestId)await invoke('codex.envImport.decide',{requestId:choice.requestId,mode:choice.sourceState==='available'||choice.hasSystemProxy?'proxy':'none',useModelDefaults:false});
 }catch{}finally{handling=false;}},350);
}
async function close(){clearInterval(promptTicker);if(app){await app.close();app=null;}}
async function connect(){
 await invoke('worker.connect');
 assert.equal((await invoke('worker.status')).status,'connected');
 const button=page.getByRole('button',{name:/^连接\s*Codex$/i}).filter({visible:true}).first();
 if(await button.isVisible())await button.click();
 await until('model and worker tools',async()=>{const tools=await invoke('agent.tools',{provider:'codex'});return tools.status==='ready'&&!await page.getByTestId('agent-planning-mode').isDisabled();});
}
const readTask=id=>invoke('task.read',{id});
try{
 stage='open';await open();
 stage='account-and-tools';await connect();assert((await invoke('agent.account',{provider:'codex'})).account);pass('authenticated account and ready tool channel');
 stage='draft';const planning=page.getByTestId('agent-planning-mode');
 if(!await planning.isChecked())await page.locator('.composer-plan-toggle').click();
 assert(await planning.isChecked());
 await page.locator('.composer textarea').fill('在本次验收的当前任务中，用 present_task 保存一个名为“验收温度草稿”的流程。一个步骤记录可编辑数字字段 temperature=300 K 和待选择的文件字段 structure_file，并把 structure_file 列为缺失项。只保存草稿，勿准备、验证或提交计算。');
 await page.locator('.composer').getByRole('button',{name:'发送',exact:true}).click();
 const task=await until('saved draft',async()=>(await invoke('task.list')).find(t=>t.parameters?.temperature===300&&t.missingFields?.includes('structure_file')));
 await until('completed first model reply',async()=>await page.getByTestId('agent-stop').count()===0);
 report.draft={id:task.id,temperature:300,missingFields:task.missingFields};pass('real model tool persisted the synthetic task');
 if(!draftOnly){
  stage='edit';const field=page.locator('[data-field=temperature] input');
  if(!await field.isVisible())await page.locator('.visual-step-heading').first().click();
  await field.fill('315');await field.press('Tab');await until('saved manual edit',async()=>(await readTask(task.id)).parameters.temperature===315);
  pass('manual edit saved against the same task');
  stage='restart';await close();await open();assert.equal((await readTask(task.id)).parameters.temperature,315);pass('315 K edit survived relaunch');
  stage='restore';await connect();
  const current=page.getByTestId('agent-task-page').filter({visible:true});
  if(!await current.count())await page.locator('aside button,.sidebar button').filter({hasText:/验收温度草稿/}).filter({visible:true}).first().click();
  await current.waitFor();
  stage='review';await page.getByTestId('review-workflow').click();
  const reviewed=await until('same-workflow AI review',async()=>{const item=await readTask(task.id);return item.review?.status==='needs-information'&&item;},150000);
  assert.equal(reviewed.id,task.id);assert.equal(reviewed.parameters.temperature,315);
  pass('real review requested missing information and retained the manual edit');
 }
 report.status='passed';
}catch(e){report.status='failed';report.failedStage=stage;report.error=String(e.message||e).slice(0,900);if(page){report.historyError=(await page.getByTestId('agent-history-error-details').allTextContents().catch(()=>[])).map(s=>s.slice(0,350));}process.exitCode=1;}
finally{
 if(page)await page.screenshot({path:path.join(out,'desktop.png'),timeout:15000}).catch(()=>{});
 await close().catch(()=>{});
 try{
  // Stop only the disposable server bearing both independently chosen arguments.
  const cleanup="import os,sys,signal,pathlib,json\nroot,port=sys.argv[1:]\nfor p in pathlib.Path('/proc').iterdir():\n if not p.name.isdigit():continue\n try:\n  args=(p/'cmdline').read_bytes().decode().rstrip(chr(0)).split(chr(0)); owned=p.stat().st_uid==os.getuid() and args[1:]==['-m','studio_worker.server','--root',root,'--port',port]\n  if owned:os.kill(int(p.name),signal.SIGTERM)\n except (OSError,UnicodeError):pass";
  wsl(['-d',distribution,'--exec','python3','-c',cleanup,isolated.workerRoot,String(isolated.workerPort)]);
 }catch{report.cleanup='unconfirmed';}
 save();console.log(JSON.stringify({out,...report}));
}
