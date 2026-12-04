import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {withDesktopRelease} from '../../backend/main/compute/resource-release-transfer.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('a release response is closed when its local staging file cannot be opened',async t=>{
 const actualOpen=fs.open;
 let stagingFile,openFailure;
 t.mock.method(fs,'open',(file,...args)=>{
  if(path.basename(file)!=='release')return actualOpen(file,...args);
  stagingFile=file;
  throw openFailure;
 });
 await checkGenerated(async({pick,string,index})=>{
  const response=Readable.from([Buffer.from(string('abcdefgh',1,73))]);
  openFailure=Object.assign(new Error(`Staging fixture ${index}`),{code:pick(['ENOSPC','EACCES','EIO'])});
  stagingFile=undefined;
  assert.equal(response.destroyed,false);
  await assert.rejects(withDesktopRelease({kind:'archive',url:'https://fixture.invalid/release'},
   ()=>assert.fail('an incomplete release was accepted'),{open:async()=>({response})}),error=>error===openFailure);
  assert.equal(response.destroyed,true,'the release response must close even before staging opens');
  assert.ok(stagingFile);
  await assert.rejects(fs.stat(path.dirname(stagingFile)),{code:'ENOENT'});
 });
});
