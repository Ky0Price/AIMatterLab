import {titleReviewToolName} from '../../contracts/agent/conversation-title.mjs';
import {managedComputeCapabilities,workflowDraftToolName} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {codexRuntime} from '../../desktop/platform/codex-runtime.mjs';
import {createHash} from 'node:crypto';
import {observeAdapterInput,observeAdapterPromise,observeMcpInventory,trackNormalizedTurnInputs} from '../sessions/turn-input-manifest.mjs';
import { EventEmitter } from 'node:events';
import { ATTACHMENT_FRAME_BYTES, createJsonlFramer } from './jsonl-frames.mjs';
import path from 'node:path';
import {agentEnvironment} from '../../desktop/platform/agent-environment.mjs';
import {isolationPreparationDiagnostic} from '../../desktop/platform/codex-isolation.mjs';
import {sanitizeTranscript,sanitizeProtocolTranscript,createTranscriptStream} from '../../contracts/agent/transcript-sanitizer.mjs';
import {isCodexVersion} from '../../contracts/agent/codex-version.mjs';
import {frontendFsmToolNames} from '../tools/frontend-fsm.mjs';

export const PROTOCOL_VERSION = '0.165.0-alpha.1.2';
const resourceCatalogFields=new Map([
  ['list_mcp_resources','resources'],
  ['list_mcp_resource_templates','resourceTemplates'],
]);

function validCatalogSelection(args){
  return args!=null&&typeof args==='object'&&!Array.isArray(args)&&
    Object.keys(args).every(key=>['server','cursor'].includes(key)&&(args[key]===null||typeof args[key]==='string'));
}

function nativeCatalogDiscovery(item){
  // Codex labels its aggregate catalog event with its own name; a named lookup
  // uses the actual server name. The isolated server inventory is checked before dispatch.
  return item.server==='codex'&&resourceCatalogFields.has(item.tool)&&
    validCatalogSelection(item.arguments)&&item.arguments.server==null;
}
const accountRequestMessages=Object.freeze({
  'account/read':'账户状态读取失败，请刷新账户状态后重试。',
  'account/login/start':'登录失败，请重新登录。',
  'account/login/cancel':'无法确认取消结果，请刷新账户状态。',
  'account/logout':'Codex 无法退出登录，请刷新账户状态。',
});
const publicAccountFields=(value,fields)=>Object.fromEntries(fields.filter(key=>Object.hasOwn(value,key)&&
  (value[key]===null||['string','boolean'].includes(typeof value[key]))).map(key=>[key,value[key]]));
function publicCodexAccount(result,secrets){
  if(!result||typeof result!=='object'||Array.isArray(result))return {};
  return sanitizeTranscript({...publicAccountFields(result,['requiresOpenaiAuth']),...Object.hasOwn(result,'account')?{
    account:result.account&&typeof result.account==='object'?publicAccountFields(result.account,['type','email','planType','workspaceName','usesCodexManagedCredentials']):null
  }:{}},secrets);
}

function reportedVersion(stdout){
  if(typeof stdout!=='string')return;
  const lines=stdout.replace(/\x1b\[[0-9;]*m/g,'').split(/\r?\n/).map(line=>line.trim());
  const reports=lines.filter(line=>/^codex-cli(?:\s|$)/.test(line));
  if(reports.length===1)return /^codex-cli[ \t]+(\S+)$/.exec(reports[0])?.[1];
}

export function verifyProtocolVersion(version){
  if(isCodexVersion(version))return {baselineVersion:PROTOCOL_VERSION,installedVersion:version,baselineMatch:version===PROTOCOL_VERSION,status:'pending_capability_verification',...version!==PROTOCOL_VERSION?{versionWarning:{code:'STUDIO_CODEX_VERSION_DIFFERENCE',severity:'warning'}}:{}};
  const error=new Error('无法识别 Codex CLI 的版本输出。请检查所选可执行文件，再重新连接。');
  error.code='STUDIO_CODEX_PROTOCOL_MISMATCH';error.stage='version';error.expectedVersion=PROTOCOL_VERSION;error.installedVersion='unrecognized';throw error;
}
function checkedInitialize(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||['userAgent','codexHome','platformFamily','platformOs'].some(key=>typeof value[key]!=='string'||!value[key]||value[key].length>8192)||!path.isAbsolute(value.codexHome))throw Error('Invalid initialize response');
  return value;
}
function validEnvelope(value){return !!value&&typeof value==='object'&&!Array.isArray(value)&&(value.method===undefined||typeof value.method==='string'&&value.method.length>0&&value.method.length<=256)&&(value.id===undefined||typeof value.id==='string'&&value.id.length<=256||typeof value.id==='number'&&Number.isFinite(value.id))&&!(Object.hasOwn(value,'result')&&Object.hasOwn(value,'error'));}
const isNotification=message=>!Object.hasOwn(message,'id')&&!Object.hasOwn(message,'result')&&!Object.hasOwn(message,'error');
function versionFailure(cause){
  if(cause?.code==='ENOENT')return ['cli_not_found','未找到已配置的 CLI。请确认 CLI 安装或更新已完成，再明确重连'];
  if(['EACCES','EPERM'].includes(cause?.code))return ['cli_permission_denied','CLI 无法执行。请检查文件权限或安全策略，再明确重连'];
  if(cause?.code==='ETIMEDOUT'||cause?.killed===true&&cause?.signal==='SIGTERM')return ['cli_version_timeout','读取 CLI 版本超时。请检查 CLI 是否能正常启动，再明确重连'];
  if(Number.isInteger(cause?.code)&&cause.code!==0||typeof cause?.signal==='string')return ['cli_version_exit_failed','CLI 版本命令退出失败。请检查 CLI 是否能正常启动，再明确重连'];
  return ['cli_version_failed','无法读取 CLI 版本。请检查 CLI 安装与可执行文件配置，再明确重连'];
}
function compatibilityFailure(cause,stage,version){
  if(cause?.code==='STUDIO_CODEX_PROTOCOL_MISMATCH')return cause;
  const gates={version:'读取 CLI 版本',isolation_prepare:'检查必需隔离能力和模型能力上限',spawn:'启动 app-server 传输',initialize:'核对 initialize 协议响应',account:'核对登录',account_catalog:'核对账户模型目录',effective_isolation:'回读有效隔离配置、技能与 MCP',lifecycle:'核对当前连接生命周期'};
  const failures={'Installed Codex lacks required isolation controls':'required_isolation_controls_missing','Effective Codex isolation controls do not match':'effective_isolation_mismatch','Native skills remain enabled':'native_skills_enabled','Unscoped MCP capabilities are exposed':'unscoped_mcp_capabilities','Effective model capability snapshot differs':'model_ceiling_mismatch','Invalid initialize response':'invalid_initialize_response'};
  const stageFailures={
    spawn:['app_server_start_failed','请检查所选 CLI 是否能启动 app-server，再明确重连'],
    account:['account_check_failed','请在账号页核对或重新登录 Codex，再明确重连'],
    account_catalog:['account_model_catalog_unavailable','请在官方 Codex 中刷新账户模型目录，再明确重连'],
    lifecycle:['connection_cancelled','请确认当前会话后明确重连'],
  };
  const preparation=isolationPreparationDiagnostic(cause);
  const [failure,hint]=stage==='version'?versionFailure(cause):preparation?[preparation.failure,preparation.hint]:stageFailures[stage]??[failures[cause?.message]||'gate_failed','请检查该 CLI 是否支持所需协议和隔离控制，再明确重连'];
  const error=new Error('Codex 连接失败（'+(gates[stage]||'建立 app-server 连接')+'，'+failure+'）。'+hint+'。会话和计算流程仍保留，未自动重发消息。');
  error.failure=failure;
  if(preparation)error.preparationStep=preparation.step;
  error.code='STUDIO_CODEX_COMPATIBILITY_FAILED';error.stage=stage;error.installedVersion=version||'unrecognized';error.expectedVersion=PROTOCOL_VERSION;return error;
}

export class CodexBridge extends EventEmitter {
  constructor({strictIsolation=false,isolationRoot,isolationDependencies={},launchDependencies={},host=codexRuntime,approvalMode=()=> 'manual'}={}) { super();Object.assign(this,{strictIsolation,isolationRoot,isolationDependencies,launchDependencies,host,approvalMode});this.lifecycle=0;this.isolationReady=false; this.pending = new Map(); this.requests = new Map(); this.next = 1; this.activeTurns=new Set();this.turnIds=new Map();this.settledTurns=new Set();this.threadModels=new Map();this.threadModelProviders=new Map();this.directionTurns=new Map();this.directionAssertCurrent=null;this.directionSignal=null; }
  managedApprovalEnabled(){return ['manual','auto','full'].includes(this.approvalMode());}
  connectionKey(executable,worker,config,options={}){
    return createHash('sha256').update(JSON.stringify([executable,worker?.url,worker?.tokens?.mcp,config,options.authenticationOnly===true,options.historyOnly===true,options.directionOnly===true,!!worker&&this.managedApprovalEnabled()])).digest('hex');
  }
  async start(executable,worker,config={},options={}) {
    const key=this.connectionKey(executable,worker,config,options);
    if(this.starting){await this.starting;return this.start(executable,worker,config,options);}
    if(this.process&&this.contextKey===key)return this.info;
    if(this.activeTurns.size)throw Error('Stop the current reply before reconnecting scientific tools');
    if(this.process)this.close();this.contextKey=key;
    this.managedApprovalAttached=!!worker&&this.managedApprovalEnabled();
    this.starting=this.launch(executable,worker,config,options).finally(()=>{this.starting=null;});
    return this.starting;
  }
  async launch(executable, worker, config = {}, {authenticationOnly=false,historyOnly=false,directionOnly=false,installedVersion,authBinding,assertCurrent=()=>{},signal}={}) {
    this.transcriptSecrets=[worker?.tokens?.mcp];this.transcriptStreams??=new Map();
    const generation=this.lifecycle;let child,version,stage='version';this.isolationReady=false;this.info=null;this.compatibility=null;this.isolationSummary=null;this.isolation=null;
    this.directionAuth=null;this.directionTurnDispatched=false;
    this.directionAssertCurrent=directionOnly?assertCurrent:null;this.directionSignal=directionOnly?(signal??null):null;
    if(directionOnly&&(authenticationOnly||historyOnly||worker))throw Error('Classifier transport must be a separate worker-free connection');
     if(this.host.envImport&&!historyOnly&&!directionOnly){
      const waiting=new AbortController();
      this.envImportWait=waiting;
      try {await this.host.envImport.request(waiting.signal);}
      finally {if(this.envImportWait===waiting)this.envImportWait=null;}
      if(generation!==this.lifecycle)throw Error('已取消启动 Codex。');
    }
    try{
    if(this.host.resolveExecutable){
      const resolved=await this.host.resolveExecutable(executable);
      if(directionOnly&&resolved!==executable){stage='lifecycle';throw Error('Original classifier executable changed');}
      executable=resolved;
     }
    if(generation!==this.lifecycle){stage='lifecycle';throw Error('Codex context launch was cancelled');}
    const { stdout } = await (this.launchDependencies.execute||this.host.execute)(executable, ['--version'], { windowsHide:true, timeout:15000, encoding:'utf8', maxBuffer:65536, env:agentEnvironment('codex'),...directionOnly?{signal}:{} });
    const candidate=verifyProtocolVersion(reportedVersion(stdout));version=candidate.installedVersion;
    if(directionOnly&&installedVersion!==undefined&&version!==installedVersion){stage='lifecycle';throw Error('Original classifier version changed');}
    if(generation!==this.lifecycle){stage='lifecycle';throw Error('Codex context launch was cancelled');}
    if((authenticationOnly||historyOnly||directionOnly)&&(!this.strictIsolation||worker))throw Error('This action requires an isolated connection without scientific tools');
    stage='isolation_prepare';const isolation=this.strictIsolation?await this.host.prepareIsolation(executable,this.isolationRoot,config,worker,{...this.isolationDependencies,...authenticationOnly||historyOnly?{authenticationOnly:true}:{},...directionOnly?{directionOnly:true,signal}:{}}):null;
    if((authenticationOnly||historyOnly)&&isolation?.authenticationOnly!==true)throw Error('Worker-free isolation was not established');
    if(historyOnly){delete isolation.authenticationOnly;isolation.historyOnly=true;}
     if(directionOnly&&(!isolation?.directionOnly||isolation.worker||!authBinding||typeof this.host.initializeDirectionAuth!=='function'))throw Error('Original model transport cannot isolate classification');
     assertCurrent();
    if(generation!==this.lifecycle){stage='lifecycle';throw Error('Codex context launch was cancelled');}
    this.isolation=isolation;
    // Validate AIMatterLab's owned overlay and effective capabilities below. External
    // desktop config can contain unrelated fields from a newer Codex release.
    const args = ['app-server','--listen','stdio://',...this.host.overrideArgs({...config,...isolation?.config})];
    const env = agentEnvironment('codex');
    if (worker) {
      if(!isolation)args.push('-c','mcp_servers.gpusampling.enabled=true');
      if(!isolation)args.push('-c', 'mcp_servers.gpusampling.url=' + JSON.stringify(worker.url + '/mcp'),
        '-c', 'mcp_servers.gpusampling.bearer_token_env_var="GSS_MCP_TOKEN"');
      for(const tool of [workflowDraftToolName,'lookup_user_interface_guide',...Object.values(frontendFsmToolNames),'write_shared_terminal','scientific_skill_catalog','read_scientific_skill','inspect_pygas_catalog','read_runtime_guide','read_custom_cv','import_materials_project','create_structure','render_pygas_workflow','propose_custom_cv','present_task','draft_cluster_setup','prepare_cluster_run','prepare_run','resume_run','write_project_input','create_workflow','validate_run','submit_run','cancel_run','reconcile_run','validate_cluster_run','submit_cluster_run','cancel_cluster_run'])
        args.push('-c','mcp_servers.gpusampling.tools.'+tool+'.approval_mode="approve"');
      // These are transport prompts. The main-owned tool still verifies the lease and operation.
      if(this.managedApprovalAttached)for(const tool of [titleReviewToolName,...managedComputeCapabilities.codexDesktopApproval])
        args.push('-c','mcp_servers.gpusampling.tools.'+tool+'.approval_mode="approve"');
      env.GSS_MCP_TOKEN = worker.tokens.mcp;
    }
    stage='spawn';child = (this.launchDependencies.spawnProcess||this.host.spawnProcess)(executable, args, { stdio: ['pipe','pipe','pipe'], windowsHide: true, env,...isolation?{cwd:isolation.cwd}:{} });
    this.process=child;
    // A closed child stdin surfaces EPIPE asynchronously; without a listener the
    // main process would die on an unhandled 'error' event.
    if(typeof child.stdin?.on==='function')child.stdin.on('error', error => {if(this.process===child)this.emit('diagnostic','Codex stdin unavailable (' + String(error?.code || error) + '); reconnect explicitly.');});
    child.on('error', () => {if(this.process===child){if(!this.info)stage='spawn';this.close({reason:'transport_error',message:'Codex app-server transport failed; reconnect explicitly. The conversation is preserved.'});}});
    child.on('exit', (code, signal) => {
      if(this.process!==child)return;
      this.fail(new Error('Codex disconnected (' + (signal || code) + ')'));
      this.process = null;
      this.emit('event', { method: 'studio/codexDisconnected', params: { code, signal } });
    });
    this.process.stderr.on('data', data => this.emit('diagnostic', this.strictIsolation?'Isolated Codex diagnostic received (contents withheld)':sanitizeTranscript(data.toString().slice(-4000),this.transcriptSecrets)));
    // readline buffers a whole line before any guard could run; the bounded framer
    // rejects an oversized frame without retaining more than its bound.
    const framer = createJsonlFramer({
      maxBytes: directionOnly?256*1024:ATTACHMENT_FRAME_BYTES,
      onFrame: line => {
        if(this.process!==child)return;
        let message;
        try { message = JSON.parse(line);if(!validEnvelope(message))throw Error('Invalid Codex envelope'); } catch {
          this.close({reason:'malformed_protocol',message:'Malformed Codex JSONL; reconnect explicitly. The conversation is preserved.'});return;
        }
        this.receive(message);
      },
      onOversize: bytes => {if(this.process===child)this.close({reason:'oversized_frame',message:directionOnly?'Isolated interpretation frame exceeded its limit':'Codex JSONL frame exceeded the 24 MiB attachment envelope (' + bytes + ' bytes); reconnect explicitly. The conversation is preserved.'});}
    });
    this.framer = framer;
    this.process.stdout.on('data', chunk => {if(this.process===child)framer.feed(chunk);});
      stage='initialize';const info = await this.rawRequest('initialize', {
        clientInfo: { name: 'aimatterlab', title: 'AIMatterLab', version: this.host.version },
        ...this.host.initializeAuth||directionOnly?{capabilities:{experimentalApi:true}}:{}
      });
      if(generation!==this.lifecycle||this.process!==child){stage='lifecycle';throw Error('Codex context launch was cancelled');}
      if(isolation)checkedInitialize(info);
      this.send({ method: 'initialized', params: {} });
      if(directionOnly||this.host.initializeAuth&&!authenticationOnly&&!historyOnly){
        stage='account';
        const host=this.host;
        const current=()=>{
          assertCurrent();signal?.throwIfAborted();
          if(generation!==this.lifecycle||this.process!==child||this.host!==host)throw Error('Codex context launch was cancelled');
        };
        const request=(...args)=>{current();return this.rawRequest(...args);};
        const remember=secret=>this.rememberSecret(secret);
        if(directionOnly){
          const binding=await host.initializeDirectionAuth(authBinding,request,remember,current);
          current();
          if(!binding||typeof host.assertDirectionAuth!=='function')throw Error('Independent Codex account is not bound');
          host.assertDirectionAuth(binding);this.directionAuth=binding;
        }else await host.initializeAuth(request,remember,{assertCurrent:current,verifyDirection:!!isolation});
        current();
      }
      let summary;if(isolation){stage='effective_isolation';summary=await this.host.verifyIsolation((...args)=>this.rawRequest(...args),isolation);}
      if(generation!==this.lifecycle||this.process!==child){stage='lifecycle';throw Error('Codex context launch was cancelled');}
      if(isolation){this.recordIsolationSummary(summary);this.isolationReady=true;this.compatibility={...candidate,status:'capabilities_verified',scope:authenticationOnly?'Account operations and public model metadata only; conversations, model calls and scientific tools are unavailable.':'Startup isolation configuration, skills, MCP inventory and model capability ceiling only; no thread, model reply or scientific workflow verified.'};}
      else this.compatibility={...candidate,status:'version_observed',scope:'Version metadata only; isolation capabilities have not been verified.'};
      this.executable=executable;
      this.info={...info,studioCompatibility:this.compatibility,...isolation?{studioIsolation:summary}:{}};
      if(isolation&&!authenticationOnly&&!historyOnly&&!directionOnly&&candidate.versionWarning)this.emit('event',{method:'studio/codexVersionWarning',params:this.compatibility});
      return this.info;
    } catch (error) { if(generation===this.lifecycle&&(!child||this.process===child))this.close();throw compatibilityFailure(error,stage,version); }
  }
  recordIsolationSummary(summary) {
    this.isolationSummary=summary;
    if(this.info)this.info={...this.info,studioIsolation:summary};
    if(this.isolation?.directionOnly)return;
    this.emit('event',{method:'studio/toolsWarning',params:{warnings:summary?.warnings||[],message:'工具清单待核对，可继续讨论并由 Agent 使用已授权终端协助配置。'}});
  }
  assertDirectionConnection(){
    if(!this.process||!this.isolationReady||!this.isolation?.directionOnly||!this.directionAuth)throw Error('Independent classifier connection ended');
    this.directionSignal?.throwIfAborted();
    this.directionAssertCurrent?.();
    this.host.assertDirectionAuth(this.directionAuth);
  }
  rememberSecret(secret){if(typeof secret==='string'&&secret&&!this.transcriptSecrets.includes(secret))this.transcriptSecrets.push(secret);}
  invalidateDirectionSelection(threadId,expected){
    if(expected&&this.directionTurns.get(threadId)!==expected){
      this.host.discardDirectionReview?.(expected);return;
    }
    if(threadId===undefined){
      for(const selection of this.directionTurns.values())this.host.discardDirectionReview?.(selection);
      this.directionTurns.clear();
    }else{
      this.host.discardDirectionReview?.(this.directionTurns.get(threadId));
      this.directionTurns.delete(threadId);
    }
  }
  async recheckDirectionAuth(binding,selection,assertCurrent,signal){
    const {process:child,lifecycle:generation,isolation,host}=this;
    // Use only the original private JSONL transport, not public account RPC.
    const current=()=>{
      if(!child||!isolation||isolation.directionOnly||isolation.historyOnly||isolation.authenticationOnly||
         this.process!==child||this.lifecycle!==generation||this.isolation!==isolation||this.host!==host||!this.isolationReady)
        throw Error('Original Codex connection changed');
      assertCurrent();
    };
    await host.recheckDirectionAuth?.(binding,selection,(...args)=>{current();return this.rawRequest(...args);},current,signal);
  }
  send(value) {
    if (!this.process || this.process.stdin.destroyed) throw new Error('Connect Codex first');
    this.process.stdin.write(JSON.stringify(value) + '\n');
  }
  async prepareChatAccount(assertCurrent){
    const child=this.process,generation=this.lifecycle;
    const check=()=>{
      assertCurrent();
      if(!child||this.process!==child||this.lifecycle!==generation||!this.isolationReady||!this.isolation?.authenticationOnly)throw Error('Codex authentication connection changed');
    };
    const request=async(method,params)=>{
      check();
      const result=await this.rawRequest(method,this.host.constrainedRequest(method,params,this.isolation));
      check();
      return result;
    };
    const verify=async(stage,read)=>{
      try{return await read();}catch(error){check();throw compatibilityFailure(error,stage,this.compatibility?.installedVersion);}
    };
    // Explicit Connect may reuse a subscription. Passive account reads never import it.
    check();
    const account=await verify('account',async()=>{
      const observed=await this.host.initializeAuth?.(request,secret=>this.rememberSecret(secret));
      return observed??await request('account/read',{refreshToken:false});
    });
    check();
    if(account.account&&this.host.needsModelCatalog())await verify('account_catalog',async()=>{
      const listed=new Set();let cursor=null;
      for(let page=0;page<8;page++){
        const result=await request('model/list',{limit:100,...cursor?{cursor}:{}});
        if(!this.host.needsModelCatalog())return;
        if(!Array.isArray(result.data)||result.data.length>100)throw Error('Invalid Codex model list');
        for(const row of result.data)if(typeof row.model==='string')listed.add(row.model);
        cursor=result.nextCursor;if(!cursor)break;
      }
      if(cursor)throw Error('Codex model list exceeds the supported page limit');
      await this.host.readListedCatalog(this.executable,listed,this.isolation.cwd,check);check();
    });
    return account;
  }
  request(method,params={},timeout=120000,{assertCurrent=()=>{}}={}){
    assertCurrent();
    if(!this.isolation?.directionOnly&&['account/login/start','account/logout'].includes(method)){
      this.directionTurns.clear();this.host.accountOperation?.(method);
    }
    const secrets=this.transcriptSecrets??[];
    const result=this.strictIsolation?this.isolatedRequest(method,params,timeout,assertCurrent):this.rawRequest(method,params,timeout);
    return method==='account/read'?result.then(value=>publicCodexAccount(value,secrets)):result;
  }
  async isolatedRequest(method,params,timeout,assertCurrent=()=>{}){
    if(!this.isolationReady||!this.isolation)throw Error('Codex isolation has not been verified');
    const child=this.process,generation=this.lifecycle;if(method==='turn/start'&&this.isolation.catalog&&!this.isolation.directionOnly)params={...params,model:params.model??this.threadModels.get(params.threadId)??this.isolation.defaultModel};const scoped=this.host.constrainedRequest(method,params,this.isolation);
    if(method==='turn/start'&&!this.isolation.directionOnly)trackNormalizedTurnInputs(params.input,scoped.input);
    if(method==='thread/fork'){
      const result=await this.rawRequest(method,scoped,timeout);assertCurrent();
      if(this.process!==child||this.lifecycle!==generation)throw Error('Codex isolation changed during the branch action');
      this.host.assertInstructionSources(result,this.isolation);
      return result;
    }
    if(['thread/start','thread/resume','turn/start','turn/steer'].includes(method)){
      const summary=await this.host.verifyIsolation((...args)=>this.rawRequest(...args),this.isolation,['turn/start','turn/steer'].includes(method)?{threadId:params.threadId,...!this.isolation.directionOnly?{onToolInventory:names=>observeMcpInventory(params.threadId,names)}:{}}:{});
      if(this.process!==child||this.lifecycle!==generation||!this.isolationReady)throw Error('Codex isolated context changed before dispatch');this.recordIsolationSummary(summary);
    }
    assertCurrent();
    if(this.isolation.directionOnly)this.assertDirectionConnection();
    if(method==='turn/start'){
      this.directionTurnDispatched=true;
      if(!this.isolation.directionOnly){
        this.invalidateDirectionSelection(scoped.threadId);
        this.directionTurns.set(scoped.threadId,Object.freeze({model:scoped.model,effort:scoped.effort,modelProvider:this.threadModelProviders.get(scoped.threadId)}));
       }
    }
    if(method==='turn/steer'||method==='turn/interrupt')this.invalidateDirectionSelection(scoped.threadId);
    const result=await this.rawRequest(method,scoped,timeout);assertCurrent();
    if(['thread/start','thread/resume','turn/start','turn/steer'].includes(method)&& (this.process!==child||this.lifecycle!==generation))throw Error('Codex isolated context changed during dispatch');
    if(['thread/start','thread/resume'].includes(method)){try{
      this.host.assertInstructionSources(result,this.isolation);if(this.isolation.catalog&&result.model!==scoped.model)throw Error('Resumed model differs from the AIMatterLab capability ceiling');
      if(typeof result.thread?.id!=='string'||!result.thread.id)throw Error('Codex did not return a verified conversation identity');
      // Complete this thread's MCP initialization before main binds its first lease context.
      const summary=await this.host.verifyIsolation((...args)=>this.rawRequest(...args),this.isolation,{threadId:result.thread.id});
      if(this.process!==child||this.lifecycle!==generation||!this.isolationReady)throw Error('Codex isolated context changed while initializing conversation tools');
      assertCurrent();this.recordIsolationSummary(summary);this.threadModels.set(result.thread.id,scoped.model);this.threadModelProviders.set(result.thread.id,result.modelProvider);
    }catch(error){if(this.process===child&&this.lifecycle===generation)this.close();throw error;}}
    return result;
  }

  rawRequest(method, params = {}, timeout = 120000) {
    const id = this.next++;
    const observation=method==='turn/start'&&!this.isolation?.directionOnly&&observeAdapterInput({threadId:params.threadId,adapter:'codex',input:params.input});
    return observeAdapterPromise(new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + ' timed out')); }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this.send({ id, method, params }); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    }),observation);
  }
  async answerResourceCatalog(message){
    const child=this.process,generation=this.lifecycle,isolation=this.isolation;
    const {threadId,turnId,tool,namespace}=message.params;
    const args=message.params.arguments??{};
    const reply=(success,text)=>{
      if(child&&this.process===child&&this.lifecycle===generation)
        this.send({id:message.id,result:{success,contentItems:[{type:'inputText',text}]}});
    };
    const active=()=>this.isolationReady&&isolation&&this.isolation===isolation&&
      this.turnIds.get(threadId)===turnId&&this.activeTurns.has(threadId);
    if(!active()||!validCatalogSelection(args)||(namespace!=null&&namespace!=='functions')||isolation.authenticationOnly||isolation.historyOnly){
      reply(false,'Catalog request unsupported in this scope; no resource was read.');return;
    }
    const enabled=name=>name==='gpusampling'&&Boolean(isolation.worker);
    if(args.server!=null&&!enabled(args.server)){reply(false,'Unknown MCP server for this conversation.');return;}
    try{
      const params={threadId,detail:'full',limit:100};
      if(args.server!=null)params.serverName=args.server;
      if(args.cursor!=null)params.cursor=args.cursor;
      const inventory=await this.rawRequest('mcpServerStatus/list',params,10000);
      if(!active()){reply(false,'The conversation changed during resource discovery.');return;}
      const field=resourceCatalogFields.get(tool);
      const servers=inventory.data.filter(server=>enabled(server.name)&&(args.server==null||server.name===args.server));
      if(args.server!=null&&!servers.length)throw Error('Requested server unavailable');
      const entries=[];
      for(const server of servers){
        if(Object.hasOwn(server,'runtimeStatus')&&server.runtimeStatus!=='connected')throw Error('MCP server disconnected');
        if(!Array.isArray(server[field]))throw Error('MCP catalog unavailable');
        for(const row of server[field])entries.push({...row,server:server.name});
      }
      const result={[field]:entries};
      if(args.server!=null)result.server=args.server;
      if(inventory.nextCursor)result.nextCursor=inventory.nextCursor;
      reply(true,JSON.stringify(result));
    }catch{reply(false,'The resource catalog could not be read from the current conversation.');}
  }
  receive(message) {
    if(!validEnvelope(message)){this.close({reason:'malformed_protocol',message:'Invalid Codex RPC envelope; reconnect explicitly. The conversation is preserved.'});return;}
    if(message.method==='account/chatgptAuthTokens/refresh'&&message.id!==undefined&&this.host.refreshAuth&&!this.isolation?.historyOnly){
      try{
        if(this.isolation?.directionOnly)this.assertDirectionConnection();
        const result=this.host.refreshAuth(message.params,secret=>this.rememberSecret(secret));
        if(this.isolation?.directionOnly)this.assertDirectionConnection();
        this.send({id:message.id,result});
      }catch{
        if(this.isolation?.directionOnly){this.close({reason:'classifier_account_changed'});return;}
        this.invalidateDirectionSelection();this.send({id:message.id,error:{code:-32000,message:'Native Codex login needs refresh; reconnect explicitly. No message was replayed.'}});
      }return;
    }
    if(message.method==='account/updated'){
      const notification=isNotification(message);
      let retainSelection=false;
       // Only a live, scoped chat selection can wait for a read-only review.
       const scopedChat=this.isolationReady&&this.isolation&&!this.isolation.directionOnly&&!this.isolation.historyOnly&&!this.isolation.authenticationOnly;
       const selection=scopedChat&&this.activeTurns.size===1&&this.directionTurns.size===1?
         this.directionTurns.get(this.activeTurns.values().next().value):undefined;
      try{
        retainSelection=notification&&this.host.preserveDirectionAuth?.(message.params,{
          turnDispatched:this.directionTurnDispatched||this.directionTurns.size>0,selection
        })===true;
      }catch{this.host.resetAuth?.();}
      if(!retainSelection){
        if(!notification)this.host.resetAuth?.();
        this.invalidateDirectionSelection();
        if(this.isolation?.directionOnly){this.close({reason:'classifier_account_changed'});return;}
      }
      // Only the chat UI needs a change signal; never publish native account fields.
      if(!this.isolation?.directionOnly)this.publishTranscriptEvent({method:'account/updated',params:{}});
      return;
    }
    if(message.method==='account/login/completed'){
      const notification=isNotification(message);
      // A null login ID is not a correlation ID. Only the private startup
      // handoff on this process can provisionally claim this exact notice.
      let claimed=false;
      try{
        claimed=notification&&!this.isolationReady&&this.isolation&&!this.directionTurnDispatched&&
          this.host.observeDirectionLoginCompletion?.(message.params)===true;
      }catch{}
      if(claimed)return; // The private handoff is not a user login event.
      if(!this.isolation?.authenticationOnly||!notification){this.host.resetAuth?.();this.invalidateDirectionSelection();}
      if(this.isolation?.directionOnly){this.close({reason:'classifier_account_changed'});return;}
      if(notification)this.publishTranscriptEvent(message);
      return;
    }
    if(this.isolation?.directionOnly&&message.method){
     // A classifier never answers server-side requests (except the same-account
     // native token refresh handled above), or publishes facts into chat history.
     const p=message.params||{},item=p.item;
     if(message.id!==undefined||message.method==='model/rerouted'||
        (message.method==='error'&&(p.willRetry!==true||p.error?.misalignment!=null))||
        message.method==='thread/compacted'||
        /^item\/(?!agentMessage\/delta|reasoning\/|started$|completed$)/u.test(message.method)||
        item&&!['agentMessage','reasoning','userMessage'].includes(item.type)){
      this.close({reason:'classifier_isolation_violation'});return;
     }
     this.emit('directionEvent',message);return;
   }
   if(this.strictIsolation&&message.method&&message.id!==undefined&&/^item\/(commandExecution|fileChange|permissions)/.test(message.method)){
      this.send({id:message.id,error:{code:-32601,message:'Native privileged actions are unavailable in AIMatterLab isolation'}});return;
    }
    if(this.strictIsolation&&message.method==='item/tool/call'&&message.id!==undefined){
      const tool=message.params?.tool;
      if(resourceCatalogFields.has(tool)){void this.answerResourceCatalog(message);return;}
      const name=typeof tool==='string'&&/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(tool)?tool:undefined;
      this.close({reason:'isolation_violation',code:'STUDIO_CODEX_UNSCOPED_TOOL',activityType:'dynamicToolCall',...name?{tool:name}:{},message:'AIMatterLab isolation blocked '+(name||'dynamicToolCall')+'. The workflow and draft are preserved; reconnect explicitly and review results before sending another message.'});return;
    }
    if(this.strictIsolation&&message.method==='item/started'){
      const item=message.params?.item;
      const catalogActivity=item?.type==='dynamicToolCall'&&resourceCatalogFields.has(item.tool);
      const scopedDiscovery=item?.type==='mcpToolCall'&&this.isolationReady&&this.isolation&&
        !this.isolation.authenticationOnly&&!this.isolation.historyOnly&&nativeCatalogDiscovery(item);
      if((['commandExecution','fileChange','imageView','imageGeneration','collabAgentToolCall','subAgentActivity','dynamicToolCall'].includes(item?.type)&&!catalogActivity)||item?.type==='mcpToolCall'&&item.server!=='gpusampling'&&!scopedDiscovery){
        const tool=typeof item.tool==='string'&&/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(item.tool)?item.tool:undefined;
        this.close({reason:'isolation_violation',code:'STUDIO_CODEX_UNSCOPED_TOOL',activityType:item.type,...tool?{tool}:{},message:'AIMatterLab isolation blocked '+(tool||item.type)+'. The workflow and draft are preserved; reconnect explicitly and review results before sending another message.'});return;
      }
    }
    const threadId=message.params?.threadId,turnId=message.params?.turn?.id;
    if(message.method==='turn/started'){
      if(!threadId||!turnId||this.turnIds.has(threadId)||this.settledTurns.has(turnId))return;
      this.activeTurns.add(threadId);this.turnIds.set(threadId,turnId);
    }
    if(message.method==='model/rerouted')this.invalidateDirectionSelection(threadId||undefined);
    if(message.method==='turn/completed'){
      if(this.settledTurns.has(turnId)||this.turnIds.has(threadId)&&this.turnIds.get(threadId)!==turnId)return;
      this.activeTurns.delete(threadId);this.turnIds.delete(threadId);this.invalidateDirectionSelection(threadId);if(turnId)this.settledTurns.add(turnId);
    }
    if(message.params?.turnId&&this.settledTurns.has(message.params.turnId)&&
       (message.id!==undefined||message.method?.startsWith('item/')||message.method==='error'))return;
    if (message.method) {
      if (message.id !== undefined) this.requests.set(String(message.id), message);
      if (message.method === 'serverRequest/resolved') this.requests.delete(String(message.params?.requestId));
      this.publishTranscriptEvent(message);
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(message.id);
    if (message.error) {
      const text=this.isolation?.directionOnly?'Isolated interpretation RPC failed':accountRequestMessages[pending.method]??sanitizeTranscript(message.error.message||'Codex request failed',this.transcriptSecrets);
      const error=new Error(text);error.rpcResponse=true;if(Number.isSafeInteger(message.error.code))error.rpcCode=message.error.code;pending.reject(error);
    }
    else if(this.isolation?.directionOnly)pending.resolve(message.result);
    else pending.resolve(/^thread\/(?:start|resume|read|list|fork|turns\/list|items\/list)$/.test(pending.method)||pending.method==='turn/start'?sanitizeProtocolTranscript(message.result,this.transcriptSecrets,{omitNativeUserImages:true}):message.result);
  }
  publishTranscriptEvent(message,{final=false}={}){
    if(message.method==='account/login/completed'){
      const params=publicAccountFields(message.params??{},['loginId','onboardingEntrypoint']);
      const success=message.params?.success===true;
      message={method:message.method,params:{...params,success,...!success?{error:accountRequestMessages['account/login/start']}:{}}};
    }
    const p=message.params||{},thread=p.threadId;this.transcriptStreams??=new Map();
    if(!final&&typeof p.delta==='string'){
      const key=JSON.stringify([thread,p.turnId,p.itemId,message.method,p.contentIndex,p.summaryIndex]);let stream=this.transcriptStreams.get(key);if(!stream){stream=createTranscriptStream(()=>this.transcriptSecrets||[]);this.transcriptStreams.set(key,stream);}const delta=stream.push(p.delta);if(!delta)return;message={...message,params:{...p,delta}};
    }
    if(['item/completed','turn/completed'].includes(message.method))for(const [key,stream]of this.transcriptStreams){const [owner,turnId,itemId,method,contentIndex,summaryIndex]=JSON.parse(key);if(owner!==thread||turnId!==(p.turn?.id||p.turnId)||message.method==='item/completed'&&itemId!==p.item?.id)continue;this.transcriptStreams.delete(key);const delta=stream.push('',{final:true});if(delta&&!(message.method==='item/completed'&&p.item?.type==='agentMessage'&&method==='item/agentMessage/delta'))this.publishTranscriptEvent({method,params:{threadId:owner,turnId,itemId,delta,...contentIndex!=null?{contentIndex}:{},...summaryIndex!=null?{summaryIndex}:{}}},{final:true});}
    this.emit('event',sanitizeProtocolTranscript(message,this.transcriptSecrets,{omitNativeUserImages:true}));
  }
  respond(id, result) {
    const key = String(id);
    if (!this.requests.has(key)) throw new Error('Approval/request has already resolved');
    const request = this.requests.get(key);
    this.send({ id: request.id, result }); this.requests.delete(key);
  }
  fail(error) {
    this.transcriptStreams?.clear();
    this.directionAuth=null;this.directionTurnDispatched=false;this.directionAssertCurrent=null;this.directionSignal=null;this.host.resetAuth?.();
    this.isolationReady=false;this.isolationSummary=null;this.info=null;this.compatibility=null;this.threadModels.clear();this.threadModelProviders.clear();this.directionTurns.clear();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear(); this.requests.clear(); this.activeTurns.clear();this.turnIds.clear();this.settledTurns.clear();
  }
  close(detail={reason:'closed'}) {
    this.lifecycle++;this.envImportWait?.abort();this.threadModels.clear();this.threadModelProviders.clear();this.directionTurns.clear();this.isolationReady=false;this.isolationSummary=null;
    const child=this.process;this.process=null;this.framer?.reset();this.framer=null;
    const error=new Error(detail.message||'Codex bridge closed');
    if(detail.reason==='oversized_frame')error.code='STUDIO_CODEX_OVERSIZED_FRAME';
    this.fail(error);child?.kill();
    if(child)this.emit('event',{method:'studio/codexDisconnected',params:detail});
  }
}
