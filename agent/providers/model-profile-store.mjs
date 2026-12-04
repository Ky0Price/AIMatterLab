import {createHash,randomUUID} from 'node:crypto';
import {REASONING_LEVELS,apiModelKey,splitApiModelKey,validateModelProfile} from '../../contracts/agent/model-profiles.mjs';
const KIND='model-provider',MIGRATION='model-provider-migration',secretId=id=>'model-provider-'+id;
const loopback=baseUrl=>['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname);
function publicProfile({credentialRef:_,...profile}){return profile;}

export class ModelProfileStore{
 constructor({catalog,vault,settings=()=>({})}){Object.assign(this,{catalog,vault,settings});}
 #transaction(work){return this.catalog.transaction?this.catalog.transaction(work):work();}
 #key(profile){
  const saved=this.vault.get(secretId(profile.id)),reference=profile.credentialRef??null;
  if(saved?.current?.ref===reference)return saved.current.apiKey||'';
  if(saved?.previous?.ref===reference)return saved.previous.apiKey||'';
  return reference===null?saved?.apiKey||'':'';
 }
 migrate(){
  for(const provider of ['qwen','compatible']){
   const id='legacy-'+provider,migration={version:1,profileId:id};
   if(this.catalog.get(MIGRATION,provider))continue;
   if(this.catalog.get(KIND,id)){
    // An older build could save the legacy row and exit before completing the migration.
    this.#transaction(()=>{if(this.catalog.get(KIND,id))this.catalog.put(MIGRATION,provider,migration);});
    continue;
   }
   const saved=this.vault.get(provider);if(!saved?.baseUrl||!saved.model)continue;
   let local=false;try{local=loopback(saved.baseUrl);}catch{continue;}if(!saved.apiKey&&!local)continue;
   const effort=saved.reasoningEffort,level=REASONING_LEVELS.includes(effort)&&effort!=='off'?effort:'high',settings=this.settings();
   const sharePublicGuides=['pygas','pydyn','gpumd','hotpp','torchnep'].some(source=>(source==='pygas'?settings.pygasSkillProviders||[]:settings.scientificSkillProviders?.[source]||[]).includes(provider));
   const profile=validateModelProfile({id,provider,name:saved.label||(provider==='qwen'?'Qwen（已有 API）':'自定义 API（已有配置）'),baseUrl:saved.baseUrl,api:'openai-completions',preset:saved.plan||'custom',sharePublicGuides,models:[{id:saved.model,...saved.reasoningMode==='reasoning_effort'?{reasoningEfforts:{off:null,[level]:effort}}:{}}],defaultModel:saved.model});
   this.#transaction(()=>{
    if(this.catalog.get(MIGRATION,provider))return;
    if(!this.catalog.get(KIND,id)){
     this.vault.put(secretId(id),{apiKey:saved.apiKey});
     this.catalog.put(KIND,id,{...profile,revision:1});
    }
    this.catalog.put(MIGRATION,provider,migration);
   });
  }
 }
 list(provider){this.migrate();const preferred=provider?this.catalog.get('model-provider-default',provider)?.id:null;return this.catalog.list(KIND).filter(v=>!provider||v.provider===provider).sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred)).map(v=>({...publicProfile(v),requiresApiKey:!loopback(v.baseUrl),credentialStored:!!this.#key(v)}));}
 #read(id){if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(id))throw Error('Invalid provider identity');this.migrate();const value=this.catalog.get(KIND,id);if(!value)throw Error('服务商配置不存在或已移除');return value;}
 read(id){return publicProfile(this.#read(id));}
 credential(id){const profile=this.#read(id);return {...publicProfile(profile),apiKey:this.#key(profile)};}
 identity(id){return createHash('sha256').update(JSON.stringify(this.credential(id))).digest('hex');}
 save({profile:input,apiKey,expectedRevision}){
  if(apiKey!==undefined&&(typeof apiKey!=='string'||apiKey.length>4096||/[\s\0]/.test(apiKey)))throw Error('请输入有效的 API Key');
  this.migrate();
  const profile=validateModelProfile({...input,id:input.id||'provider-'+randomUUID().slice(0,8)});
  const id=profile.id,vaultId=secretId(id);
  let staged;
  this.#transaction(()=>{
   const old=this.catalog.get(KIND,id);
   if(!old&&expectedRevision!==undefined)throw Error('服务商配置已移除，请刷新后重试');
   if(old&&expectedRevision!==old.revision)throw Error('服务商配置已变化，请刷新后重试');
   if(old&&old.provider!==profile.provider)throw Error('不能更改服务商所属分组');
   const same=old?.baseUrl===profile.baseUrl&&old?.api===profile.api&&(old?.authMode||'api-key')===(profile.authMode||'api-key');
   if(old&&!same&&profile.sharePublicGuides)throw Error('更换地址或协议后，请先取消公开指导共享并保存，再为新地址明确开启');
   const previousKey=old?this.#key(old):'';
   const local=loopback(profile.baseUrl);
   if(!apiKey&&old&&!same&&(previousKey||!local))throw Error('更换服务地址或协议时请重新输入密钥，不会将原密钥发送到新地址');
   const key=apiKey||(same?previousKey:'');
   if(!key&&!local)throw Error('请填写此服务商的 API Key');
   const current={ref:randomUUID(),apiKey:key};
   staged={current,...previousKey?{previous:{ref:old.credentialRef??null,apiKey:previousKey}}:{}};
   // Both credential versions are readable until the catalog commits its choice.
   this.vault.put(vaultId,staged);
   const saved={...profile,revision:(old?.revision||0)+1,credentialRef:current.ref};
   this.catalog.put(KIND,id,saved);
   return saved;
  });
  if(staged.previous)try{
   this.#transaction(()=>{
    if(this.catalog.get(KIND,id)?.credentialRef===staged.current.ref)this.vault.put(vaultId,{current:staged.current});
   });
  }catch{ /* The committed reference selects the new key even if pruning fails. */ }
  return this.list(profile.provider).find(v=>v.id===profile.id);
 }
 setDefault(id){const profile=this.read(id);this.catalog.put('model-provider-default',profile.provider,{id});return {id,provider:profile.provider};}
 remove({id,expectedRevision}){const old=this.read(id);if(old.revision!==expectedRevision)throw Error('服务商配置已变化，请刷新后重试');this.catalog.remove(KIND,id);this.vault.remove(secretId(id));return {removed:true};}
 resolve(provider,key){
  const parsed=splitApiModelKey(key),profiles=this.list(provider);let profile,model;
  if(parsed){profile=profiles.find(v=>v.id===parsed.profileId);model=profile?.models.find(v=>v.id===parsed.modelId);}
  else if(key){const matches=profiles.filter(v=>v.models.some(m=>m.id===key));if(matches.length!==1)throw Error('模型名称不明确或不存在，请重新选择模型');profile=matches[0];model=profile.models.find(v=>v.id===key);}
  else{profile=profiles[0];model=profile?.models.find(v=>v.id===profile.defaultModel);}
  if(!profile||!model)throw Error('请选择此服务商已配置的模型');return {profile,model,key:apiModelKey(profile.id,model.id),credential:this.credential(profile.id)};
 }
}
