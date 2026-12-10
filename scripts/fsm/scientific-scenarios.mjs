import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';

export async function scientificViewCases({check}) {
  await check('fsm-science-roadmap-edit-and-file-reader',async page=>{
    await page.evaluate(async()=>{
      const {default:roadmap}=await import('/tests/fixtures/workflow-roadmap.json');
      const test=window.__test,original=window.studio.invoke;
      window.studio.invoke=async(method,data)=>method==='task.input.read'?{path:data.path,sha256:'f'.repeat(64),size:14,text:'sample: copper'}:original(method,data);
      const workerSourceId='e'.repeat(64);
      const task={id:'fixture-review',name:'Synthetic trajectory review',workflowVersion:2,provider:'codex',threadId:'fixture',projectId:test.run.project_id,workerSourceId,parameterRevision:1,updatedAt:1,
        roadmap,parameters:{source_file:'/fixture/source.txt',steps:100},steps:[
          {id:'md',title:'Trajectory sampling',fields:[{key:'steps',label:'Steps',type:'integer',required:false,advanced:false}]},
          {id:'files',title:'Inputs',fields:[{key:'source_file',label:'Input file',type:'file',required:true}]}],
        artifacts:[{id:'run',kind:'run',preparedRevision:1}]};
      test.run={...test.run,status:'succeeded'};
      await window.renderTest('AgentTaskPage',{task,runSourceScope:JSON.stringify(['worker-source',workerSourceId]),worker:true,environments:[],onError:e=>{throw e;},onRefresh(){}});
    });
    const figure=page.getByTestId('workflow-roadmap');
    await figure.waitFor();
    if(await figure.getAttribute('data-roadmap-size')==='compact')await figure.getByTestId('roadmap-size-toggle').click();
    const node=figure.locator('[data-node-key="step:md"][role=button]'),details=page.locator('.roadmap-node-detail');
    const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await move('work.roadmap','work.task_primary','点击节点',async()=>{
      await node.focus();await node.press('Enter');
      const invocation=page.getByTestId('roadmap-invocation-editor');
      await invocation.locator('[data-field="steps"] input').waitFor();
      assert.equal(await invocation.locator('[data-field="steps"] input').inputValue(),'100');
    });
    await move('work.task_primary','work.roadmap_edit','编辑步骤依赖与组件',async()=>{await details.getByRole('button',{name:'编辑步骤依赖与组件'}).click();await page.locator('.roadmap-step-editor').waitFor();});
    await move('work.roadmap_edit','work.roadmap_edit','添加组件 / 移除',async()=>{await page.getByRole('button',{name:'添加组件',exact:true}).click();await page.locator('.roadmap-component-fields input').last().waitFor();});
    await move('work.roadmap_edit','work.roadmap_node','取消',async()=>{await page.locator('.roadmap-step-editor').getByRole('button',{name:'取消',exact:true}).click();await page.locator('.roadmap-step-editor').waitFor({state:'detached'});await details.waitFor();});
    await move('work.roadmap_node','work.roadmap','关闭节点详情',async()=>{await details.getByRole('button',{name:'关闭节点详情'}).click();await details.waitFor({state:'hidden'});});
    const preview=page.getByRole('button',{name:'预览实际文件 source.txt',exact:true});
    if(!await preview.isVisible())await move('work.task','work.task_primary','展开模块卡',async()=>{
      await page.locator('[data-task-step="files"] .visual-step-heading').click();await preview.waitFor();
    });
    await move('work.task_primary','work.task_file','预览实际文件',async()=>{await preview.click();await page.getByTestId('task-input-preview').getByText('sample: copper',{exact:true}).waitFor();});
    await page.getByTestId('task-input-preview').getByRole('button',{name:'关闭预览'}).click();
    await page.getByTestId('workflow-run-history').scrollIntoViewIfNeeded();await captureState(page,'work.task_run_observation');
  });

  await check('fsm-science-private-formula-code-numeric-and-empty-composition',async page=>{
    await page.evaluate(async()=>{
      const {privateCv}=await import('/tests/fixtures/frontend-workflow-experience.mjs');
      const {default:Cv}=await import('/frontend/features/custom-cv/CustomCvWorkbench.tsx');
      const initial=privateCv();
      function Host(){
       const [entry,setEntry]=window.React.useState(initial.entry);
       const onApproveFormula=async expected=>setEntry({...entry,code:'# Synthetic candidate',formulaApproval:{specSha:expected.specSha},expected:{...expected,codeSha:'b'.repeat(64)}});
       const onApproveCode=async expected=>setEntry({...entry,codeApproval:{specSha:expected.specSha,codeSha:expected.codeSha}});
       return window.React.createElement(Cv,{...initial,entry,onApproveFormula,onApproveCode,onReload:()=>entry});
      }
      window.renderWithProviders(window.React.createElement(Host));
    });
    const primary=page.getByTestId('custom-primary');await primary.waitFor();
    await captureState(page,'work.cv','当前定义和私有库阶段。');
    await captureTransition(page,{from:'work.cv_formula',to:'work.cv_code',button:'确认数学定义并生成实现',action:async()=>{
      await primary.click();await page.locator('.ccv-code[open] pre').waitFor();await page.locator('.ccv-code pre').scrollIntoViewIfNeeded();
    }});
    await captureTransition(page,{from:'work.cv_code',to:'work.cv_numeric',button:'确认已审阅这份代码',action:async()=>{
      await primary.click();await page.locator('.ccv-numerical h3').scrollIntoViewIfNeeded();
    }});
    assert(await primary.isDisabled());
    await page.evaluate(async()=>{
      const {taskComposition}=await import('/tests/fixtures/frontend-workflow-experience.mjs'),data=taskComposition('empty-fixture');
      data.graph=null;window.studio.invoke=async method=>{if(method==='task.pygas.read')return data;throw Error('Unexpected '+method);};
      await window.renderTest('PygasTaskComposer',{task:{id:data.taskId,composition:data.composition},worker:true,onSaved(){},onDiscussion(){},onError:e=>{throw e;}});
    });
    await page.getByTestId('initialize-empty-composition').waitFor();await captureState(page,'work.pygas_empty');
  });

  await check('fsm-science-ase-structure-request-and-input-invalidation',async page=>{
    await page.evaluate(()=>{window.aseCreated=0;window.__test.responses={'/api/structures/create':()=>new Promise((resolve,reject)=>{window.answerAse=ok=>ok?resolve({
       path:'/fixture/Cu.xyz',formula:'Cu',n_atoms:1,positions:[[0,0,0]],symbols:['Cu'],cell:[[3,0,0],[0,3,0],[0,0,3]],provenance:{version:'fixture',assumptions:[{field:'cell',source:'Synthetic receipt'}]}
      }):reject(Error('Synthetic ASE unavailable'));})};
      return window.renderTest('StructureBuilder',{projectId:'project',environments:[window.__test.environment],onSaved:()=>window.aseCreated++});});
    const builder=page.locator('.structure-builder'),start=builder.getByRole('button',{name:'生成结构并校验',exact:true});
    await builder.getByLabel('检查环境').selectOption('env');
    const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await move('work.asset_build','work.ase_building','生成结构并校验',async()=>{await start.click();await builder.getByRole('status').filter({hasText:'生成中…'}).waitFor();});
    await move('work.ase_building','work.ase_ready','当前配方生成返回',async()=>{await page.evaluate(()=>window.answerAse(true));await builder.locator('.structure-legend').waitFor();});
    await move('work.ase_ready','work.ase_ready','假设与来源',async()=>{await builder.locator('summary').filter({hasText:'假设与来源'}).click();await builder.getByText(/Synthetic receipt/).waitFor();});
    await move('work.ase_ready','work.ase_observation','改变配方或环境',async()=>{await builder.getByLabel('Repeat x').fill('2');await builder.getByText(/输入已变化/).waitFor();});
    assert.equal(await page.evaluate(()=>window.aseCreated),1);
  });
  await check('fsm-science-fixed-structure-tab-and-return',async page=>{
    await page.evaluate(()=>{
      const f=window.__test;f.responses={'/api/run/collect':()=>({run:'run',artifacts:[{name:'frames.xyz',size:50}]}),
       '/api/run/file':()=>({text:'1\nunit cell\nCu 0 0 0',size:21,offset:21}),
       '/api/inspect':()=>({n_atoms:1,frame:0,positions:[[0,0,0]],symbols:['Cu'],cell:[[3,0,0],[0,3,0],[0,0,3]]})};
      return window.renderTest('RunDetail',{run:{...f.run,status:'succeeded'},onRefresh(){},onError:e=>{throw e;}});
    });
    await page.getByRole('tab',{name:'结果',exact:true}).click();await page.getByRole('button',{name:/frames\.xyz/}).click();
    await captureTransition(page,{from:'work.run_file_preview',to:'work.run_structure',button:'结构预览',action:async()=>{
      await page.getByRole('button',{name:'结构预览',exact:true}).click();await page.locator('.run-tab-panel .structure-legend').waitFor();
    }});
    await captureTransition(page,{from:'work.run_structure',to:'work.run_files',button:'文件',action:async()=>{
      await page.getByRole('button',{name:'文件',exact:true}).click();await page.locator('.run-tab-panel .structure-legend').waitFor({state:'detached'});
    }});
  });

  await check('fsm-science-managed-schedule-details',async page=>{
    await page.evaluate(async()=>{
      const {default:Records}=await import('/frontend/features/runs/ManagedScheduleRecords.tsx');
      const plan={sourceId:'fixture-source',id:'fixture-plan',kind:'poll',status:'exhausted',name:'Synthetic schedule',scope:{threadId:'fixture',provider:'codex',runId:'run'},
        count:4,maxRuns:4,expiresAt:1000,nextAt:null};
      window.studio.invoke=async(method,data)=>{
        if(method!=='compute.managed.scheduleDetails'||data.scheduleId!==plan.id)throw Error('Unexpected request '+method);
        return {...plan,history:[{kind:'observation',detail:'Synthetic saved receipt'}]};
      };
      window.renderWithProviders(window.React.createElement(Records,{sources:[{id:plan.sourceId,profileId:'fixture',name:'Fixture service',connected:true,runs:[],schedules:[plan]}],resources:[],notices:[]}));
    });
    await page.getByTestId('managed-schedule-record').waitFor();
    await captureTransition(page,{from:'work.schedules',to:'work.schedules',button:'执行记录',action:async()=>{
      await page.getByTestId('managed-schedule-record').locator('summary').click();await page.getByText(/Synthetic saved receipt/).waitFor();
    }});
  });

  await check('fsm-science-pygas-global-settings-field',async page=>{
    await page.evaluate(async()=>{
      const {default:Settings}=await import('/frontend/features/pygas/PygasSettings.tsx');
      const sha='a'.repeat(64),source_files={'fixture.py':sha};
      const catalog={source:{files:source_files},settings_schema:{status:'passed',source_files,
        fields:[{key:'temperature',type:'number',group:'basic',required:true,location:'settings',
        origin:{path:'fixture.py',sha256:sha,lines:[1,1]},editor_hint:{editor:'number',minimum:1}}]}};
      function Host(){
        const [graph,setGraph]=window.React.useState({mode:'metad',settings:{temperature:300}});
        return window.React.createElement(Settings,{catalog,graph,onChange:setGraph,assets:[],disabled:false,language:'zh-CN'});
      }
      window.renderWithProviders(window.React.createElement(Host));
    });
    const field=page.getByLabel('settings.temperature',{exact:true});
    await captureTransition(page,{from:'work.pygas_settings',to:'work.pygas_settings',button:'编辑全局参数或选择已授权项目资产',action:async()=>{
      await field.fill('315');assert.equal(await field.inputValue(),'315');
    }});
  });

}
