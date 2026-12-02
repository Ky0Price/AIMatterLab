import assert from 'node:assert/strict';
import {captureTransition} from './capture.mjs';

export async function taskStateCases({check}) {
  await check('fsm-run-list-file-errors-retry-and-stale-frame', async page => {
    await page.evaluate(async () => {
      // Hold simulated reads until the user can see each pending state.
      const pending={};
      window.runRead={pending,counts:{}};
      const wait=key=>(request)=>{
        window.runRead.counts[key]=(window.runRead.counts[key]||0)+1;
        return new Promise((resolve,reject)=>{pending[key]={resolve,reject,request};});
      };
      const f=window.__test;
      f.responses={'/api/run/collect':wait('list'),'/api/run/file':wait('file'),'/api/inspect':wait('frame')};
      const run={...f.run,status:'succeeded'};
      window.mountRun=connected=>window.renderTest('RunDetail',{run,connected,onRefresh:()=>{},onError:error=>{throw error;}});
      await window.mountRun(true);
    });
    const response=(key,value,fail=false)=>page.evaluate(({key,value,fail})=>{
      const userRead=window.runRead.pending[key];delete window.runRead.pending[key];
      if(fail)userRead.reject(Error(value));else userRead.resolve(value);
    },{key,value,fail});
    const refresh=page.getByTestId('refresh-artifact-list'),file=page.getByRole('button',{name:/frames\.xyz/});
    const loading=()=>refresh.and(page.locator('[aria-busy=true]')).waitFor();
    const fileLoading=()=>page.locator('.artifact-preview').getByText('正在读取文件…',{exact:true}).waitFor();
    const logs='work.run_logs',list='work.run_files',reading='work.run_collecting',error='work.run_files_attention',
      stale='work.run_files_stale',empty='work.run_files_empty',fileRead='work.run_file_loading',fileError='work.run_file_error',preview='work.run_file_preview';
    const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    const nonempty={run:'run',artifacts:[{name:'frames.xyz',size:50}]};
    await page.getByRole('tabpanel',{name:'日志'}).waitFor();
    await move(logs,reading,'结果',async()=>{await page.getByRole('tab',{name:'结果',exact:true}).click();await loading();});
    await move(reading,error,'列表读取失败',async()=>{await response('list','Synthetic directory unavailable',true);await page.getByRole('button',{name:'重试读取列表',exact:true}).waitFor();});
    assert.equal(await page.getByRole('button',{name:'刷新产物列表'}).count(),0);
    await move(error,reading,'重试读取列表',async()=>{await refresh.click();await loading();});
    await move(reading,empty,'当前列表为空',async()=>{await response('list',{run:'run',artifacts:[]});await page.getByText('当前结果目录为空。',{exact:true}).waitFor();});
    await move(empty,reading,'刷新产物列表',async()=>{await refresh.click();await loading();});
    await move(reading,list,'当前列表非空',async()=>{await response('list',nonempty);await file.waitFor();});
    await move(list,stale,'已读列表的服务或运行状态变化',async()=>{await page.evaluate(()=>window.mountRun(false));await page.getByText('运行或连接已变化；产物列表需重新读取。',{exact:true}).waitFor();});
    assert(await refresh.isDisabled());
    await page.evaluate(()=>window.mountRun(true));
    await move(stale,reading,'刷新产物列表',async()=>{await refresh.click();await loading();});
    await response('list',nonempty);await page.getByRole('button',{name:'刷新产物列表'}).waitFor();
    await move(list,fileRead,'文件条目',async()=>{await file.click();await fileLoading();});
    const retry=page.getByRole('button',{name:'重新读取文件'});
    await move(fileRead,fileError,'文件读取失败',async()=>{await response('file','Synthetic file unavailable',true);await retry.waitFor();});
    await move(fileError,fileRead,'重新读取文件',async()=>{await retry.click();await fileLoading();});
    await move(fileRead,preview,'返回文本',async()=>{await response('file',{text:'1 2\n2 3\n',offset:8,size:8});await page.waitForFunction(()=>!document.querySelector('.result-subtabs button:nth-child(2)').disabled);});
    const frame=page.getByRole('spinbutton',{name:'frame'});
    await page.getByRole('button',{name:'结构预览',exact:true}).click();
    await page.waitForFunction(()=>Boolean(window.runRead.pending.frame));
    await move(preview,preview,'帧序号',async()=>{await frame.fill('2');assert.equal(await frame.inputValue(),'2');});
    await response('frame',{n_atoms:1,frame:0,positions:[[0,0,0]],symbols:['Cu']});
    assert.equal(await page.getByRole('button',{name:'文件',exact:true}).getAttribute('aria-pressed'),'true');
    assert(await page.getByRole('button',{name:'结构',exact:true}).isDisabled());
    assert.deepEqual(await page.evaluate(()=>window.runRead.counts),{list:4,file:2,frame:1});
  });
}

