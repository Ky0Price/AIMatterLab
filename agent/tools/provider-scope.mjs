import {PROVIDERS} from '../providers/contracts.mjs';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
export const MCP_CONTEXT_KEYS=Object.freeze(['threadId','taskId','projectId','environmentId','inputRoot']);
export function providerContext(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!MCP_CONTEXT_KEYS.includes(k)))throw Error('Invalid trusted provider context');
 return Object.freeze(Object.fromEntries(MCP_CONTEXT_KEYS.map(key=>{const v=value[key]??null;if(v!==null&&(typeof v!=='string'||!v||v.length>(key==='inputRoot'?4096:512)||/[\x00-\x1f]/.test(v)))throw Error('Invalid trusted provider context '+key);return [key,v];})));
}
const sameToken=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export class McpProviderScopes {
 constructor(){this.scopes=new Map();this.sessions=new Map();this.sessionTokens=new Map();this.subagentTokens=new Map();this.identity=null;this.base=null;this.nextEpoch=0;}
 bind(connection){
  if(!connection||typeof connection.url!=='string'||typeof connection.tokens?.mcp!=='string'||!connection.tokens.mcp)throw Error('An active local worker connection is required');
  const url=new URL(connection.url);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw Error('Expected the loopback MCP proxy root');
  const identity=createHash('sha256').update(connection.url+'\0'+connection.tokens.mcp).digest('hex');
  if(identity!==this.identity){this.revokeAll();this.identity=identity;this.baseLease={};}
  this.base={connection,origin:url.origin,host:url.host};
 }
 get(provider,sessionId){
  const scope=sessionId===undefined?this.scopes.get(provider):this.sessions.get(sessionId);
  if(scope&&scope.provider!==provider)throw Error('Provider session belongs to a different provider');
  return scope;
 }
 lease(provider,context=providerContext(),sessionId){
  const scope={provider,sessionId,token:randomBytes(32).toString('base64url'),generation:this.identity,epoch:++this.nextEpoch,revision:0,context};
  if(sessionId===undefined)this.scopes.set(provider,scope);
  else{this.revoke(provider,sessionId);this.sessions.set(sessionId,scope);this.sessionTokens.set('Bearer '+scope.token,scope);}
  return scope;
 }
 bindContext(provider,value,options={}){
  if(!PROVIDERS.includes(provider))throw Error('Unsupported provider');
  if(!options||Object.keys(options).some(k=>!['allowInitialFill','sessionId'].includes(k))||options.allowInitialFill!==undefined&&typeof options.allowInitialFill!=='boolean')throw Error('Invalid internal context binding options');
  const {sessionId}=options;
  if(sessionId!==undefined&&!validSessionId(sessionId))throw Error('Invalid internal provider session identity');
  const context=providerContext(value),old=this.get(provider,sessionId)||this.lease(provider,providerContext(),sessionId);
  const changed=MCP_CONTEXT_KEYS.some(k=>old.context[k]!==context[k]);
  const fill=options.allowInitialFill===true&&MCP_CONTEXT_KEYS.every(k=>old.context[k]===context[k]||old.context[k]===null&&context[k]!==null);
  let scope=old;
  if(changed){if(fill){old.context=context;old.revision++;}else scope=this.lease(provider,context,sessionId);}
  return Object.freeze({context:scope.context,epoch:scope.epoch,changed,rotated:changed&&!fill});
 }
 connection(provider,base,sessionId){
  if(!PROVIDERS.includes(provider))throw Error('Unsupported provider');
  if(sessionId!==undefined&&!validSessionId(sessionId))throw Error('Invalid internal provider session identity');
  this.bind(base);const scope=this.get(provider,sessionId)||this.lease(provider,providerContext(),sessionId);
  // A first fill can update the context without replacing this transport's lease.
  return {url:this.base.origin+'/providers/'+provider,tokens:{mcp:scope.token},transport:base.transport,health:base.health,epoch:scope.epoch,get context(){return scope.context;}};
 }
 mintSubagentScope(provider,parentSessionId,{allowlist=[]}={}){
  if(!this.base)throw Error('An active local MCP base is required');
  if(!PROVIDERS.includes(provider))throw Error('Unsupported provider');
  if(!validSessionId(parentSessionId))throw Error('Invalid parent provider session identity');
  if(!Array.isArray(allowlist))throw Error('Subagent allowlist must be an array');
  const parent=this.get(provider,parentSessionId);
  if(!parent||parent.generation!==this.identity)throw Error('Active parent provider session is required');
  const token=randomBytes(32).toString('base64url');
  const entry={parentScope:parent,provider,sessionId:parentSessionId,token,generation:this.identity,allowlist:Object.freeze([...allowlist]),revoked:false};
  this.subagentTokens.set('Bearer '+token,entry);
  return {
   connection:{url:this.base.origin+'/providers/'+provider,tokens:{mcp:token},transport:this.base.connection.transport,health:this.base.connection.health,epoch:parent.epoch,get context(){return parent.context;}},
   revoke:()=>{entry.revoked=true;this.subagentTokens.delete('Bearer '+token);},
  };
 }
 authenticate({pathname,authorization,origin,host}){
  if(!this.base||origin!==undefined||host!==this.base.host||typeof pathname!=='string')return null;
  const generation=this.identity,baseLease=this.baseLease;
  if(pathname==='/mcp')return sameToken(authorization,'Bearer '+this.base.connection.tokens.mcp)?Object.freeze({provider:null,localReaders:false,generation,epoch:null,...providerContext(),checkCurrent:()=>this.identity===generation&&this.baseLease===baseLease&&!!this.base}):null;
  const match=/^\/providers\/([^/]+)\/mcp$/.exec(pathname);
  if(!match||!PROVIDERS.includes(match[1]))return null;
  const sub=this.subagentTokens.get(authorization);
  if(sub){
   const parent=this.get(sub.provider,sub.sessionId);
   if(sub.revoked||sub.provider!==match[1]||sub.generation!==this.identity||!parent||parent!==sub.parentScope||parent.generation!==this.identity||!sameToken(authorization,'Bearer '+sub.token))return null;
   const revision=parent.revision;
   return Object.freeze({provider:sub.provider,sessionId:sub.sessionId,localReaders:true,isSubagent:true,subagentAllowlist:sub.allowlist,generation:sub.generation,epoch:parent.epoch,...parent.context,checkCurrent:()=>!sub.revoked&&this.identity===sub.generation&&this.get(sub.provider,sub.sessionId)===parent&&parent.revision===revision});
  }
  const scope=this.sessionTokens.get(authorization)||this.scopes.get(match[1]);
  if(!scope||scope.provider!==match[1]||scope.generation!==this.identity||!sameToken(authorization,'Bearer '+scope.token))return null;
  const revision=scope.revision;
  return Object.freeze({provider:scope.provider,...scope.sessionId===undefined?{}:{sessionId:scope.sessionId},localReaders:true,generation,epoch:scope.epoch,...scope.context,checkCurrent:()=>this.identity===generation&&this.get(scope.provider,scope.sessionId)===scope&&scope.revision===revision});
 }
 revoke(provider,sessionId){
  if(!PROVIDERS.includes(provider))throw Error('Unsupported provider');
  for(const [header,entry]of this.subagentTokens){
   if(entry.provider===provider&&(sessionId===undefined||entry.sessionId===sessionId)){entry.revoked=true;this.subagentTokens.delete(header);}
  }
  if(sessionId===undefined){this.scopes.delete(provider);return;}
  const lease=this.get(provider,sessionId);
  if(lease){this.sessionTokens.delete('Bearer '+lease.token);this.sessions.delete(sessionId);}
 }
 revokeAll(){
  for(const entry of this.subagentTokens.values())entry.revoked=true;
  this.subagentTokens.clear();this.scopes.clear();this.sessions.clear();this.sessionTokens.clear();this.identity=null;this.base=null;this.baseLease=null;
 }
}
const validSessionId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(value);
