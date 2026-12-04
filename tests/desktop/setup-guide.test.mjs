import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createSetupGuide} from '../../desktop/platform/setup-guide.mjs';

function profile(t,existingProfile=false){
  const directory=mkdtempSync(path.join(tmpdir(),'aimatterlab-setup-')),catalog=new Catalog(directory),opened=[];
  t.after(()=>{catalog.db.close();rmSync(directory,{recursive:true,force:true});});
  const open=existing=>createSetupGuide({catalog,directory,existingProfile:existing,directoryKind:'profile',openDirectory:target=>{opened.push(target);return '';}});
  return {guide:open(existingProfile),open,opened,directory,catalog};
}

test('fresh profiles resume the last setup page; completing or skipping survives relaunch and help replay',t=>{
  const {guide,open}=profile(t);
  assert.equal(guide.info().page,'welcome');
  assert.equal(guide.progress({page:'compute'}).page,'compute');
  const restored=open(true);
  assert.equal(restored.info().page,'compute');
  restored.progress({page:'complete'});
  assert.equal(open(true).progress({page:'agent'}).page,'complete');
});

test('an existing desktop opens its workspace and preserves its configuration',t=>{
  const {guide,catalog,open}=profile(t,true);
  catalog.put('settings','main',{language:'en',workerRoot:'existing-root'});
  assert.equal(guide.info().page,'complete');
  assert.equal(open(true).progress({page:'welcome'}).page,'complete');
  assert.deepEqual(catalog.get('settings','main'),{language:'en',workerRoot:'existing-root'});
});

test('only known pages are saved and only the main-process workspace directory can be opened',async t=>{
  const {guide,opened,directory}=profile(t);
  for(const request of [{page:'invalid'},{page:'agent',host:'other'},{}])assert.throws(()=>guide.progress(request));
  assert.equal(guide.info().page,'welcome');
  await assert.rejects(guide.open({path:'another-directory'}));
  await guide.open({});
  assert.deepEqual(opened,[directory]);
});

test('resetting UI preferences in place persists the welcome page and preserves other settings and records',t=>{
  const {guide,catalog,directory}=profile(t,true);
  const defaults={theme:'dark',agentLayout:'right',language:'en',agentProvider:'codex'};
  const retained={agentProvider:'kimi',terminalIdleMinutes:75,agentApprovalMode:'manual',projectAgents:{p:'kimi'},
    workerRoot:'/fixture/worker',userCacheDirectory:'/fixture/cache',futureSetting:{kept:true}};
  const previous={...retained,theme:'light',language:'zh-CN',agentLayout:'center',overviewAgentLayout:'center',
    fontFamily:'serif',fontSize:20,minimumFontSize:16,chatFontSize:24,editorFontSize:21,terminalFontSize:18,resourceBadgeMotion:'breathe'};
  catalog.put('settings','main',previous);
  const kinds=['model-provider','ssh','worker-binding','resource-workspace-session','agent-task','managed-compute-submit-attempt','conversation-compute-run'];
  for(const kind of kinds)catalog.put(kind,'fixture',{id:'fixture',kind,marker:'kept'});
  const before=catalog.db.prepare("SELECT * FROM records WHERE kind NOT IN ('settings','setup-guide') ORDER BY kind,id").all();
  const current={...previous,cwd:'/runtime-only',workerRoot:'/active/worker'};
  const expected={...retained,theme:'dark',agentLayout:'right',language:'en'};
  const reset=guide.resetPreferences({},current,defaults);
  const {preferenceResetId}=reset.setupGuide;
  assert.match(preferenceResetId,/^[0-9a-f-]{36}$/);
  assert.deepEqual(reset,{
    settings:{...expected,cwd:'/runtime-only',workerRoot:'/active/worker'},setupGuide:{page:'welcome',directory,directoryKind:'profile',preferenceResetId},
  });
  assert.equal(current.theme,'light');
  const reopen=new Catalog(directory);
  try{
    const restored=createSetupGuide({catalog:reopen,existingProfile:true,directory,directoryKind:'profile'});
    assert.deepEqual(reopen.get('settings','main'),expected);
    assert.deepEqual(restored.info(),reset.setupGuide);
    assert.deepEqual(restored.progress({page:'agent'}),{...reset.setupGuide,page:'agent'});
    assert.equal(restored.progress({page:'complete'}).preferenceResetId,preferenceResetId);
    assert.deepEqual(restored.progress({page:'agent'}),{...reset.setupGuide,page:'complete'});
    const again=restored.resetPreferences({},reset.settings,defaults);
    assert.notEqual(again.setupGuide.preferenceResetId,preferenceResetId);
    assert.deepEqual(guide.info(),again.setupGuide);
    assert.deepEqual(reopen.db.prepare("SELECT * FROM records WHERE kind NOT IN ('settings','setup-guide') ORDER BY kind,id").all(),before);
  }finally{reopen.db.close();}
});

test('reset validates the request and rolls back the appearance change if the guide cannot be saved',t=>{
  const {guide,catalog}=profile(t,true),current={theme:'light',agentProvider:'qwen'};
  catalog.put('settings','main',current);
  for(const request of [false,null,[],{removeRuns:true},{preferenceResetId:'caller-value'}])assert.throws(()=>guide.resetPreferences(request,current,{}),/Unexpected/);
  catalog.db.exec("CREATE TRIGGER fail_guide_write BEFORE INSERT ON records WHEN NEW.kind='setup-guide' BEGIN SELECT RAISE(ABORT,'guide write failure'); END");
  assert.throws(()=>guide.resetPreferences({},current,{theme:'dark',language:'en'}),/guide write failure/);
  assert.deepEqual(catalog.get('settings','main'),{theme:'light',agentProvider:'qwen'});
  assert.deepEqual(current,{theme:'light',agentProvider:'qwen'});
  assert.equal(guide.info().page,'complete');
  assert.equal(Object.hasOwn(guide.info(),'preferenceResetId'),false);
});
