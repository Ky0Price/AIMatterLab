import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {validateModelProfile} from '../../contracts/agent/model-profiles.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {modelProfileFixture} from '../helpers/model-profile-crash-fixture.mjs';

const subprocess=fileURLToPath(new URL('../helpers/model-profile-crash-fixture.mjs',import.meta.url));
function interrupt(root,operation){
 const child=spawnSync(process.execPath,[subprocess,root,JSON.stringify(operation)],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.ifError(child.error);
 assert.equal(child.status,73,child.stderr);
}
function profile(id,provider,baseUrl,api='openai-completions'){
 return {id,provider,baseUrl,api,name:'Synthetic service',models:[{id:'fixture-model'}]};
}
function selected(value){
 return {baseUrl:value.baseUrl,api:value.api,authMode:value.authMode||'api-key',revision:value.revision,key:value.apiKey};
}

test('an interrupted model profile save keeps each credential bound to its committed profile',async()=>{
 await checkGenerated(({index,string,pick})=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-model-profile-crash-'));
  let fixture;
  try{
   const token=string('abcdefghijklmnopqrstuvwxyz0123456789',5,10);
   const id='fixture-'+token,provider=index%3===2?'compatible':pick(['qwen','compatible']);
   const endpoint='https://before-'+token+'.invalid/v1',official='https://api.deepseek.com/anthropic';
   const before=validateModelProfile(profile(id,provider,index%3===2?official:endpoint,index%3===2?'anthropic-messages':undefined));
   const after=validateModelProfile({...before,...[
    {baseUrl:'https://next-'+token+'.invalid/v1'},{api:'openai-responses'},{authMode:'deepseek-account'},
   ][index%3]});
   const beforeKey='synthetic-old-'+token,afterKey='synthetic-next-'+token;
   fixture=modelProfileFixture(root);
   if(index%2===0){
    fixture.vault.put('model-provider-'+id,{apiKey:beforeKey});
    fixture.catalog.put('model-provider',id,{...before,revision:1});
   }else fixture.store.save({profile:before,apiKey:beforeKey});
   fixture.catalog.db.close();
   fixture=undefined;

   const cut=['after-vault','before-profile','after-profile','after-commit'][index%4];
   const request={profile:after,apiKey:afterKey,expectedRevision:1};
   interrupt(root,{cut,request});
   fixture=modelProfileFixture(root);
   const original=selected({...before,revision:1,apiKey:beforeKey});
   const replacement=selected({...after,revision:2,apiKey:afterKey});
   const observed=selected(fixture.store.credential(id));
   if(cut==='after-vault'||cut==='before-profile')assert.deepEqual(observed,original);
   else if(cut==='after-commit')assert.deepEqual(observed,replacement);
   else assert([original,replacement].some(pair=>JSON.stringify(observed)===JSON.stringify(pair)),'a torn save returned mismatched profile and key');

   const persisted=fixture.store.read(id);
   assert.equal(persisted.credentialRef,undefined);
   assert.equal(fixture.store.list(provider)[0].credentialStored,true);
   assert.equal(fixture.store.list(provider)[0].credentialRef,undefined);
   const raw=JSON.stringify(fixture.catalog.get('model-provider',id));
   assert(!raw.includes(beforeKey));
   assert(!raw.includes(afterKey));
   if(observed.revision===1){
    fixture.store.save(request);
    assert.deepEqual(selected(fixture.store.credential(id)),replacement);
   }
  }finally{
   fixture?.catalog.db.close();
   fs.rmSync(root,{recursive:true,force:true});
  }
 });
});

test('a migrated model profile stays removed after an interrupted or previously incomplete migration',async()=>{
 await checkGenerated(({index,string,pick})=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-model-profile-migration-'));
  let fixture;
  try{
   const provider=pick(['qwen','compatible']),id='legacy-'+provider;
   const token=string('abcdefghijklmnopqrstuvwxyz0123456789',5,10);
   const legacy={baseUrl:'https://legacy-'+token+'.invalid/v1',model:'fixture-model',apiKey:'synthetic-legacy-'+token};
   fixture=modelProfileFixture(root);
   fixture.vault.put(provider,legacy);
   if(index%2===1){
    // Old installations can contain the migrated profile without its completion row.
    fixture.vault.put('model-provider-'+id,{apiKey:legacy.apiKey});
    fixture.catalog.put('model-provider',id,{...validateModelProfile(profile(id,provider,legacy.baseUrl)),revision:1});
   }
   fixture.catalog.db.close();
   fixture=undefined;
   if(index%2===0)interrupt(root,{cut:'after-profile',provider});

   fixture=modelProfileFixture(root);
   const [saved]=fixture.store.list(provider);
   assert.equal(saved.id,id);
   assert.equal(fixture.store.credential(id).apiKey,legacy.apiKey);
   fixture.store.remove({id,expectedRevision:saved.revision});
   assert.deepEqual(fixture.store.list(provider),[],'an explicitly removed profile must not be migrated again');
   assert.equal(fixture.vault.get(provider).apiKey,legacy.apiKey);
  }finally{
   fixture?.catalog.db.close();
   fs.rmSync(root,{recursive:true,force:true});
  }
 });
});
