import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

const runRequests=page=>page.evaluate(()=>window.__test.calls.filter(call=>call.method==='worker.request'&&/\/api\/run\/(?:input|revise|submit|status|resume|log)$/.test(call.data.target)).map(call=>call.data));

export async function workRunFaults({check}){
 await check('fault-work-local-review-edited-source-and-local-storage-retry',async page=>{
  await page.setDefaultTimeout(10000);
  await page.evaluate(()=>{
   const f=window.__test,audit=window.workRun={storageError:false};
   const original=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){if(audit.storageError&&key.startsWith('studio.runReview.v1.'))throw Error('Audit storage temporarily unavailable');return original.call(this,key,value);};
   const run={...f.run,status:'draft',inputs:{'run.py':f.run.directory+'/simulation/run.py'}};
   f.responses={'/api/run/input':()=>({editable:true,text:'# original review example',sha256:'a'.repeat(64)})};
   return window.renderTest('RunReview',{run,draftScope:'fault-review-original',connected:true,environments:[f.environment],onError:e=>{audit.error=e.message;},onRefresh(){},onReplace(){},theme:'dark'});
  });
  const panel=page.getByTestId('task-review'),input=panel.getByLabel('run.py',{exact:true});
  await panel.getByRole('button',{name:'run.py',exact:true}).click();
  const editor=panel.locator('.monaco-editor');await editor.waitFor();
  await editor.locator('.view-lines').click();await page.keyboard.press('Control+End');await page.keyboard.insertText('\n# local review edit');
  await panel.getByRole('button',{name:'run.py *',exact:true}).waitFor();
  const modal=page.getByRole('dialog',{name:'更换来源路径',exact:true});
  await exerciseFault(page,'c-8b704512db39342091',async()=>{
   await input.fill('/fixture/new-review-source.py');await modal.waitFor();await page.keyboard.press('Escape');
   await modal.waitFor({state:'detached'});assert.equal(await input.inputValue(),'/fixture/run/simulation/run.py');
   await panel.getByRole('button',{name:'run.py *',exact:true}).waitFor();
  },'已编辑源码时修改来源路径先确认。取消后保持原路径和本机文本修改。');
  await page.evaluate(()=>window.workRun.storageError=true);
  const title=panel.getByLabel('计算名称',{exact:true});await title.fill('Retained local input after storage error');
  const retry=panel.getByRole('button',{name:'重试保存草稿',exact:true});await retry.waitFor();
  await exerciseFault(page,'c-da30caf6ed63648469',async()=>{
   await page.evaluate(()=>window.workRun.storageError=false);await retry.click();await retry.waitFor({state:'detached'});
   assert.equal(await title.inputValue(),'Retained local input after storage error');
   assert.equal(await page.evaluate(()=>Object.entries(localStorage).some(([key,value])=>key.startsWith('studio.runReview.v1.')&&value.includes('Retained local input after storage error'))),true);
  },'本机持久化失败后明确重试，保存待审草稿；未访问作业写入。');
  const calls=await runRequests(page);assert.deepEqual(calls.map(c=>c.data),[{run_id:'run',name:'run.py'}]);
 });

 await check('fault-work-local-review-selected-revision-submits-once',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,audit=window.workRun={opens:[]};
   let run={...f.run,status:'draft'};
   const props={draftScope:'original-local-target',connected:true,environments:[f.environment],onError:e=>{throw e;},onRefresh(){},onReplace:next=>{run=next;audit.opens.push(next.id);return render();},theme:'dark'};
   f.responses={'/api/run/revise':()=>({...run,id:'audit-revision',action_revision:9,status:'ready'}),'/api/run/submit':()=>({...run,id:'audit-revision',name:'Verified execution revision',action_revision:10,status:'queued'})};
   const render=()=>window.renderTest('RunReview',{...props,run});return render();
  });
  const title=page.getByLabel('计算名称',{exact:true});await title.fill('Revised audit run');
  await exerciseFault(page,'c-04dfac4f046e21cfcf',async()=>{
   const execute=page.getByTestId('execute-reviewed');assert.equal(await execute.isEnabled(),true);await execute.click();
   await page.locator('.run-detail').getByText('Verified execution revision',{exact:true}).waitFor();
   await execute.waitFor({state:'detached'});
  },'真实本地审阅的确认入口先生成修订，再将同一个修订 ID 提交给隔离服务。');
  const trace=(await runRequests(page)).filter(c=>!c.target.endsWith('/log'));assert.deepEqual(trace.map(c=>c.target),['/api/run/revise','/api/run/submit']);
  assert.equal(trace[0].data.run_id,'run');assert.equal(trace[0].data.spec.name,'Revised audit run');assert.deepEqual(trace[1].data,{run_id:'audit-revision',expected_revision:9});
 });

 await check('fault-work-direct-local-submit-lost-read-original',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,audit=window.workRun={errors:[],refresh:0};
   const run={...f.run,status:'ready',action_revision:7};
   f.responses={'/api/run/submit':()=>new Promise((resolve,reject)=>audit.submitFailure=()=>reject(Error('Audit submit response lost'))),
    '/api/run/status':()=>new Promise((resolve,reject)=>{audit.readFailure=()=>reject(Error('Original state not yet readable'));audit.readOriginal=()=>resolve(run);})};
   return window.renderTest('RunDetail',{run,sourceScope:JSON.stringify(['worker-source','a'.repeat(64)]),connected:true,onRefresh:()=>audit.refresh++,onError:e=>audit.errors.push(e.message)});
  });
  const submit=page.getByRole('button',{name:'提交计算',exact:true});await submit.click();
  await page.getByTestId('confirm-local-run-submit').click();await page.waitForFunction(()=>window.workRun.submitFailure);
  await exerciseFault(page,'c-48decd9087cd209068',async()=>{
   await page.evaluate(()=>window.workRun.submitFailure());await page.waitForFunction(()=>window.workRun.readFailure);
   await page.evaluate(()=>window.workRun.readFailure());await page.waitForFunction(()=>window.workRun.refresh===1);
   await page.getByTestId('loading-feedback').waitFor({state:'detached'});
   assert.deepEqual((await runRequests(page)).filter(c=>!c.target.endsWith('/log')).map(c=>[c.target,c.data.run_id,c.expectedSourceId]),[['/api/run/submit','run','a'.repeat(64)],['/api/run/status','run','a'.repeat(64)]]);
   assert.equal(await submit.isDisabled(),true,'No second submit from stale ready after unknown delivery and failed original lookup');
  },'原提交回执不明确，自动回读只查同一个原作业；无法核实时不能提交第二次。');
  const unresolved=page.getByTestId('local-submission-unconfirmed');await unresolved.waitFor();
  await submit.press('Enter');assert.equal(await page.getByTestId('confirm-local-run-submit').count(),0);
  await exerciseFault(page,'c-aa4a5c4722e8dacc1a',async()=>{
   await unresolved.getByRole('button',{name:'核对原记录',exact:true}).press('Enter');
   await page.waitForFunction(()=>window.__test.calls.filter(c=>c.data?.target==='/api/run/status').length===2);
   await page.evaluate(()=>window.workRun.readOriginal());await unresolved.waitFor({state:'detached'});
   assert.equal(await submit.isEnabled(),true);
  },'离开结果不明状态只靠原作业的手动只读核对；读取时没有发出第二个提交请求。');
  assert.equal((await runRequests(page)).filter(c=>c.target.endsWith('/submit')).length,1);
 });

 await check('fault-work-local-log-retry-retains-previous-output',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   const f=window.__test,audit=window.workRun={reads:0};
   f.responses={'/api/run/log':()=>{audit.reads++;if(audit.reads===2)return new Promise((resolve,reject)=>audit.logError=()=>reject(Error('Temporary local log failure')));return audit.reads===1?{offset:12,text:'Original line\n'}:{offset:24,text:'Fresh line\n'};}};
   return window.renderTest('RunDetail',{run:{...f.run,status:'running'},sourceScope:JSON.stringify(['worker-source','a'.repeat(64)]),connected:true,onError:e=>{throw e;},onRefresh(){}});
  });
  const output=page.locator('.run-detail pre.console'),notice=page.getByTestId('run-log-observation');
  await output.getByText('Original line',{exact:true}).waitFor();
  await page.clock.runFor(12000);await page.waitForFunction(()=>window.workRun.logError);await page.evaluate(()=>window.workRun.logError());
  await notice.waitFor();await output.getByText('Original line',{exact:true}).waitFor();
  await exerciseFault(page,'c-082b39dd903ad45f7b',async()=>{
   await notice.getByRole('button',{name:'重新查询',exact:true}).click();await output.getByText('Fresh line',{exact:true}).waitFor();
   await notice.waitFor({state:'detached'});await output.getByText('Original line',{exact:true}).waitFor();
  },'失败时保留原日志；显式重新查询原记录的同一增量偏移。');
  assert.deepEqual((await runRequests(page)).map(c=>[c.data.run_id,c.data.offset,c.expectedSourceId]),[['run',0,'a'.repeat(64)],['run',12,'a'.repeat(64)],['run',12,'a'.repeat(64)]]);
 });

 await check('fault-work-local-resume-repair-and-exact-retry',async page=>{
  await page.evaluate(()=>{
   const f=window.__test,audit=window.workRun={count:0};localStorage.setItem('studio.resume.run','{malformed');localStorage.setItem('studio.resume.other','untouched');
   const run={...f.run,status:'succeeded',engine:'pydyn.md'};
   f.responses={'/api/run/resume':()=>{if(++audit.count===1)throw Error('First continuation receipt lost');return {...run,id:'continuation-draft',name:'Same continuation request',status:'draft'};}};
   const props={run,connected:true,onRefresh(){},onError:e=>{audit.error=e.message;},onOpenRun:id=>{audit.next=id;return window.renderTest('RunReview',{run:{...run,id,status:'draft',name:'Same continuation request'},environments:[f.environment],onError(){},onRefresh(){},onReplace(){},theme:'dark'});}};
   return window.renderTest('RunDetail',props);
  });
  const clear='已核对，清除损坏记录';await page.getByRole('button',{name:clear,exact:true}).click();
  const modal=page.getByRole('dialog',{name:'清除损坏的本地续算记录',exact:true});await modal.waitFor();
  await exerciseFault(page,'c-f4b26d909bed064347',async()=>{
   await modal.getByRole('button',{name:clear,exact:true}).click();await modal.waitFor({state:'detached'});
   assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('studio.resume.run'),localStorage.getItem('studio.resume.other')]),[null,'untouched']);
   assert.equal((await runRequests(page)).filter(c=>c.target.endsWith('/resume')).length,0);
  },'用户核对损坏的本机记录后清除，只删除这一项；尚未创建或提交任何工作。');
  await page.getByRole('button',{name:'续算',exact:true}).click();
  await page.getByLabel('Checkpoint 文件 1',{exact:true}).fill('original-checkpoint.pt');
  await page.getByLabel('续算脚本路径',{exact:true}).fill('/fixture/continuation.py');
  await page.getByRole('button',{name:'创建续算草稿',exact:true}).click();
  const retry=page.getByRole('button',{name:'重试同一续算请求',exact:true});await retry.waitFor();
  await exerciseFault(page,'c-79505872c57fe00be8',async()=>{
   await retry.click();const review=page.getByTestId('task-review');await review.waitFor();
   assert.equal(await review.getByLabel('计算名称',{exact:true}).inputValue(),'Same continuation request');
  },'已保存幂等键的续算发出原请求核对；收到新草稿进入审阅，没有提交运行。');
  const writes=(await runRequests(page)).filter(c=>c.target.endsWith('/resume'));assert.equal(writes.length,2);assert.equal(writes[0].data.run_id,'run');
  assert.deepEqual(writes[0],writes[1]);assert.equal((await runRequests(page)).filter(c=>c.target.endsWith('/submit')).length,0);
 });
}
