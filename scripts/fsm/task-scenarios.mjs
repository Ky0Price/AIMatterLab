import assert from 'node:assert/strict';
import {captureTransition} from './capture.mjs';
import {runDetailCases} from './run-detail-cases.mjs';

export async function taskStateCases({check}) {
  await runDetailCases({check});
  await check('fsm-roadmap-frozen-snapshot-round-trip',async page=>{
    await page.evaluate(async()=>{
      const {default:Panel}=await import('/frontend/features/workflows/RoadmapExecutionPanel.tsx');
      const taskId='fixture-read-trajectory',executionId='fixture-execution',digest='a'.repeat(64);
      const step={id:'counts',label:'读取轨迹帧数',tool:'fixture.count',version:{version:'1.0'},environment:{id:'fixture-local'},inputs:{},outputs:{}};
      const preview={snapshot_sha256:digest,snapshot:{task_id:taskId,original_request:'核对轨迹帧数',target:{environment_id:'fixture-local',max_seconds:20},initial:{},steps:[step],goals:[]}};
      const receipt={id:executionId,task_id:taskId,snapshot_sha256:digest,history_origin:{sourceId:'e'.repeat(64),kind:'local'},status:'passed',nodes:{counts:{status:'passed',run_id:'fixture-counts'}},goals:[]};
      const test=window.__test;test.roadmapConfirmed=0;
      window.studio.invoke=async(method,request)=>{
        if(request?.taskId!==taskId)throw Error('Unexpected task identity in the sample request');
        if(method==='task.roadmap.list')return {rows:test.roadmapConfirmed?[receipt]:[],unavailable:false};
        if(method==='task.roadmap.snapshot'&&test.roadmapConfirmed&&request.executionId===executionId&&request.sourceId===receipt.history_origin.sourceId&&request.snapshotSha256===digest)return preview;
        if(method==='task.roadmap.preview'&&JSON.stringify(request.environments)==='{}')return preview;
        if(method==='task.roadmap.confirm'&&request.snapshotSha256===digest&&JSON.stringify(request.environments)==='{}'&&!test.roadmapConfirmed){
          test.roadmapConfirmed+=1;
          return receipt;
        }
        throw Error('Unexpected method, duplicate confirmation or mismatched sample input');
      };
      window.renderWithProviders(React.createElement(Panel,{taskId,revision:'1',connected:true,configured:true,disabled:false,nodes:[{id:'counts',label:step.label}],environments:[],onRun(){}}));
    });
    const panel=page.getByTestId('roadmap-execution');
    await panel.locator(':scope > summary').click();
    await captureTransition(page,{from:'work.roadmap_exec',to:'work.roadmap_snapshot',button:'核对执行快照',action:async()=>{
      await panel.getByTestId('roadmap-preview').click();
      await panel.getByText('核对轨迹帧数',{exact:true}).waitFor();
    }});
    await captureTransition(page,{from:'work.roadmap_snapshot',to:'work.roadmap_receipt',button:'确认并执行整张图',action:async()=>{
      await panel.getByTestId('roadmap-confirm').click();
      await panel.getByTestId('roadmap-step-receipt-counts').waitFor();
      await panel.getByTestId('roadmap-confirm').waitFor({state:'detached'});
    }});
    await captureTransition(page,{from:'work.roadmap_receipt',to:'work.roadmap_receipt',button:'查看已冻结快照',action:async()=>{
      await panel.locator('summary').filter({hasText:'查看已冻结快照'}).click();
      await panel.locator('.roadmap-receipt').getByText('核对轨迹帧数',{exact:true}).waitFor();
    }});
    assert.equal(await page.evaluate(()=>window.__test.roadmapConfirmed),1);
  });
  await check('fsm-roadmap-configure-save-and-return',async page=>{
    await page.evaluate(async()=>{
      const f=window.__test,invoke=window.studio.invoke;
      const taskId='roadmap-setup-owner',threadId='roadmap-setup-thread';
      const conversation={id:'codex:'+threadId,provider:'codex',threadId,taskId,projectId:'project',name:'计算轨迹的距离分布'};
      const {default:roadmap}=await import('/tests/fixtures/workflow-roadmap.json');
      f.task={id:taskId,name:conversation.name,provider:'codex',threadId,projectId:'project',parameterRevision:2,workflowVersion:2,
        workspaceChoice:'draft',parameters:{engine:'pydyn.md'},steps:[],artifacts:[],missingFields:[],review:{status:'not_run'},updatedAt:1,roadmap,
        authoring:{workerBinding:{distribution:'Ubuntu',root:'/synthetic-worker',port:8767}},
        deploymentDraft:{revision:1,workerBinding:{distribution:'Ubuntu',root:'/synthetic-worker',port:8767},
         config:{target:'local',projectId:'',targetId:'env',inputSource:'local',directoryName:'review',gpu:0,maxSeconds:60,
          resources:{cpus:1,gpus:0,memory_mb:1024,queue:'',account:''}}}};
      f.conversation=conversation;localStorage.setItem('studio.conversation',conversation.id);localStorage.setItem('studio.section','agent-task:'+taskId);
      window.studio.invoke=async(method,data)=>{
        if(method==='conversation.list')return [conversation];
        if(method==='task.list')return [f.task];
        if(method==='task.roadmap.list')return {rows:[],unavailable:false};
        if(method==='worker.status')return {status:'connected',checkedAt:1};
        if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {thread:{id:threadId,turns:[]},model:'fixture-model'};
        if(method==='task.deployment.save'){
          if(data.taskId!==taskId||data.value.targetId!=='env'||data.expectedDraftRevision!==1)throw Error('Incorrect saved task or deployment identity');
          f.saveCount=(f.saveCount||0)+1;f.task={...f.task,updatedAt:f.task.updatedAt+1,deployment:{revision:1,config:data.value}};
          f.events.forEach(listener=>listener({method:'studio/taskUpdated',provider:f.task.provider,params:{task:f.task,showFlow:false}}));
          return f.task;
        }
        return invoke(method,data);
      };
      return window.renderTest('App');
    });
    const panel=page.getByTestId('roadmap-execution').filter({visible:true});
    await panel.locator(':scope > summary').click();
    assert(await panel.getByTestId('roadmap-preview').isDisabled());
    await captureTransition(page,{from:'work.roadmap_exec',to:'work.deploy',button:'设置计算资源',action:async()=>{
      await panel.getByTestId('roadmap-configure-resource').click();
      await page.getByTestId('deployment-page').waitFor();
      await page.waitForFunction(()=>document.querySelector('[data-testid=roadmap-save-return]')?.matches(':enabled'));
    }});
    await captureTransition(page,{from:'work.deploy',to:'work.roadmap_exec',button:'保存并返回流程图',action:async()=>{
      await page.getByTestId('roadmap-save-return').click();
      await page.waitForFunction(()=>localStorage.getItem('studio.section')==='agent-task:roadmap-setup-owner'&&
        document.querySelector('[data-testid=roadmap-execution][open] [data-testid=roadmap-preview]')?.matches(':enabled'));
    }});
    assert.equal(await page.evaluate(()=>window.__test.saveCount),1);
    assert.equal(await page.evaluate(()=>window.__test.calls.some(call=>['task.roadmap.confirm','task.execute','task.deployment.prepare'].includes(call.method))),false);
  });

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
