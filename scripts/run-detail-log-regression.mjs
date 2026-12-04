// Isolated browser renderer checks. No real worker/provider/SSH or science jobs.
import assert from 'node:assert/strict';
import path from 'node:path';
import {rendererRegression} from './fixtures/headless-renderer-regression.mjs';

const out=path.resolve(process.env.STUDIO_LOG_OUTPUT||'.studio/v0182/round2/agent-b/run-detail-logs-v1/renderer-final1');
const {check,finish,report}=await rendererRegression({
 out,
 scope:'Synthetic RunDetail renderer and fake clock/IPC only; no real worker/provider/SSH or scientific execution.'
});

async function logFixture(page,connected=true,status='running'){
 await page.clock.install();
 await page.evaluate(({connected,status})=>{
  const test=window.__test,original=window.studio.invoke;test.logCalls=[];test.logChunks=[{offset:7,text:'α log\n'}];
  test.readLog=()=>Promise.resolve(test.logChunks.shift()||{offset:test.lastOffset||0,text:''});
  window.studio.invoke=async(method,data)=>{if(method==='worker.request'&&data.target==='/api/run/log'){test.calls.push({method,data});test.logCalls.push(structuredClone(data.data));const response=await test.readLog(data.data);test.lastOffset=response.offset;return response;}return original(method,data);};
  window.__runProps={run:{...test.run,status},connected,onError:error=>test.errors=(test.errors||[]).concat(String(error)),onRefresh:()=>{test.refreshes=(test.refreshes||0)+1;}};
  return window.renderTest('RunDetail',window.__runProps);
 },{connected,status});
}
async function count(page){return page.evaluate(()=>window.__test.logCalls.length);}
async function onlyLogRequests(page){assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>call.method==='task.execute'||call.method==='agent.rpc'||call.method==='worker.request'&&call.data.target!=='/api/run/log')),false);}
try{
 await check('log-new-response-appends-once-and-uses-byte-offset',async page=>{
  await logFixture(page);await page.waitForFunction(()=>window.__test.logCalls.length===1);assert.equal(await page.locator('.console').textContent(),'α log\n');
  await page.evaluate(()=>window.__test.readLog=()=>new Promise(resolve=>window.__finishChunk=resolve));await page.clock.runFor(2000);await page.waitForFunction(()=>typeof window.__finishChunk==='function');
  assert.equal(await page.locator('.console').textContent(),'α log\n');assert.equal(await page.evaluate(()=>window.__test.logCalls[1].offset),7); // UTF-8 byte offset, not JS character count.
  await page.evaluate(()=>window.__finishChunk({offset:14,text:'second\n'}));await page.waitForFunction(()=>document.querySelector('.console').textContent==='α log\nsecond\n');await onlyLogRequests(page);
 });
 await check('log-three-failures-pause-preserve-text-and-explicit-retry',async page=>{
  await logFixture(page);await page.waitForFunction(()=>window.__test.logCalls.length===1);await page.evaluate(()=>window.__test.readLog=()=>Promise.reject(Error('Synthetic offline')));
  for(const delay of [2000,4000,8000]){await page.clock.runFor(delay);await page.waitForTimeout(1);}
  await page.waitForFunction(()=>document.querySelector('[data-testid="run-log-observation"]')?.textContent.includes('已暂停'));assert.equal(await count(page),4);assert.equal(await page.locator('.console').textContent(),'α log\n');
  await page.clock.runFor(30000);assert.equal(await count(page),4);
  await page.evaluate(()=>window.__test.readLog=()=>Promise.resolve({offset:14,text:'second\n'}));await page.getByTestId('run-log-observation').getByRole('button',{name:'重新查询',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.console').textContent==='α log\nsecond\n');assert.equal(await count(page),5);assert.equal(await page.evaluate(()=>window.__test.logCalls.at(-1).offset),7);await onlyLogRequests(page);
 });
 await check('log-disconnect-stops-and-reconnect-retains-offset-discards-late-response',async page=>{
  await logFixture(page,false,'running');await page.clock.runFor(10000);assert.equal(await count(page),0);assert.equal(await page.getByTestId('run-log-observation').getByRole('button').isDisabled(),true);for(const name of ['续算','取消','导出不可变输入与复现记录 ZIP'])assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'提交计算',exact:true}).count(),0);
  assert.equal(await page.getByTestId('refresh-artifact-list').count(),0);
  await page.getByRole('tab',{name:'结果',exact:true}).click();assert.equal(await page.getByTestId('refresh-artifact-list').isDisabled(),true);
  await page.getByRole('tab',{name:'日志',exact:true}).click();
  await page.evaluate(()=>window.renderTest('RunDetail',{...window.__runProps,connected:true}));await page.waitForFunction(()=>document.querySelector('.console').textContent==='α log\n');
  await page.evaluate(()=>window.__test.readLog=()=>new Promise(resolve=>window.__finishLate=resolve));await page.clock.runFor(2000);await page.waitForFunction(()=>typeof window.__finishLate==='function');
  await page.evaluate(()=>window.renderTest('RunDetail',{...window.__runProps,connected:false}));await page.getByTestId('run-log-observation').waitFor();await page.evaluate(()=>window.__finishLate({offset:999,text:'LATE WRONG'}));await page.clock.runFor(10000);assert.equal(await count(page),2);assert.equal(await page.locator('.console').textContent(),'α log\n');
  await page.evaluate(()=>{window.__test.readLog=()=>Promise.resolve({offset:14,text:'second\n'});return window.renderTest('RunDetail',{...window.__runProps,connected:true});});await page.waitForFunction(()=>document.querySelector('.console').textContent==='α log\nsecond\n');assert.equal(await count(page),3);assert.equal(await page.evaluate(()=>window.__test.logCalls.at(-1).offset),7);await onlyLogRequests(page);
 });
 await check('log-new-run-resets-and-rejects-old-run-late-chunk',async page=>{
  await page.clock.install();await page.evaluate(()=>{const test=window.__test,original=window.studio.invoke;test.logCalls=[];window.studio.invoke=async(method,data)=>{if(method==='worker.request'&&data.target==='/api/run/log'){test.calls.push({method,data});test.logCalls.push(structuredClone(data.data));if(data.data.run_id==='run')return new Promise(resolve=>window.__finishOldRun=resolve);return {offset:4,text:'NEW\n'};}return original(method,data);};window.__runProps={run:test.run,connected:true,onError:()=>{},onRefresh:()=>{}};return window.renderTest('RunDetail',window.__runProps);});await page.waitForFunction(()=>typeof window.__finishOldRun==='function');
  await page.evaluate(()=>window.renderTest('RunDetail',{...window.__runProps,run:{...window.__test.run,id:'new-run',name:'New run'}}));await page.waitForFunction(()=>document.querySelector('.console').textContent==='NEW\n');await page.evaluate(()=>window.__finishOldRun({offset:900,text:'OLD WRONG'}));await page.waitForTimeout(1);assert.equal(await page.locator('.console').textContent(),'NEW\n');assert.deepEqual(await page.evaluate(()=>window.__test.logCalls),[{run_id:'run',offset:0},{run_id:'new-run',offset:0}]);await onlyLogRequests(page);
 });
}finally{await finish();}
report();
