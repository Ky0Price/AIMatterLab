import {captureState,captureTransition} from './fsm/capture.mjs';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

async function mount(page,{theme='dark',language='zh-CN',workspaceRecovery=false,migration=null}={}) {
  await page.evaluate(({theme,language,workspaceRecovery,migration})=>{
    localStorage.setItem('studio.agent','false');
    localStorage.setItem('studio.sidebarVisible','true');
    const f=window.__test,now=Date.now();
    Object.assign(f.settings,{theme,language});
    const status=value=>({status:value,checkedAt:now});
    const session=(provider,name,leaseId,value='assigned',serviceOnly=false)=>({provider,threadId:provider+'-thread',
      conversationId:provider+':'+provider+'-thread',conversationName:name,leaseId,
      source:serviceOnly?'wsl':'managed',serviceOnly,sessionId:serviceOnly?null:'terminal-'+leaseId,
      checkedAt:now,status:value,projectId:provider==='codex'?'fixture-project':null,projectName:provider==='codex'?'材料项目':null,busy:false});
    const shell=(sessionId,connectionId)=>({sessionId,id:sessionId,connectionId,mode:'interactive',kind:'ssh',owner:'human',ownerEpoch:1,
      alive:true,outputWait:false,expired:false,serviceActive:false,sequence:0,resource:{kind:'ssh-connection',connectionId,profileId:'profile-b',profileVersion:7}});
    const humanA=shell('human-a','connection-b'),humanB=shell('human-b','connection-b');
    const localTerminal={sessionId:'plain-human',id:'plain-human',mode:'interactive',kind:'local',owner:'human',ownerEpoch:1,alive:true,expired:false};
    const base={current:true,mode:'interactive',capacity:null,terminals:[],channels:[],projectPolicies:[],managedId:null};
    const a={...base,key:'connection-a',name:'材料中心',kind:'ssh',profileId:'profile-a',profileVersion:2,connectionId:'connection-a',target:'materials.invalid:22',
      master:status('online'),canDisconnect:true,service:{kind:'private',...status('online')},managedId:'ssh:profile-a',
      capacity:{total:4,occupied:2},channels:[session('codex','材料结构分析','lease-a'),session('kimi','相变数据核验','lease-k','releasing')]};
    const b={...base,key:'connection-b',name:'图形中心',kind:'ssh',profileId:'profile-b',profileVersion:7,connectionId:'connection-b',target:'graphics.invalid:2200',
      master:status('online'),canDisconnect:true,service:{kind:'private',...status('unconfigured')},managedId:null,
      capacity:{total:4,occupied:1},terminals:[humanA,humanB].map(shell=>({sessionId:shell.id,kind:'ssh',mode:'interactive',owner:'human',...status('online')})),
      channels:[session('deepseek','GPU 队列筛选','lease-b','preparing')]};
    if(workspaceRecovery){
      Object.assign(b,{name:'login2',profileVersion:1,managedId:'ssh:profile-b',service:{kind:'private',...status('requires_review')}});
      f.workspaceDiscovery='unknown';
    }
    const root='/home/fixture/AIMatterLab';
    const workspace={profileId:b.profileId,profileVersion:b.profileVersion,resourceName:b.name,root,
      directories:[root+'/workfile',root+'/software'],account:'fixture',hostname:'graphics.invalid',checkedAt:now};
    let confirmedWorkspace={...workspace,status:'confirmed',source:'confirmed',resourceId:'ssh:profile-b',workspaceId:'fixture-workspace'};
    let workspaceConfirmed=false;
    const migrationMethods=['compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.migrate','compute.resourceWorkspace.migrationHistory'];
    const fixtureSources=[{hostname:workspace.hostname,root:'/srv/old-job-service-1'},{hostname:workspace.hostname,root:'/srv/old-job-service-2'}].slice(0,migration==='single'?1:2);
    const targetRoot=root+'/.aimatterlab/job-service';
    let migrationRisk=migration==='stale'?'warning':['history','activation','single'].includes(migration)?'ready':migration,reviewSerial=0,approvalId,retryHistory=true;
    f.migrationRequests=[];f.migrationChanges=0;
    const local={...base,key:'wsl:profile-local:3',name:'本地 WSL',kind:'wsl',profileId:'profile-local',profileVersion:3,connectionId:null,target:'Fixture WSL · :8790',
      master:null,service:{kind:'wsl',...status('online')},managedId:'wsl:profile-local',localGeneration:'wsl-generation',foregroundEpoch:null,
      channels:[session('qwen','局部构型复核','lease-local','assigned',true)]};
    f.consoleSnapshot={checkedAt:now,observation:'complete',resources:[a,b,local],standalone:[],projects:[{id:'fixture-project',name:'材料项目'}]};
    f.consoleCalls=[];
    const conversations=[...a.channels,...b.channels,...local.channels].map(row=>({id:row.conversationId,provider:row.provider,threadId:row.threadId,name:row.conversationName,updatedAt:now,taskId:null,projectId:null}));
    const profileList=[a,b].map(row=>({id:row.profileId,version:row.profileVersion,kind:'ssh',name:row.name,host:row.target.split(':')[0],port:22,
      username:'fixture',ssh_client:'/usr/bin/ssh',mode:'interactive'}));
    const standard=window.studio.invoke;
    window.studio.invoke=async(method,data)=>{
      f.consoleCalls.push({method,data});
      if(migration&&migrationMethods.includes(method)){
        if(window.__nativeUpgradeFixture)await window.__nativeUpgradeFixture.invoke(method,data);
        f.migrationRequests.push({method,data});
        if(data.connectionId!==b.connectionId||data.profileId!==b.profileId||data.profileVersion!==b.profileVersion)throw Error('Different migration target');
        if(method==='compute.resourceWorkspace.preview')return workspaceConfirmed?{...confirmedWorkspace,connectionId:b.connectionId}:{...workspace,connectionId:b.connectionId,
         status:'confirmation_required',source:'confirmed',serviceDiscovery:'ambiguous',serviceDiscoveryReason:'competing_service_bindings',
         serviceMigration:{sourceCount:fixtureSources.length,sources:fixtureSources}};
        if(method==='compute.resourceWorkspace.reviewMigration'){
          if(data.directory!==root)throw Error('Wrong physical workspace');
          if(migrationRisk==='unavailable')throw Error('workspace_migration_unavailable');
          if(['blocked','configuration'].includes(migrationRisk))return {root,targetRoot:'',sources:fixtureSources,level:'blocked',totalCount:0,unfinishedCount:0,lossCount:0,
           ...(migrationRisk==='configuration'?{reason:'workspace_migration_project_conflict'}:{})};
          approvalId='migration-ticket-'+(++reviewSerial);
          const danger=['danger','all'].includes(migrationRisk);
          return {root,targetRoot,sources:fixtureSources,approvalId,level:danger?'danger':migrationRisk,totalCount:3,
           unfinishedCount:migrationRisk==='warning'?2:0,lossCount:danger?(migrationRisk==='all'?3:1):0,
           ...(migrationRisk!=='ready'?{tasks:[{id:'shared-run-id',name:'Visible task in second source',sourceRoot:fixtureSources[1].root,trackingLost:danger}],tasksTruncated:true}:{})};
        }
        if(method==='compute.resourceWorkspace.migrationHistory'){
          if(!workspaceConfirmed||data.directory!==root||![0,1].includes(data.offset))throw Error('Unexpected history scope');
          if(data.offset===1&&retryHistory){retryHistory=false;throw Error('workspace_migration_history_unavailable');}
          const item=data.offset===0?{id:'original-plan',kind:'managed-schedule',lastStatus:'running',trackingLost:true}:
           {id:'original-workflow',kind:'workflow-execution',lastStatus:'succeeded',trackingLost:false};
          return {root,offset:data.offset,total:2,truncated:data.offset===0,items:[{...item,sourceRoot:fixtureSources[data.offset].root}]};
        }
        if(Object.keys(data).length!==4||!approvalId||data.approvalId!==approvalId)throw Error('Unreviewed or duplicate migration');
        approvalId=null;
        if(migration==='stale'&&reviewSerial===1){migrationRisk='danger';throw Error('workspace_migration_review_changed');}
        f.migrationChanges++;
        workspaceConfirmed=true;
        const migrationActivation=migration==='activation'?'needs_attention':'ready';
        b.service={kind:'private',...status(migrationActivation==='ready'?'online':'offline')};
        confirmedWorkspace={...confirmedWorkspace,serviceDiscovery:migrationActivation==='ready'?'existing':'offline',existingServiceRoot:targetRoot,
         retiredSourceCount:fixtureSources.length,migrationActivation};
        f.events.forEach(listener=>listener({method:'studio/sshServiceChanged'}));
        await new Promise(resolve=>setTimeout(resolve,60));
        return {...confirmedWorkspace,connectionId:b.connectionId};
      }
      if (method==='compute.console.snapshot'||method==='compute.console.refresh') return structuredClone(f.consoleSnapshot);
      if (method==='compute.managed.snapshot') return {resources:[],conversations:[],sources:[]};
      if (method==='conversation.list') return structuredClone(conversations);
      if (method==='conversation.select') return structuredClone(conversations.find(row=>row.id===data.id));
      if (method==='worker.restore') return {status:'disconnected',checkedAt:now,...data};
      if (method==='compute.profiles.list') return {profiles:profileList,defaults:{distribution:'Fixture WSL',root:'/fixture',port:8790,ssh_client:'/usr/bin/ssh'}};
      if (workspaceRecovery&&method==='compute.profiles.read') return profileList.find(profile=>profile.id===data.id&&profile.version===data.version);
      if (method==='compute.resource.status') return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
      if (method==='compute.resourceWorkspace.read'&&data.profileId===b.profileId&&data.profileVersion===b.profileVersion) {
        return workspaceConfirmed?confirmedWorkspace:{profileId:b.profileId,profileVersion:b.profileVersion,resourceName:b.name,status:'unconfigured'};
      }
      if (workspaceRecovery&&method==='compute.resourceWorkspace.cancel') {
        if(data.connectionId!==b.connectionId||data.profileId!==b.profileId||data.profileVersion!==b.profileVersion)throw Error('Native fixture refused a different workspace target');
        return {cancelled:true};
      }
      if (method==='compute.resourceWorkspace.preview'||method==='compute.resourceWorkspace.confirm') {
        if (data.connectionId!==b.connectionId||data.profileId!==b.profileId||data.profileVersion!==b.profileVersion) throw Error('Native fixture refused a different workspace target');
        if (workspaceRecovery) {
          const corrected='/home/fixture/Original data';
          if (method==='compute.resourceWorkspace.preview') {
            if (f.workspacePreviewError) throw Error(f.workspacePreviewError);
            const checked=data.directory||root,existing=checked===corrected;
            return {...workspace,root:checked,directories:[checked+'/workfile',checked+'/software'],connectionId:b.connectionId,
              status:'confirmation_required',source:data.directory?'custom':'suggested',confirmationId:existing?'fixture-original-workspace':'fixture-unverified-workspace',
              ...existing?{serviceDiscovery:'existing',existingServiceRoot:'/srv/original-job-service'}:
                {serviceDiscovery:f.workspaceDiscovery,...f.workspaceDiscovery==='unknown'?{serviceDiscoveryReason:'layout_unverified'}:{}}};
          }
          if (data.confirmationId!=='fixture-original-workspace') throw Error('Native fixture refused unverified workspace confirmation');
          workspaceConfirmed=true;
          confirmedWorkspace={...confirmedWorkspace,root:corrected,directories:[corrected+'/workfile',corrected+'/software'],
            serviceDiscovery:'existing',existingServiceRoot:'/srv/original-job-service'};
          return {...confirmedWorkspace,connectionId:b.connectionId};
        }
        if (method==='compute.resourceWorkspace.preview') return {...workspace,connectionId:b.connectionId,status:'confirmation_required',source:'suggested',confirmationId:'fixture-review'};
        if (data.confirmationId!=='fixture-review') throw Error('Native fixture refused a different workspace confirmation');
        workspaceConfirmed=true;
        return {...confirmedWorkspace,connectionId:b.connectionId};
      }
      if (method==='compute.sshConnection.list') return {connections:[a,b].filter(row=>row.connectionId).map(row=>({schemaVersion:2,connectionId:row.connectionId,profileId:row.profileId,
        profileVersion:row.profileVersion,authentication:'verified',status:'authenticated',capabilities:{multiplex:true},terminalSessionIds:row.terminals.map(shell=>shell.sessionId),serviceIds:[],revision:1}))};
      if (workspaceRecovery&&method==='compute.sshService.registration') {
        if(data.profileId!==b.profileId||data.profileVersion!==b.profileVersion)throw Error('Native fixture refused a different service profile');
        return !workspaceConfirmed||!migration?{...data,status:'unconfigured'}:{...data,status:'configured',registration:{
         schemaVersion:1,profileId:b.profileId,configuredAtProfileVersion:b.profileVersion,revision:1,checkedAt:now,
         root:targetRoot,runtime:targetRoot+'/runtime',runtimeId:'fixture-runtime',port:8790,
         hostIdentity:{hostname:workspace.hostname,uid:1000,machineId:'fixture-machine'},tools:{status:'legacy_not_recorded'}}};
      }
      if (workspaceRecovery&&method==='compute.sshService.status') {
        if(data.connectionId!==b.connectionId)throw Error('Native fixture refused a different service connection');
        if(migration&&workspaceConfirmed)return {schemaVersion:2,...data,profileId:b.profileId,profileVersion:b.profileVersion,status:'idle',
         workflowReady:false,serviceActive:false,operator:'human',revision:2};
        return {schemaVersion:2,...data,profileId:b.profileId,profileVersion:b.profileVersion,status:'failed',workflowReady:false,serviceActive:false,
          revision:1,attemptId:'original-attempt',phase:'preparing_local',error:{code:'ssh_service_discovery_unconfirmed',phase:'preparing_local'}};
      }
      if (method==='compute.sshService.status') return {schemaVersion:2,connectionId:data.connectionId,profileId:'profile-b',profileVersion:7,status:'idle',workflowReady:false,serviceActive:false,operator:'human',revision:1};
      if (method==='sharedTerminal.list') return {sessions:[humanA,{...humanB,...f.humanBOverride},...f.plainTerminal?[{...localTerminal,...f.plainTerminal}]:[]]};
      if (method==='sharedTerminal.read') {
        if (data.sessionId!=='human-b') throw Error('Native fixture refused a different terminal');
        return {...humanB,output:data.cursor?'':'original-fixture-terminal\r\n',cursor:1,dropped:false};
      }
      if (method==='sharedTerminal.resize') return {accepted:true};
      if (method==='compute.console.release') {
        const row=f.consoleSnapshot.resources.find(row=>row.kind+':'+row.profileId===data.resourceId&&row.connectionId===data.connectionId);
        const exact=row?.channels.find(channel=>channel.leaseId===data.leaseId&&channel.provider===data.provider&&channel.threadId===data.threadId&&channel.source===data.source);
        if (!exact) throw Error('Native fixture refused a different allocation');
        row.channels=row.channels.filter(channel=>channel!==exact);
        return {status:'released'};
      }
      if (method==='compute.console.disconnectSsh') {
        if(data.connectionId!=='connection-b'||data.profileId!=='profile-b'||data.profileVersion!==7)throw Error('Native fixture refused a different master');
        b.key='ssh:profile-b:7';b.connectionId=null;b.master=status('offline');b.service={kind:'private',...status('unknown')};b.channels=[];b.terminals=[];b.canDisconnect=false;
        return {status:'disconnected'};
      }
      if (method==='compute.console.detachLocal') {
        if(data.profileId!=='profile-local'||data.profileVersion!==3||data.generation!=='wsl-generation'||data.foregroundEpoch!==null)throw Error('Native fixture refused a different local worker');
        local.localGeneration=null;local.channels=[];local.service={kind:'wsl',...status('offline')};
        return {status:'disconnected'};
      }
      if (method==='compute.console.attachLocal') {
        if(data.profileId!=='profile-local'||data.profileVersion!==3)throw Error('Native fixture refused a different local worker');
        local.localGeneration='wsl-generation';local.service={kind:'wsl',...status('online')};
        return {status:'attached'};
      }
      if (method==='compute.managed.publish'||method==='compute.managed.configureService') {
        if(data.connectionId!==b.connectionId||data.profileId!==b.profileId||data.profileVersion!==b.profileVersion)throw Error('Native fixture refused a different SSH host');
        if (workspaceRecovery&&method==='compute.managed.configureService'&&!workspaceConfirmed) throw Error('ssh_service_discovery_unconfirmed');
        if(!workspaceConfirmed)throw Error('Native fixture requires a confirmed workspace for handoff');
        b.managedId='ssh:profile-b';
        if(method==='compute.managed.configureService')b.service={kind:'private',...status('online')};
        else f.events.forEach(listener=>listener({method:'studio/managedActivity'}));
        return {kind:'ssh',resourceId:b.managedId,name:b.name,...data};
      }
      if (method==='compute.console.projectAccess') {
        if (data.connectionId!=='connection-a'||data.profileId!=='profile-a'||data.profileVersion!==2||data.projectId!=='fixture-project') throw Error('Native fixture refused a different grant');
        a.projectPolicies=[{projectId:data.projectId,allowed:data.allowed}];
        return {allowed:data.allowed};
      }
      return standard(method,data);
    };
    window.renderTest('App');
  },{theme,language,workspaceRecovery,migration});
}

export async function workspaceMigrationCases({check,out}){
  const previewMethod='compute.resourceWorkspace.preview',reviewMethod='compute.resourceWorkspace.reviewMigration',migrateMethod='compute.resourceWorkspace.migrate';
  const historyMethod='compute.resourceWorkspace.migrationHistory';
  const target={connectionId:'connection-b',profileId:'profile-b',profileVersion:1};
  const baseline=[previewMethod,reviewMethod];
  for(const entry of ['console','independent'])for(const risk of ['ready','single','warning',entry==='console'?'all':'danger','blocked','stale','activation',
   ...(entry==='console'?['unavailable','configuration']:['history'])]){
    const name=`workspace-migration-experience-${entry}-${risk}`;
    await check(name,async(page,context)=>{
      await mount(page,{workspaceRecovery:true,migration:risk});
      await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
      const detail=page.getByTestId('compute-console-detail');
      await page.getByTestId('compute-resource-console').locator('[data-resource-key="connection-b"]').click();
      if(entry==='independent')await detail.getByRole('button',{name:'服务配置',exact:true}).click();
      const opener=entry==='independent'?page.getByTestId('ssh-service-settings'):detail;
      await opener.getByTestId('ssh-service-review-workspace').click();
      const modal=page.getByRole('dialog',{name:'核对原工作区与作业服务',exact:true});
      const offer=modal.getByTestId('workspace-migration-preview');
      const start=modal.getByTestId('workspace-migration-start');
      const sources=modal.getByTestId('ssh-service-workspace-discovery');
      const riskDialog=page.getByTestId('workspace-migration-confirmation');
      async function confirm(expected){
        await start.dblclick();
        const notice=riskDialog.getByTestId('workspace-migration-risk');
        const label=expected==='warning'?'2 项任务未完成，接管可能导致任务追踪失效':expected==='all'?'此次接管会导致所有任务追踪失效':'此次接管会导致 1 项任务追踪失效';
        await notice.getByText(label,{exact:true}).waitFor();
        assert.equal(await notice.getAttribute('data-severity'),expected==='warning'?'warning':'error');
        await notice.getByText('/srv/old-job-service-2',{exact:true}).waitFor();
        await notice.getByText('这里仅列出部分可查看任务，警示数量按全部任务统计。',{exact:true}).waitFor();
        assert.equal(await notice.locator('li').count(),1);
        await page.screenshot({path:path.join(out,name+'-'+expected+'.png'),animations:'disabled'});
      }
      const requests=()=>page.evaluate(()=>window.__test.migrationRequests);
      const performed=()=>page.evaluate(()=>window.__test.migrationChanges);
      const methods=async()=> (await requests()).map(row=>row.method);
      if(['blocked','configuration','unavailable'].includes(risk)){
        if(risk==='configuration')await modal.getByTestId('workspace-migration-blocked').getByText('旧服务对同一项目的授权登记不一致，暂时无法接管。',{exact:true}).waitFor();
        else if(risk==='blocked')await modal.getByTestId('workspace-migration-blocked').waitFor();
        else await modal.getByTestId('workspace-migration-diagnostic').getByText(/@compute\.workspace-review-migration/).waitFor();
        assert.equal(await start.count(),0);
        assert.equal(await modal.getByTestId('resource-workspace-confirm').count(),0);
        await modal.getByRole('button',{name:'重新核对',exact:true}).click();
        await page.waitForFunction(()=>window.__test.migrationRequests.length===4);
        await page.screenshot({path:path.join(out,name+'-readonly.png'),animations:'disabled'});
        assert.deepEqual(await methods(),[...baseline,...baseline]);
        assert.equal(await performed(),0);
      }else{
        await offer.getByText('/home/fixture/AIMatterLab/.aimatterlab/job-service',{exact:true}).waitFor();
        await sources.getByText(/\/srv\/old-job-service-1/).waitFor();
        assert.equal(await sources.locator('li').count(),risk==='single'?1:2);
        assert.deepEqual(await methods(),baseline);
        assert.equal(await performed(),0);
        assert.equal(await modal.getByTestId('resource-workspace-confirm').count(),0);
        await page.screenshot({path:path.join(out,name+'-source-preview.png'),animations:'disabled'});
        if(['ready','single','history','activation'].includes(risk))await start.dblclick();
        else {
          await confirm(risk==='stale'?'warning':risk);
          await riskDialog.getByRole('button',{name:'取消',exact:true}).click();
          assert.deepEqual(await methods(),baseline);
          assert.equal(await performed(),0);
          await confirm(risk==='stale'?'warning':risk);
          await page.getByTestId('workspace-migration-force').click();
          if(risk==='stale'){
            await offer.and(page.locator('[data-risk="danger"]')).waitFor();
            await modal.getByTestId('workspace-migration-diagnostic').getByText(/@compute\.workspace-migrate/).waitFor();
            assert.equal(await riskDialog.count(),0);
            assert.deepEqual(await methods(),[...baseline,migrateMethod,...baseline]);
            assert.equal(await performed(),0);
            await confirm('danger');
            await page.getByTestId('workspace-migration-force').click();
          }
        }
        const completed=modal.getByTestId('workspace-migration-complete');
        const activation=risk==='activation'?'needs_attention':'ready';
        const message=activation==='ready'?'旧作业服务已退役，目标作业服务已启动并核对。':
         '旧作业服务已退役，原记录已保留。请在原 SSH 连接上重试接入目标作业服务。';
        await completed.getByText(message,{exact:true}).waitFor();
        assert.equal(await completed.getAttribute('data-severity'),activation==='ready'?'success':'warning');
        assert.equal(await start.count(),0);
        assert.equal(await performed(),1);
        assert.deepEqual(await methods(),risk==='stale'?[...baseline,migrateMethod,...baseline,migrateMethod]:[...baseline,migrateMethod]);
        const payloads=(await requests()).filter(row=>row.method===migrateMethod).map(row=>row.data);
        const approvals=risk==='stale'?['migration-ticket-1','migration-ticket-2']:['migration-ticket-1'];
        assert.deepEqual(payloads,approvals.map(approvalId=>({...target,approvalId})));
        await page.screenshot({path:path.join(out,name+'-confirmed.png'),animations:'disabled'});
        await modal.getByTestId('resource-workspace-return').click();
        await modal.waitFor({state:'hidden'});
        if(risk==='activation'){
          const retry=entry==='console'?opener.getByRole('button',{name:'准备作业服务',exact:true}):opener.getByRole('button',{name:'连接已登记服务',exact:true});
          await retry.waitFor();
          assert.equal(await retry.isEnabled(),true);
          await opener.getByTestId('ssh-service-review-workspace').click();
          await modal.getByTestId('workspace-migration-history').waitFor();
          assert.equal(await start.count(),0);
          assert.deepEqual(await methods(),[...baseline,migrateMethod,previewMethod]);
          assert.equal(await performed(),1);
        }
        if(risk==='history'){
          await opener.getByTestId('ssh-service-review-workspace').click();
          const history=modal.getByTestId('workspace-migration-history');
          await history.waitFor();
          assert.equal((await methods()).filter(method=>method===historyMethod).length,0);
          await history.getByText('旧服务接管记录',{exact:true}).click();
          const oldPlan=history.locator('li').filter({hasText:'original-plan'});
          await oldPlan.getByText(/运行中.*追踪已中断/).waitFor();
          await oldPlan.getByText('/srv/old-job-service-1',{exact:true}).waitFor();
          await history.getByRole('button',{name:'继续读取接管记录',exact:true}).click();
          await history.getByText(/@compute\.workspace-migration-history/).waitFor();
          assert.equal(await oldPlan.count(),1,'Retain the first page after a failed read');
          await history.getByRole('button',{name:'重试读取接管记录',exact:true}).click();
          const oldWorkflow=history.locator('li').filter({hasText:'original-workflow'});
          await oldWorkflow.getByText(/已完成.*追踪记录已接管/).waitFor();
          await oldWorkflow.getByText('/srv/old-job-service-2',{exact:true}).waitFor();
          assert.equal(await history.getByRole('button').count(),0);
          assert.deepEqual((await requests()).filter(row=>row.method===historyMethod).map(row=>row.data),
           [0,1,1].map(offset=>({...target,directory:'/home/fixture/AIMatterLab',offset})));
          await page.screenshot({path:path.join(out,name+'-reopened-history.png'),animations:'disabled'});
        }
      }
      const reviewed=(await requests()).filter(row=>row.method===reviewMethod).map(row=>row.data);
      assert.deepEqual(reviewed,Array.from({length:reviewed.length},()=>({...target,directory:'/home/fixture/AIMatterLab'})));
      const writes=await page.evaluate(()=>window.__test.consoleCalls.filter(row=>[
       'compute.managed.configureService','compute.managed.publish','compute.sshService.connect','compute.resourceWorkspace.confirm'
      ].includes(row.method)));
      assert.deepEqual(writes,[]);
      const receipt={rendererRequests:await requests(),confirmedMigrations:await performed()};
      if(context.application&&process.env.STUDIO_FRONTEND_NATIVE_UPGRADE_IPC==='1'){
        receipt.mainRequests=await context.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].upgradeIpcRequests);
        assert.deepEqual(receipt.mainRequests,receipt.rendererRequests);
      }
      await writeFile(path.join(out,name+'.json'),JSON.stringify(receipt,null,2)+'\n');
    });
  }
}

export async function frontendResourceConsoleCases({check,out}) {
  await check('resource-console-discovery-recovery-checks-and-retries-original-service',async (page,capture)=>{
    await mount(page,{workspaceRecovery:true});
    const detail=page.getByTestId('compute-console-detail');
    const console=page.getByTestId('compute-resource-console');
    const prepare=detail.getByRole('button',{name:'准备作业服务',exact:true});
    const target={connectionId:'connection-b',profileId:'profile-b',profileVersion:1};
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    await console.locator('[data-resource-key="connection-b"]').click();
    await prepare.click();
    await console.getByText(/ssh_service_discovery_unconfirmed.*@compute\.console-prepare-service/).waitFor();
    await capture('original-ssh-console-discovery-failure');
    await detail.getByTestId('ssh-service-review-workspace').click();
    const review=page.getByRole('dialog',{name:'核对原工作区与作业服务',exact:true});
    const observation=review.getByTestId('ssh-service-workspace-discovery');
    await observation.getByText('工作区布局或访问权限尚未核对。',{exact:true}).waitFor();
    assert.equal(await observation.getAttribute('data-status'),'unknown');
    assert.equal(await review.getByTestId('resource-workspace-confirm').count(),0);
    await review.getByText('fixture@graphics.invalid',{exact:true}).waitFor();
    await capture('original-ssh-console-discovery-unknown');
    const directory=review.getByTestId('resource-workspace-path');
    const preview=review.getByTestId('resource-workspace-preview');
    await directory.fill('/home/fixture/Original data');
    await page.evaluate(()=>{window.__test.workspacePreviewError='ssh_workspace_timeout';});
    await preview.click();
    await review.getByText(/工作区核对超时。可在原 SSH 连接上重试目录检查。 \[[^\s@]+@compute\.workspace-preview\]/).waitFor();
    assert.equal(await directory.inputValue(),'/home/fixture/Original data');
    assert.equal(await review.getByTestId('resource-workspace-confirm').count(),0);
    await capture('original-ssh-console-discovery-timeout');
    await page.evaluate(()=>{delete window.__test.workspacePreviewError;});
    await preview.click();
    await review.getByText('/srv/original-job-service',{exact:true}).waitFor();
    assert.equal(await observation.getAttribute('data-status'),'existing');
    await capture('original-ssh-console-discovery-matched');
    await review.getByTestId('resource-workspace-confirm').click();
    await review.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.__test.consoleCalls.filter(row=>row.method==='compute.managed.configureService').map(row=>row.data)),[target]);
    await prepare.click();
    await detail.getByRole('button',{name:'准备作业服务',exact:true}).waitFor({state:'detached'});
    const receipt=await page.evaluate(()=>window.__test.consoleCalls.filter(row=>row.method.startsWith('compute.resourceWorkspace.')||row.method==='compute.managed.configureService'));
    assert.deepEqual(receipt.filter(row=>row.method==='compute.managed.configureService').map(row=>row.data),[target,target]);
    const corrected={...target,directory:'/home/fixture/Original data'};
    assert.deepEqual(receipt.filter(row=>row.method==='compute.resourceWorkspace.preview').map(row=>row.data),[target,corrected,corrected]);
    assert.deepEqual(receipt.filter(row=>row.method==='compute.resourceWorkspace.confirm').map(row=>row.data),[{...target,confirmationId:'fixture-original-workspace'}]);
    await writeFile(path.join(out,'original-ssh-console-discovery-receipt.json'),JSON.stringify(receipt,null,2));
  });
  await check('resource-console-independent-unregistered-ssh-reviews-original-login-without-service-write',async (page,capture)=>{
    await mount(page,{workspaceRecovery:true});
    const detail=page.getByTestId('compute-console-detail');
    const target={connectionId:'connection-b',profileId:'profile-b',profileVersion:1};
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    await page.getByTestId('compute-resource-console').locator('[data-resource-key="connection-b"]').click();
    await detail.getByRole('button',{name:'服务配置',exact:true}).click();
    const settings=page.getByTestId('ssh-service-settings');
    await settings.getByTestId('ssh-service-registration').getByText('未登记',{exact:true}).waitFor();
    await settings.getByTestId('ssh-service-setup').waitFor();
    await settings.getByTestId('ssh-service-review-workspace').waitFor();
    assert.equal(await settings.getByTestId('ssh-service-connection').inputValue(),target.connectionId);
    assert.equal(await settings.getByTestId('ssh-service-stop').count(),0,'a failed discovery without an active service has nothing to stop');
    await page.evaluate(()=>{window.__test.workspaceDiscovery='ambiguous';});
    await settings.getByTestId('ssh-service-review-workspace').click();
    const review=page.getByRole('dialog',{name:'核对原工作区与作业服务',exact:true});
    const observation=review.getByTestId('ssh-service-workspace-discovery');
    await observation.getByText(/此工作区的旧服务归属仍待核对/).waitFor();
    assert.equal(await observation.getAttribute('data-status'),'ambiguous');
    assert.equal(await review.getByTestId('resource-workspace-confirm').count(),0);
    await review.getByTestId('resource-workspace-preview').click();
    await page.waitForFunction(()=>window.__test.consoleCalls.filter(row=>row.method==='compute.resourceWorkspace.preview').length===2);
    await observation.getByText(/请在原终端检查此目录的登记后重试/).waitFor();
    assert.equal(await observation.getAttribute('data-status'),'ambiguous');
    assert.equal(await review.getByTestId('resource-workspace-confirm').count(),0);
    await capture('original-ssh-independent-ambiguous');
    await review.getByRole('button',{name:'返回作业服务',exact:true}).click();
    await review.waitFor({state:'detached'});
    assert.equal(await settings.getByTestId('ssh-service-connection').inputValue(),target.connectionId);
    assert.equal(await settings.getByTestId('ssh-service-stop').count(),0);
    await capture('original-ssh-independent-unregistered');
    const receipt=await page.evaluate(()=>window.__test.consoleCalls.filter(row=>row.method.startsWith('compute.resourceWorkspace.')||row.method.startsWith('compute.sshService.')||row.method==='compute.managed.configureService'));
    assert.deepEqual(receipt.filter(row=>row.method==='compute.resourceWorkspace.preview').map(row=>row.data),[target,{...target,directory:'/home/fixture/AIMatterLab'}]);
    assert(!receipt.some(row=>['compute.sshService.connect','compute.sshService.disconnect','compute.managed.configureService','compute.resourceWorkspace.confirm'].includes(row.method)));
    await writeFile(path.join(out,'original-ssh-independent-discovery-receipt.json'),JSON.stringify(receipt,null,2));
  });
  if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-ops-resource-console-receipt',async page=>{
    await mount(page);
    const console=page.getByTestId('compute-resource-console'),detail=page.getByTestId('compute-console-detail'),edge=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    await detail.getByRole('heading',{name:'材料中心',exact:true}).waitFor();
    const disclosure=detail.locator('summary').filter({hasText:'项目的 SSH 终端授权'});
    await edge('ops.resources.detail','ops.resources.project','项目的 SSH 终端授权',async()=>{await disclosure.click();await detail.getByRole('combobox',{name:'计算项目'}).selectOption('fixture-project');});
    await edge('ops.resources.project','ops.resources.detail','折叠',()=>disclosure.click());
    const channel=detail.locator('li').filter({hasText:'材料结构分析'});
    await page.evaluate(()=>{const previous=window.studio.invoke;window.studio.invoke=async(method,data)=>{
      if(method==='compute.console.release')await new Promise(resolve=>window.__test.completeRelease=resolve);
      return previous(method,data);
    };});
    await edge('ops.resources.detail','ops.resources.confirm','释放',async()=>{await channel.getByRole('button',{name:'释放',exact:true}).click();await page.getByTestId('compute-console-confirm').waitFor();});
    await edge('ops.resources.confirm','ops.resources.pending','断开主连接／断开服务连接／释放通道',async()=>{await page.getByTestId('compute-console-confirm').press('Enter');await page.waitForFunction(()=>!!window.__test.completeRelease);});
    await edge('ops.resources.pending','ops.resources','已确认回执',async()=>{await page.evaluate(()=>window.__test.completeRelease());await channel.waitFor({state:'detached'});});
    assert.equal(await console.locator('[data-resource-key="connection-a"]').getAttribute('aria-current'),'true');
  });
  if(process.env.STUDIO_FSM_CAPTURE==='1')await check('fsm-resource-chooser-ssh-import-edit-and-discard',async page=>{
    await mount(page);
    await page.evaluate(()=>{
      const old=window.studio.invoke;
      const fixture=window.__test.chooserFsm={calls:[],profiles:[]};
      window.studio.invoke=async(method,data)=>{
        if(!['compute.profiles.list','compute.profiles.save','compute.profiles.inventory','ssh.existing','ssh.import'].includes(method))return old(method,data);
        fixture.calls.push(method);
        if(method==='compute.profiles.list')return {profiles:fixture.profiles,defaults:{distribution:'Fixture WSL',root:'/fixture/worker',port:8767,ssh_client:'ssh.exe'}};
        if(method==='compute.profiles.inventory')return {distributions:['Fixture WSL']};
        if(method==='ssh.existing')return [{ref:'fixture',label:'Fixture login'}];
        if(method==='ssh.import')return {name:'Imported fixture',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh.exe',identity_file:'',proxy_jump:[],via:[]};
        await new Promise(resolve=>fixture.finishSave=resolve);
        const saved={...data,id:'fixture-imported',version:1};fixture.profiles=[saved];return saved;
      };
    });
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    const resources=page.getByTestId('compute-resource-console');
    await resources.getByRole('button',{name:'添加或配置连接',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'连接计算资源'}),form=dialog.getByTestId('compute-profile-editor');
    const addLocal=dialog.getByTestId('compute-choice-local'),cancel=form.getByRole('button',{name:'取消',exact:true});
    const edge=(from,to,button,action)=>captureTransition(page,{from:'ops.chooser'+from,to:'ops.chooser'+to,button,action});
    await addLocal.waitFor();await page.waitForFunction(()=>!document.querySelector('[data-testid="compute-choice-local"]').disabled);
    await edge('','.wslEditor','添加本地 WSL',async()=>{await addLocal.press('Enter');await form.getByTestId('compute-profile-distribution').waitFor();});
    await edge('.wslEditor','','返回连接列表／取消',async()=>{await cancel.click();await addLocal.waitFor();});
    await edge('','.sshEditor','手动填写 SSH',async()=>{await dialog.getByTestId('compute-choice-ssh').click();await form.getByTestId('compute-profile-host').waitFor();});
    await form.getByTestId('compute-profile-name').fill('Unsaved fixture');
    const discard=page.getByRole('dialog',{name:'放弃连接修改'});
    await edge('.sshEditor','.discard','返回连接列表／取消／关闭',async()=>{await cancel.click();await discard.waitFor();});
    await edge('.discard','.sshEditor','取消确认',async()=>{
      await discard.getByRole('button',{name:'取消',exact:true}).click();await discard.waitFor({state:'detached'});
      assert.equal(await form.getByTestId('compute-profile-name').inputValue(),'Unsaved fixture');
    });
    await cancel.click();await discard.waitFor();
    await edge('.discard','','确认放弃（返回）',async()=>{await discard.getByRole('button',{name:'放弃修改'}).click();await addLocal.waitFor();});
    const sources=dialog.getByRole('combobox',{name:'选择连接来源'});
    await edge('','.import','导入已有 SSH',async()=>{await dialog.getByTestId('compute-import-ssh').click();await sources.waitFor();});
    await edge('.import','.sshEditor','选择连接来源',async()=>{await sources.selectOption('fixture');await form.waitFor();assert.equal(await form.getByTestId('compute-profile-name').inputValue(),'Imported fixture');});
    await edge('.sshEditor','.saving','保存连接',async()=>{await form.getByRole('button',{name:'保存连接',exact:true}).click();await form.getByRole('button',{name:'保存中…'}).waitFor();});
    const row=dialog.getByTestId('saved-compute-profile');
    await edge('.saving','','保存成功',async()=>{await page.evaluate(()=>window.__test.chooserFsm.finishSave());await row.waitFor();});
    const removal=page.getByRole('dialog',{name:'删除保存的连接'});
    await edge('','.remove','删除保存的连接',async()=>{await row.getByTestId('compute-profile-delete').click();await removal.waitFor();});
    await edge('.remove','','取消',async()=>{await removal.getByRole('button',{name:'取消',exact:true}).click();await removal.waitFor({state:'detached'});});
    assert.equal(await row.count(),1);
    assert.equal(await page.evaluate(()=>window.__test.chooserFsm.calls.filter(m=>m==='compute.profiles.save').length),1);
  });
  await check('resource-console-failed-read-preserves-selected-snapshot',async(page,capture)=>{
    await mount(page);
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    const console=page.getByTestId('compute-resource-console'),refresh=console.getByTestId('compute-console-refresh');
    const local=console.locator('[data-resource-key="wsl:profile-local:3"]');
    await local.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="compute-console-refresh"]:not([aria-busy="true"])'));
    await page.evaluate(()=>{
      const f=window.__test,standard=window.studio.invoke,local=f.consoleSnapshot.resources[2];
      local.localGeneration=null;local.service.status='offline';
      f.consoleDiagnostics=[];
      window.studio.invoke=async(method,data)=>{
        if(method==='diagnostics.frontendError'){f.consoleDiagnostics.push(data);return {recorded:true};}
        if(f.failConsoleRead&&['compute.console.snapshot','compute.console.refresh'].includes(method))throw Error('Synthetic status failure');
        if(f.holdConsoleRead&&method==='compute.console.refresh')await new Promise(resolve=>{f.finishConsoleRead=resolve;});
        return standard(method,data);
      };
    });
    await refresh.click();await local.click();
    const attach=console.getByRole('button',{name:'连接现有服务',exact:true});
    await attach.waitFor();
    assert.equal(await attach.isEnabled(),true);
    const timestamp=await console.locator('.compute-console-heading time').getAttribute('datetime');
    await page.evaluate(()=>{window.__test.failConsoleRead=true;});
    await refresh.click();
    const error=console.getByTestId('compute-console-read-error');
    await error.waitFor();
    assert.equal(await refresh.count(),1);
    assert.equal(await console.locator('.compute-console-heading').getByTestId('compute-console-refresh').count(),0);
    assert.match(await error.innerText(),/暂时无法获取最新状态；保留最近观测。/);
    assert.match(await error.innerText(),/@compute\.console-refresh-detail\]/);
    assert.deepEqual(await page.evaluate(()=>window.__test.consoleDiagnostics),[{edgeId:'compute.console-refresh-detail',message:'Synthetic status failure'}]);
    assert.equal(await console.getAttribute('data-observation'),'stale');
    assert.equal(await local.getAttribute('aria-current'),'true');
    assert.equal(await console.locator('.compute-console-heading time').getAttribute('datetime'),timestamp);
    assert.equal(await attach.isDisabled(),true);
    await capture('compute-resource-console-stale-read');
    await page.evaluate(()=>{
      const f=window.__test;f.failConsoleRead=false;f.holdConsoleRead=true;f.consoleSnapshot.checkedAt+=1000;
    });
    await captureTransition(page,{from:'ops.resources.stale',to:'ops.resources.refresh',button:'重试读取状态',action:async()=>{
      await error.getByRole('button',{name:'重试读取状态',exact:true}).press('Enter');
      const reading=error.getByRole('button',{name:'正在读取状态…',exact:true});
      await reading.waitFor();assert.equal(await reading.getAttribute('aria-busy'),'true');
    }});
    await page.waitForFunction(()=>typeof window.__test.finishConsoleRead==='function');
    await captureTransition(page,{from:'ops.resources.refresh',to:'ops.resources',button:'刷新成功',action:async()=>{
      await page.evaluate(()=>{window.__test.holdConsoleRead=false;window.__test.finishConsoleRead();});
      await error.waitFor({state:'detached'});
    }});
    assert.equal(await refresh.evaluate(node=>node===document.activeElement),true);
    assert.equal(await console.getAttribute('data-observation'),'complete');
    assert.equal(await local.getAttribute('aria-current'),'true');
    assert.notEqual(await console.locator('.compute-console-heading time').getAttribute('datetime'),timestamp);
    assert.equal(await attach.isEnabled(),true);
    assert.equal(await page.evaluate(()=>window.__test.consoleCalls.filter(call=>call.method==='compute.console.attachLocal').length),0);
  });

  await check('hosted-ssh-verification-pending',async page=>{
    await mount(page);
    await page.evaluate(()=>{
      const original=window.studio.invoke;
      window.__test.verificationPending=true;
      window.studio.invoke=async(method,data)=>{
        if(method==='compute.managed.snapshot'){
          if(window.__test.failManagedObservation)throw Error('Synthetic managed SSH status read failure');
          const verificationPending=window.__test.verificationPending;
          return {resources:[{kind:'ssh',resourceId:'ssh:profile-a',profileId:'profile-a',profileVersion:2,connectionId:'connection-a',
            name:'Fixture SSH',serviceStatus:'ready',serviceReady:!verificationPending,verificationPending}],conversations:[],sources:[]};
        }
        return original(method,data);
      };
      window.dispatchEvent(new Event('focus'));
    });
    const footer=page.getByTestId('current-compute-resource-status');
    await footer.getByText(/Fixture SSH.*作业服务 待核对/).waitFor();
    assert.equal(await footer.locator('i.online').count(),0);
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    await page.getByTestId('compute-resource-console').waitFor();
    await page.evaluate(()=>{
      window.__test.verificationPending=false;
      window.dispatchEvent(new Event('focus'));
    });
    await footer.getByText(/Fixture SSH.*作业服务 可用/).waitFor();
    assert.equal(await footer.locator('i.online').count(),1);
    await page.evaluate(()=>{
      window.__test.failManagedObservation=true;
      window.dispatchEvent(new Event('focus'));
    });
    const pending=page.getByTestId('managed-resources-pending');
    await pending.waitFor();
    await footer.getByText(/Fixture SSH.*状态待核对/).waitFor();
    assert.equal(await footer.locator('i.online').count(),0);
    const configure=page.getByTestId('compute-resource-console').getByRole('button',{name:'添加或配置连接',exact:true});
    await configure.click();
    const saved=page.locator('[data-testid="saved-compute-profile"][data-profile-id="profile-a"]');
    const choice=saved.getByRole('button',{name:'核对原连接',exact:true});
    await choice.waitFor();
    await choice.hover();
    await page.getByRole('tooltip').filter({hasText:'connection-a'}).waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>{window.__test.failManagedObservation=false;});
    await pending.getByRole('button',{name:'重试',exact:true}).click();
    await pending.waitFor({state:'detached'});
    await footer.getByText(/Fixture SSH.*作业服务 可用/).waitFor();
    await configure.click();
    await saved.getByRole('button',{name:'继续原连接',exact:true}).waitFor();
  });
  await check('resource-console-desktop',async(page,capture)=>{
    if(process.env.STUDIO_FSM_CAPTURE==='1')await page.emulateMedia({reducedMotion:'reduce'});
    await mount(page);
    const console=page.getByTestId('compute-resource-console');
    const detail=page.getByTestId('compute-console-detail');
    await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
    await detail.getByRole('heading',{name:'材料中心',exact:true}).waitFor();
    assert.match(await detail.innerText(),/SSH 认证主连接[\s\S]*私有作业服务[\s\S]*托管 Shell 容量 2\/4/);
    assert.match(await detail.innerText(),/材料结构分析[\s\S]*Codex · 材料项目[\s\S]*已分配/);
    assert.match(await detail.innerText(),/相变数据核验[\s\S]*Kimi · 未绑定项目[\s\S]*释放中/);
    assert.equal(await page.locator('.agent-panel:visible').count(),0);
    await capture('compute-resource-console-dark');
    await captureState(page,'ops.resources.detail','已选 SSH 的主连接、托管服务、通道和项目授权入口');

    const serviceLease=detail.locator('li').filter({hasText:'相变数据核验'});
    await page.waitForFunction(()=>document.querySelector('[data-testid="compute-console-refresh"]:not([aria-busy="true"])'));
    const showServiceWithTerminal=terminalStatus=>page.evaluate(status=>{
      const f=window.__test,resource=f.consoleSnapshot.resources[0];
      const allocation=resource.channels.find(channel=>channel.leaseId==='lease-k');
      f.originalServiceVerification??=structuredClone(allocation);
      if(status==='restore')Object.assign(allocation,f.originalServiceVerification,{serviceContext:false,terminalStatus:null});
      else Object.assign(allocation,{status:'assigned',serviceOnly:true,serviceContext:true,sessionId:null,terminalStatus:status});
      f.events.forEach(listener=>listener({method:'studio/managedActivity'}));
    },terminalStatus);
    await showServiceWithTerminal('preparing');
    await serviceLease.getByText('托管 Shell · 准备中',{exact:true}).waitFor();
    assert.match(await serviceLease.locator('.compute-console-channel-type').innerText(),/^服务上下文\s+托管 Shell · 准备中$/);
    await serviceLease.getByText('已分配',{exact:true}).waitFor();
    await showServiceWithTerminal('lost');
    await serviceLease.getByText('托管 Shell · 失联',{exact:true}).waitFor();
    await serviceLease.getByText('已分配',{exact:true}).waitFor();
    assert.doesNotMatch(await serviceLease.innerText(),/terminal-lease-k/);
    await capture('compute-resource-console-service-with-lost-shell');
    const serviceConfirmation=page.getByRole('dialog',{name:'释放会话通道'});
    await captureTransition(page,{from:'ops.resources.detail',to:'ops.resources.confirm',button:'释放',action:async()=>{
      await serviceLease.getByRole('button',{name:'释放',exact:true}).click();
      await serviceConfirmation.getByText('此操作解除该会话的服务分配并关闭它的专属 Shell。已提交作业继续运行。',{exact:true}).waitFor();
    }});
    await capture('compute-resource-console-release-service-and-shell');
    await serviceConfirmation.getByRole('button',{name:'取消',exact:true}).press('Enter');
    await showServiceWithTerminal(null);
    await serviceLease.getByText('托管 Shell · 失联',{exact:true}).waitFor({state:'hidden'});
    await serviceLease.getByRole('button',{name:'释放',exact:true}).click();
    await serviceConfirmation.getByText('此操作解除该会话的服务分配。已提交作业继续运行。',{exact:true}).waitFor();
    await serviceConfirmation.getByRole('button',{name:'取消',exact:true}).press('Enter');
    await showServiceWithTerminal('restore');
    await serviceLease.getByText('释放中',{exact:true}).waitFor();

    await detail.getByText('项目的 SSH 终端授权',{exact:true}).click();
    await captureState(page,'ops.resources.project','SSH 终端按项目的授权设置');
    await detail.getByRole('combobox',{name:'计算项目'}).selectOption('fixture-project');
    await detail.getByRole('button',{name:'禁止终端',exact:true}).click();
    await detail.getByText('项目已明确禁止',{exact:true}).waitFor();
    await detail.getByRole('button',{name:'允许终端',exact:true}).click();
    await detail.getByText('项目已明确允许',{exact:true}).waitFor();

    const original=detail.locator('li').filter({hasText:'材料结构分析'});
    await original.getByRole('button',{name:'释放',exact:true}).click();
    const confirm=page.getByRole('dialog',{name:'释放会话通道'});
    await confirm.getByText('材料中心 · connection-a / 材料结构分析',{exact:true}).waitFor();
    await confirm.getByRole('button',{name:'取消',exact:true}).press('Enter');
    assert.equal(await original.count(),1);
    await original.getByRole('button',{name:'释放',exact:true}).click();
    await page.getByTestId('compute-console-confirm').click();
    await original.waitFor({state:'hidden'});
    assert.equal(await detail.getByText('相变数据核验',{exact:true}).count(),1);

    await console.locator('[data-resource-key="wsl:profile-local:3"]').click();
    await detail.getByText('本地 WSL 作业服务',{exact:true}).waitFor();
    await detail.getByText('服务上下文',{exact:true}).waitFor();
    assert.doesNotMatch(await detail.innerText(),/SSH 认证主连接|托管 Shell 容量/);
    await detail.getByRole('button',{name:'断开服务连接',exact:true}).click();
    await page.getByTestId('compute-console-confirm').click();
    await detail.getByText('未连接',{exact:true}).waitFor();
    await detail.getByRole('button',{name:'连接现有服务',exact:true}).click();
    await detail.getByText('在线',{exact:true}).waitFor();
    await console.locator('[data-resource-key="connection-b"]').click();
    await detail.getByText('未配置',{exact:true}).waitFor();
    await capture('compute-resource-console-human-terminals');
    await detail.getByRole('button',{name:'交给工作台管理',exact:true}).click();
    const review=page.getByTestId('resource-workspace-review');
    await review.getByText('fixture@graphics.invalid',{exact:true}).waitFor();
    assert.equal(await review.getByTestId('resource-workspace-resolved').innerText(),'/home/fixture/AIMatterLab');
    assert.equal(await page.evaluate(()=>window.__test.consoleCalls.some(row=>row.method==='compute.managed.publish')),false);
    await review.getByRole('button',{name:'确认并交接',exact:true}).click();
    await review.waitFor({state:'hidden'});
    await detail.getByText('工作台托管中',{exact:true}).waitFor();
    await detail.getByTestId('resource-workspace-root').waitFor();
    await detail.getByRole('button',{name:'准备作业服务',exact:true}).click();
    await detail.getByText('在线',{exact:true}).nth(3).waitFor();

    const absentTerminal=page.getByText('原终端当前不可用，请核对连接。',{exact:true});
    const openHumanB=detail.locator('li').filter({hasText:'human-b'}).getByRole('button',{name:'打开原终端',exact:true});
    const terminalMethods=['compute.sshConnection.open','compute.sshConnection.authRead','compute.sshConnection.openShell','sharedTerminal.open','sharedTerminal.read','compute.resource.activate'];
    const terminalCalls=()=>page.evaluate(methods=>window.__test.consoleCalls.filter(row=>methods.includes(row.method)),terminalMethods);
    await page.evaluate(()=>{window.__test.humanBOverride={owner:'agent',ownerEpoch:2};});
    await openHumanB.click();
    await absentTerminal.waitFor();
    assert.deepEqual(await terminalCalls(),[]);
    await capture('compute-resource-console-stale-terminal');

    await page.evaluate(()=>{
      const f=window.__test;
      f.plainTerminal={alive:false};
      f.consoleSnapshot.standalone=[{sessionId:'plain-human',mode:'interactive',kind:'local',owner:'human',status:'online',checkedAt:Date.now()}];
      f.events.forEach(listener=>listener({method:'studio/managedActivity'}));
    });
    await console.locator('.compute-console-standalone').getByRole('button',{name:'打开原终端',exact:true}).click();
    await page.getByText(/^原终端当前不可用，请核对连接。 \[[^\s@]+@compute\.console-open-terminal\]$/).waitFor();
    assert.deepEqual(await terminalCalls(),[]);

    await page.evaluate(()=>{window.__test.humanBOverride=undefined;});
    await openHumanB.click();
    await page.waitForFunction(()=>window.__test.consoleCalls.some(row=>row.method==='sharedTerminal.read'&&row.data.sessionId==='human-b'));
    const opened=await terminalCalls();
    assert.ok(opened.length>0);
    assert.ok(opened.every(row=>row.method==='sharedTerminal.read'&&row.data.sessionId==='human-b'));

    await detail.getByRole('button',{name:'断开主连接',exact:true}).click();
    await page.getByTestId('compute-console-confirm').click();
    await detail.getByText('未连接',{exact:true}).waitFor();
    assert.equal(await console.locator('[data-resource-key="ssh:profile-b:7"]').getAttribute('aria-current'),'true');
    await detail.getByRole('heading',{name:'图形中心',exact:true}).waitFor();
    await console.locator('[data-resource-key="connection-a"]').click();
    await detail.getByText('在线',{exact:true}).first().waitFor();

    await console.getByRole('button',{name:'添加或配置连接',exact:true}).click();
    await page.getByTestId('open-compute-resource-console').click();
    await console.getByRole('heading',{name:'计算资源',exact:true}).waitFor();
    await page.locator('nav:visible').getByRole('button',{name:'设置',exact:true}).click();
    await page.getByRole('dialog',{name:'工作台设置'}).getByRole('button',{name:'计算连接',exact:true}).click();
    await page.getByTestId('settings-connect-resources').click();
    await page.getByRole('dialog',{name:'工作台设置'}).waitFor({state:'hidden'});
    await console.getByRole('heading',{name:'计算资源',exact:true}).waitFor();
    await detail.locator('li').filter({hasText:'相变数据核验'}).getByRole('button',{name:'打开会话',exact:true}).click();
    await page.waitForFunction(()=>window.__test.consoleCalls.some(row=>row.method==='conversation.select'&&row.data.id==='kimi:kimi-thread'));
    const writes=await page.evaluate(()=>window.__test.consoleCalls.filter(row=>['compute.console.release','compute.console.disconnectSsh','compute.console.projectAccess','compute.console.attachLocal','compute.console.detachLocal','compute.resourceWorkspace.preview','compute.resourceWorkspace.confirm','compute.managed.publish','compute.managed.configureService','conversation.select'].includes(row.method)));
    assert.deepEqual(writes,[
      {method:'compute.console.projectAccess',data:{profileId:'profile-a',profileVersion:2,connectionId:'connection-a',projectId:'fixture-project',allowed:false}},
      {method:'compute.console.projectAccess',data:{profileId:'profile-a',profileVersion:2,connectionId:'connection-a',projectId:'fixture-project',allowed:true}},
      {method:'compute.console.release',data:{resourceId:'ssh:profile-a',connectionId:'connection-a',source:'managed',leaseId:'lease-a',provider:'codex',threadId:'codex-thread'}},
      {method:'compute.console.detachLocal',data:{profileId:'profile-local',profileVersion:3,generation:'wsl-generation',foregroundEpoch:null}},
      {method:'compute.console.attachLocal',data:{profileId:'profile-local',profileVersion:3}},
      {method:'compute.resourceWorkspace.preview',data:{profileId:'profile-b',profileVersion:7,connectionId:'connection-b'}},
      {method:'compute.resourceWorkspace.confirm',data:{profileId:'profile-b',profileVersion:7,connectionId:'connection-b',confirmationId:'fixture-review'}},
      {method:'compute.managed.publish',data:{profileId:'profile-b',profileVersion:7,connectionId:'connection-b'}},
      {method:'compute.managed.configureService',data:{profileId:'profile-b',profileVersion:7,connectionId:'connection-b'}},
      {method:'compute.console.disconnectSsh',data:{profileId:'profile-b',profileVersion:7,connectionId:'connection-b'}},
      {method:'conversation.select',data:{id:'kimi:kimi-thread'}}
    ]);
  });

  await check('resource-console-compact',async(page,capture)=>{
    await page.setViewportSize({width:760,height:850});
    await mount(page,{theme:'light',language:'en'});
    const console=page.getByTestId('compute-resource-console');
    const detail=page.getByTestId('compute-console-detail');
    const original=console.locator('[data-resource-key="connection-a"]');
    const originalShell=detail.locator('li').filter({hasText:'材料结构分析'});
    const connect=detail.getByRole('button',{name:'Restore SSH connection',exact:true});
    const partial=console.getByText('Some terminal states could not be verified.',{exact:true});

    async function refreshConnection(status) {
      await page.evaluate(value=>{
        const {consoleSnapshot}=window.__test;
        const resource=consoleSnapshot.resources.find(row=>row.connectionId==='connection-a');
        consoleSnapshot.observation=value==='unknown'?'partial':'complete';
        resource.master.status=value;
        resource.service.status=value;
        resource.capacity=value==='online'?{total:4,occupied:2}:null;
        resource.canDisconnect=value!=='unknown';
        resource.channels[0].status=value==='online'?'assigned':value;
      },status);
      await console.getByTestId('compute-console-refresh').click();
    }

    const entry=page.getByTestId('navigate-compute-resources');
    await entry.click();
    await console.getByRole('heading',{name:'Compute resources',exact:true}).waitFor();
    await console.getByText('Managed shell capacity',{exact:false}).waitFor();
    assert.equal(await console.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);
    await page.mouse.move(700,20);
    await capture('compute-resource-console-light-compact');

    await refreshConnection('unknown');
    await partial.waitFor();
    assert.equal(await original.getAttribute('aria-current'),'true');
    await detail.getByRole('heading',{name:'材料中心',exact:true}).waitFor();
    assert.equal(await detail.getByText('Unconfirmed',{exact:true}).count(),3);
    assert.equal(await detail.getByText('Connection lost',{exact:true}).count(),0);
    assert.equal(await connect.count(),0);
    await originalShell.locator('[title="terminal-lease-a"]').waitFor();

    await refreshConnection('online');
    await partial.waitFor({state:'hidden'});
    await originalShell.getByText('Assigned',{exact:true}).waitFor();
    assert.equal(await original.getAttribute('aria-current'),'true');
    assert.equal(await detail.getByText('Online',{exact:true}).count(),2);
    await originalShell.locator('[title="terminal-lease-a"]').waitFor();

    await refreshConnection('lost');
    await connect.waitFor();
    assert.equal(await original.getAttribute('aria-current'),'true');
    assert.equal(await detail.getByText('Online',{exact:true}).count(),0);
    assert.equal(await detail.getByText('Connection lost',{exact:true}).count(),3);
    await page.mouse.move(700,20);
    await capture('compute-resource-console-refresh-retained');
  },{width:760,height:850});
}
