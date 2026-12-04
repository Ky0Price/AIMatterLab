import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createComputeProfiles} from '../../backend/main/compute/compute-profiles.mjs';
import {sshServiceEnvironmentGuide} from '../../backend/main/compute/ssh-service-environment-guide.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const profileId='ef94df3a-8c2b-4ede-9d06-111f3d194a44';
const anotherId='2f677853-4974-4a28-a479-e3bcf730d37e';
const profileKind='compute-profile', versionKind='compute-profile-version';
const profileBody={kind:'ssh',name:'Isolated fixture',host:'fixture.invalid',username:'fixture',
 port:22,ssh_client:'/fixture/ssh',mode:'interactive',serviceEnvironment:{python:'python3'}};

function inWorkspace(run){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-commit-guide-'));
 const dbRoot=path.join(root,'catalog'), guideRoot=path.join(root,'guides');
 const catalog=new Catalog(dbRoot), reader=new Catalog(dbRoot);
 const profilePath=id=>path.join(guideRoot,id,'SKILL.md');
 const profiles=createComputeProfiles({catalog,guideRoot,id:()=>profileId});
 try{return run({catalog,reader,profiles,guideRoot,profilePath});}
 finally{reader.db.close();catalog.db.close();fs.rmSync(root,{recursive:true,force:true});}
}

function readGuide(file){
 try{return fs.readFileSync(file,'utf8');}
 catch(error){if(error.code!=='ENOENT')throw error;return null;}
}

function failTransaction(catalog,stage){
 if(stage==='commit'){
  catalog.db.exec(`PRAGMA foreign_keys=ON;
   CREATE TABLE commit_owner (id INTEGER PRIMARY KEY);
   CREATE TABLE commit_references (id INTEGER REFERENCES commit_owner(id) DEFERRABLE INITIALLY DEFERRED);
   CREATE TRIGGER guide_write_failure AFTER INSERT ON records WHEN NEW.kind='compute-profile'
   BEGIN INSERT INTO commit_references VALUES (1); END;`);
  return /FOREIGN KEY constraint failed/;
 }
 const kind=stage==='history'?versionKind:profileKind;
 catalog.db.exec(`CREATE TRIGGER guide_write_failure BEFORE INSERT ON records WHEN NEW.kind='${kind}'
  BEGIN SELECT RAISE(ABORT,'fixture profile write failure'); END;`);
 return /fixture profile write failure/;
}

test('an aborted SSH profile transaction never publishes its derived guide',async()=>{
 await checkGenerated(({index,string,pick})=>inWorkspace(({catalog,reader,profiles,guideRoot,profilePath})=>{
  const update=index%2===1,stage=['history','current','commit'][Math.floor(index/2)%3];
  const others=createComputeProfiles({catalog,guideRoot,id:()=>anotherId});
  const other=others.save({expectedVersion:0,...profileBody,name:'Unrelated fixture'});
  const before=update?profiles.save({expectedVersion:0,...profileBody}):null;
  const file=profilePath(profileId), original=readGuide(file), otherGuide=readGuide(profilePath(other.id));
  const body={...profileBody,name:`Fixture ${string('abcdefghijklmnopqrstuvwxyz',4,16)}`,
   serviceEnvironment:{python:pick(['python3.9','python3.12','/fixture/virtual-env/bin/python']),activation:'echo fixed-fixture'}};
  const request={...body,expectedVersion:before?.version??0,...before?{id:profileId}:{}};
  const version=(before?.version??0)+1, error=failTransaction(catalog,stage);

  assert.throws(()=>profiles.save(request),error);
  assert.deepEqual(reader.get(profileKind,profileId),before);
  assert.equal(reader.get(versionKind,`${profileId}:${version}`),null);
  assert.equal(readGuide(file),original,'the guide must still represent the committed profile');
  assert.equal(readGuide(profilePath(other.id)),otherGuide);

  catalog.db.exec('DROP TRIGGER guide_write_failure');
  const saved=profiles.save(request);
  assert.equal(saved.version,version);
  assert.deepEqual(reader.get(profileKind,profileId),saved);
  assert.deepEqual(reader.get(versionKind,`${profileId}:${version}`).profile,saved);
  assert.equal(readGuide(file),sshServiceEnvironmentGuide(saved));
  assert.equal(readGuide(profilePath(other.id)),otherGuide);
 }));
});

test('a delayed publication reads the newest SSH profile from another SQLite writer',()=>{
 inWorkspace(({catalog,reader,profiles,guideRoot,profilePath})=>{
  const previous=profiles.save({expectedVersion:0,...profileBody});
  const other=createComputeProfiles({catalog:reader,guideRoot});
  const transaction=catalog.transaction.bind(catalog);
  let latest;
  catalog.transaction=work=>{
   const result=transaction(work);
   if(result?.id===profileId&&result.version===2){
    latest=other.save({...profileBody,id:profileId,expectedVersion:2,serviceEnvironment:{python:'python3.12'}});
   }
   return result;
  };
  const saved=profiles.save({...profileBody,id:profileId,expectedVersion:previous.version,serviceEnvironment:{python:'python3.11'}});
  assert.equal(saved.version,2);
  assert.equal(latest.version,3);
  assert.deepEqual(profiles.read({id:profileId}),latest);
  assert.equal(readGuide(profilePath(profileId)),sshServiceEnvironmentGuide(latest));
 });
});

test('a publication error reports a saved SSH profile and an unchanged save retries the guide',t=>{
 const warning=t.mock.method(console,'warn',()=>{});
 inWorkspace(({catalog,reader,profiles,guideRoot,profilePath})=>{
  const transaction=catalog.transaction.bind(catalog), blocked=path.join(guideRoot,profileId);
  catalog.transaction=work=>{
   const result=transaction(work);
   if(result?.id===profileId){
    fs.mkdirSync(guideRoot,{recursive:true});
    fs.writeFileSync(blocked,'Other data', {flag:'wx'});
    catalog.transaction=transaction;
   }
   return result;
  };
  const saved=profiles.save({expectedVersion:0,...profileBody});
  assert.deepEqual(reader.get(profileKind,profileId),saved);
  assert.equal(warning.mock.callCount(),1);
  assert.equal(fs.readFileSync(blocked,'utf8'),'Other data');
  fs.unlinkSync(blocked);

  assert.deepEqual(profiles.save({id:profileId,expectedVersion:1,...profileBody}),saved);
  assert.equal(readGuide(profilePath(profileId)),sshServiceEnvironmentGuide(saved));
  assert.equal(warning.mock.callCount(),1);
 });
});
