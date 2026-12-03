import assert from 'node:assert/strict';
import test from 'node:test';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {directory,fixture as localFixture} from '../helpers/local-review-fixture.mjs';
import {stageFixture} from '../helpers/task-stage-fixture.mjs';

test('stage and local review reassemble exact pages and reject changed inputs or owners',t=>checkGenerated(async ({index,integer})=>{
 const scenario=['complete','no progress','new digest','new size','wrong bytes','new owner'][index%6];
 for(const stage of [false,true]){
  const f=stage?stageFixture({privateCv:false,empty:false}):localFixture();
  const filePath=directory+'/workflow.json';
  const text=f.files.get(filePath),split=integer(1,text.length-1);
  const prefix=text.slice(0,split),tail=text.slice(split),cut=Buffer.byteLength(prefix);
  const request=f.worker.request.bind(f.worker),offsets=[];
  f.worker.request=async(method,target,args)=>{
   const original=await request(method,target,args);
   if(target!=='/api/workspace/read'||args.name!==filePath)return original;
   offsets.push(args.offset);
   if(args.offset===0){
    if(scenario==='no progress')return {...original,text:'',offset:0,truncated:true};
    return {...original,text:prefix,offset:cut,truncated:true};
   }
   if(scenario==='new owner')(stage?f.changeSelection:f.switch)();
   if(scenario==='new digest')return {...original,sha256:'1'.repeat(64),text:tail};
   if(scenario==='new size')return {...original,size:original.size+1,text:tail};
   return {...original,text:scenario==='wrong bytes'?tail+' ':tail};
  };
  const inspect=()=> (stage?f.stage:f.service).inspect({taskId:'task'},{});
  if(scenario==='complete')assert.equal((await inspect()).taskId,'task');
  else if(scenario==='new owner')await assert.rejects(inspect,/owner.*(revision|changed)/i);
  else if(scenario==='new digest'||scenario==='new size')await assert.rejects(inspect,/changed.*pages/i);
  else if(scenario==='wrong bytes')await assert.rejects(inspect,/readback hash\/size differs/i);
  else await assert.rejects(inspect,/bounded complete UTF-8/i);
  assert.deepEqual(offsets,scenario==='no progress'?[0]:[0,cut]);
 }
}));
