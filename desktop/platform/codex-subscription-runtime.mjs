// A private Codex home excludes ambient AGENTS/config without copying native credentials.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {prepareIsolation,bootstrapSkills} from './codex-isolation.mjs';
import {prepareModelCeiling} from './codex-model-ceiling.mjs';
import {agentEnvironment} from './agent-environment.mjs';
import {createCodexEnvImport} from './codex-env-import.mjs';

const externalAuthMode='chatgptAuthTokens';
const directionAccountReadMs=3000,directionHandoffNoticeMs=3000;
const typedHandoffReceipt=receipt=>receipt&&typeof receipt==='object'&&!Array.isArray(receipt)&&
 Object.hasOwn(receipt,'type')&&receipt.type===externalAuthMode&&!['loginId','error','authUrl','onboardingEntrypoint'].some(key=>receipt[key]!=null);
// The witness travels only in main; even serializing it cannot expose an ID.
const directionAccounts=new WeakMap();
const workspaceUnverified=()=>Error('Original Codex workspace cannot be verified');

function workspaceRoute(result,accountId){
 // Never use provider labels, email, userId, or an unconfirmed home as identity.
 const routing=result?.workspaceRouting;
 if(typeof accountId!=='string'||!accountId.trim()||result?.requiresOpenaiAuth!==true||result.account?.type!=='chatgpt'||
    !routing||typeof routing!=='object'||Array.isArray(routing)||!Object.hasOwn(routing,'chatgptAccountId')||routing.chatgptAccountId!==accountId||
    typeof routing.backendOrigin!=='string'||!routing.backendOrigin.trim()||
    !['NO_CONSTRAINT','us','us_cr'].includes(routing.accountRoutingOverride))throw workspaceUnverified();
 return {origin:routing.backendOrigin,policy:routing.accountRoutingOverride};
}
const sameRoute=(a,b)=>a.origin===b.origin&&a.policy===b.policy;
const emptyChatGPTAccount=result=>result?.requiresOpenaiAuth===true&&result.account==null&&result.workspaceRouting==null;
function nonInteractiveCompletion(params){
 return !!params&&typeof params==='object'&&!Array.isArray(params)&&Object.keys(params).length===4&&
  params.success===true&&params.loginId===null&&params.error===null&&params.onboardingEntrypoint===null;
}

function ownedHome(root){
 if(typeof root!=='string'||!path.isAbsolute(root))throw Error('A main-owned Codex subscription root is required');
 const home=path.join(root,'subscription-home');let current=path.parse(home).root;
 for(const part of path.relative(current,home).split(path.sep)){current=path.join(current,part);if(fs.existsSync(current)){const stat=fs.lstatSync(current);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Codex subscription home must be unlinked');}else fs.mkdirSync(current,{mode:0o700});}
 const identity=value=>process.platform==='win32'?value.toLowerCase():value;
 if(identity(fs.realpathSync(home))!==identity(path.resolve(home)))throw Error('Codex subscription home identity changed');
 return home;
}
export function createCodexSubscriptionRuntime({root,runtime,onEnvPrompt,sharedEnvImport,sourceHome=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')}){
 const home=ownedHome(root);
 const envImport=sharedEnvImport??createCodexEnvImport({home,sourceHome,notify:onEnvPrompt});
 const disabled=path.join(home,'native-login-disabled');
 let importedAccount=null,directionAuth=null,pendingImport=null;
 const reuseDisabled=()=>fs.existsSync(disabled)&&fs.readFileSync(disabled,'utf8')==='disabled\n';
 function cancelHandoffProof(){
  const proof=pendingImport?.proof;
  if(!proof)return;
  pendingImport.proof=null;clearTimeout(proof.timer);proof.resolve(false);
 }
 function revokeDirectionAuth(){
  if(directionAuth)directionAccounts.delete(directionAuth);
  directionAuth=null;cancelHandoffProof();pendingImport=null;
 }
 function forgetImport(){revokeDirectionAuth();importedAccount=null;}
 function currentDirectionAccount(){
  const account=directionAccounts.get(directionAuth);
  if(directionAuth&&(!account||reuseDisabled())){revokeDirectionAuth();return;}
  return account;
 }
 function captureDirectionAuth(){
  const account=currentDirectionAccount();
  return account&&!account.review?directionAuth:null;
 }
 function assertDirectionAuth(binding,pendingSelection){
  const account=currentDirectionAccount();
  if(!account||directionAuth!==binding||(account.review&&account.review.selection!==pendingSelection))
   throw Error('Original Codex account changed');
 }
 async function handoff(auth,request,rememberSecret,assertCurrent,verifyDirection){
  rememberSecret(auth.accessToken);assertCurrent();
  const proof=verifyDirection?Promise.withResolvers():null;
  const pending={proof};pendingImport=pending;
  try{
   const receipt=await request('account/login/start',{type:externalAuthMode,...auth});assertCurrent();
   if(pendingImport!==pending||reuseDisabled())return null;
   // Legacy servers can still serve chat. Only this private start's typed
   // response and its ordered notification pair may proceed to readback.
   if(receipt?.type===undefined||receipt.type===externalAuthMode)importedAccount=auth.chatgptAccountId;
   if(!proof||!typedHandoffReceipt(receipt)||pending.proof!==proof)return null;
   if(!proof.updated)proof.timer=setTimeout(()=>{if(pendingImport===pending)cancelHandoffProof();},directionHandoffNoticeMs);
   if(!(await proof.promise)||pendingImport!==pending||pending.proof!==proof||reuseDisabled())return null;
   assertCurrent();
   let route;
   try{
    const result=await request('account/read',{refreshToken:false},directionAccountReadMs);
    assertCurrent();route=workspaceRoute(result,auth.chatgptAccountId);
   }catch{return null;}
   if(pendingImport!==pending||pending.proof!==proof||reuseDisabled())return null;
   directionAuth=Object.freeze({});directionAccounts.set(directionAuth,{accountId:importedAccount,home,route});return directionAuth;
  }finally{if(pendingImport===pending){cancelHandoffProof();pendingImport=null;}}
 }
 const catalogPath=()=>fs.existsSync(path.join(home,'models_cache.json'))?path.join(home,'models_cache.json'):path.join(sourceHome,'models_cache.json');
 let listedCatalog=null;
 const environment=options=>({...options,env:{...options?.env,CODEX_HOME:home}});
 const execute=(file,args,options)=>runtime.execute(file,args,environment(options));
 const spawnProcess=(file,args,options)=>{
  const proxy=args[0]==='app-server'?envImport.settings().systemProxy:undefined;
  const cliArgs=typeof proxy==='boolean'?[...args,'-c','features.respect_system_proxy='+proxy]:args;
  return runtime.spawnProcess(file,cliArgs,environment(options));
 };
 function nativeAuth(){
  const file=path.join(sourceHome,'auth.json');let value,fd;
  try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>128*1024)throw Error();fd=fs.openSync(file,'r');const before=fs.fstatSync(fd);if(before.ino!==stat.ino||before.size!==stat.size||before.nlink!==1)throw Error();const bytes=fs.readFileSync(fd),after=fs.fstatSync(fd),current=fs.lstatSync(file);if(bytes.length!==before.size||after.mtimeMs!==before.mtimeMs||after.size!==before.size||current.ino!==before.ino||current.isSymbolicLink())throw Error();value=JSON.parse(bytes.toString('utf8'));}catch(error){if(error.code==='ENOENT')return null;throw Error('无法安全读取已有 Codex 登录，请在账号页重新登录。');}finally{if(fd!==undefined)fs.closeSync(fd);}
  if(value.auth_mode!=='chatgpt')return null;
  const {access_token:accessToken,account_id:chatgptAccountId}=value.tokens||{};
  if(typeof accessToken!=='string'||!accessToken||typeof chatgptAccountId!=='string'||!chatgptAccountId)throw Error('已有 Codex 登录不完整，请在官方 Codex 刷新登录后重连。');
  return {accessToken,chatgptAccountId,chatgptPlanType:null};
 }
 return {...runtime,execute,spawnProcess,envImport,
   captureDirectionAuth,assertDirectionAuth,resetAuth:forgetImport,
   observeDirectionLoginCompletion(params){
    const proof=pendingImport?.proof;
    if(!proof||proof.completed||!nonInteractiveCompletion(params)||reuseDisabled())return false;
    proof.completed=true;return true;
   },
   preserveDirectionAuth(params,{turnDispatched,selection}={}){
    if(params?.authMode===externalAuthMode){
     const proof=pendingImport?.proof,account=currentDirectionAccount();
     // The native protocol expressly says routing discovery retains the owner.
     if(params.reason==='workspaceRoutingReady'&&(proof||account))return true;
     if(proof){
      if(!turnDispatched&&!selection&&proof.completed&&!proof.updated&&params.reason===null&&!reuseDisabled()){
       proof.updated=true;clearTimeout(proof.timer);proof.resolve(true);return true;
      }
      // A lone legacy update is not proof. Drop eligibility, not chat auth.
      cancelHandoffProof();return false;
     }
     // Only the captured selection may enter read-only review, and only once.
     if(turnDispatched&&selection&&params.reason==null&&account&&!account.reviewed){
      account.review={selection};account.reviewed=true;return true;
     }
     revokeDirectionAuth();
    }else forgetImport();
    return false;
   },
   discardDirectionReview(selection){
    if(selection&&directionAccounts.get(directionAuth)?.review?.selection===selection)revokeDirectionAuth();
   },
    async recheckDirectionAuth(binding,selection,request,assertCurrent,signal){
     // Holding a selection allows review, not dispatch.
     assertDirectionAuth(binding,selection);
     const account=directionAccounts.get(binding),review=account.review;
     if(!review)return;
     if(review.reading){revokeDirectionAuth();throw workspaceUnverified();}
     review.reading=true;
     const revokeIfOriginal=()=>{if(directionAuth===binding)revokeDirectionAuth();};
     signal.addEventListener('abort',revokeIfOriginal,{once:true});
     try{
      signal.throwIfAborted();assertCurrent();
      const observed=await request('account/read',{refreshToken:false},directionAccountReadMs);
      signal.throwIfAborted();assertCurrent();assertDirectionAuth(binding,selection);
      if(account.review!==review)throw workspaceUnverified();
      if(!sameRoute(workspaceRoute(observed,account.accountId),account.route))throw workspaceUnverified();
      account.review=null;
     }catch{revokeIfOriginal();throw workspaceUnverified();}
     finally{signal.removeEventListener('abort',revokeIfOriginal);}
    },
    async initializeDirectionAuth(binding,request,rememberSecret,assertCurrent){
    assertCurrent();forgetImport();
    const original=directionAccounts.get(binding);
    const current=()=>{
     assertCurrent();
     if(original?.home!==home||!original.route||original.review||directionAccounts.get(binding)!==original||reuseDisabled())
      throw Error('Original Codex account cannot be identified for this isolated call');
    };
    current();
    const observed=await request('account/read',{refreshToken:false},directionAccountReadMs);current();
    if(!emptyChatGPTAccount(observed))throw workspaceUnverified();
    let auth;
    try{auth=nativeAuth();if(auth?.chatgptAccountId!==original.accountId)throw Error();}
    catch{directionAccounts.delete(binding);throw Error('Original Codex account changed');}
    const ownBinding=await handoff(auth,request,rememberSecret,current,true);current();
    // The worker-free classifier always attests its own account and route once.
    const account=currentDirectionAccount();
    if(!ownBinding||directionAuth!==ownBinding||!account||!sameRoute(account.route,original.route)){forgetImport();throw workspaceUnverified();}
    return ownBinding;
   },
   usingNativeLogin:()=>importedAccount!==null&&!reuseDisabled(),
   needsModelCatalog:()=>!fs.existsSync(catalogPath()),
   async readListedCatalog(file,listed,cwd,assertCurrent){
    // API-key sign-in can list models without writing a native models_cache.json.
    // Match only IDs observed from this account to metadata from the selected CLI.
    let models;
    try{
     const {stdout}=await execute(file,['debug','models','--bundled'],{cwd,env:agentEnvironment('codex'),windowsHide:true,timeout:15000,maxBuffer:8*1024*1024});
     models=JSON.parse(stdout).models;
    }catch{assertCurrent();throw Error('无法读取当前 Codex 的模型能力目录。请在官方 Codex 刷新模型目录后重连。');}
    assertCurrent();
    if(!Array.isArray(models)||models.length>128)throw Error('无法读取当前 Codex 的模型能力目录。');
    const selected=models.filter(model=>listed.has(model?.slug));
    if(!selected.length)throw Error('已登录，但当前 CLI 缺少所列模型的能力数据。请在官方 Codex 刷新模型目录后重连。');
    listedCatalog={file,bytes:Buffer.from(JSON.stringify({models:selected}))};
   },
   prepareIsolation:(file,isolationRoot,config,worker,dependencies={})=>prepareIsolation(file,isolationRoot,config,worker,{...dependencies,execute,probe:dependencies.probe||((exe,args,cwd,options)=>bootstrapSkills(exe,args,cwd,{...options,spawnProcess})),prepareModels:(directory,instructions,{directionOnly=false}={})=>prepareModelCeiling(directory,instructions,{directionOnly,cachePath:catalogPath(),missingCatalog:listedCatalog?.file===file?listedCatalog.bytes:undefined})}),
   async initializeAuth(request,rememberSecret,{assertCurrent=()=>{},verifyDirection=false}={}){
    forgetImport();
    if(reuseDisabled())return;
    // A persisted login's public metadata cannot prove the original workspace ID.
    const observed=await request('account/read',{refreshToken:false});assertCurrent();
    if(observed.account!=null||reuseDisabled())return observed;
    const auth=nativeAuth();if(!auth)return observed;
    await handoff(auth,request,rememberSecret,assertCurrent,verifyDirection&&emptyChatGPTAccount(observed));
   },
   refreshAuth(params,rememberSecret){
    try{
     if(!importedAccount||reuseDisabled()||params?.previousAccountId!=null&&params.previousAccountId!==importedAccount)throw Error();
     const auth=nativeAuth();if(auth?.chatgptAccountId!==importedAccount)throw Error();
     cancelHandoffProof();
     rememberSecret(auth.accessToken);return auth;
    }catch{forgetImport();throw Error('Codex 登录已变化，请明确重连；不会切换账户或重放消息。');}
   },
   accountOperation(){forgetImport();listedCatalog=null;fs.writeFileSync(disabled,'disabled\n',{mode:0o600});}
 };
}
