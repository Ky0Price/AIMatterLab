import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {captureState} from './capture.mjs';

// Each fixture holds the real renderer invocation until the test releases its response.
export async function capturePendingCallback(page,{variant,method,data,description}){
  const snapshot=()=>page.evaluate(()=>{
    const gate=window.__test.fsmGate;
    return gate&&{method:gate.method,data:gate.data,settled:gate.settled};
  });
  const expected={method,data,settled:false},before=await snapshot();
  assert.deepEqual(before,expected);
  await captureState(page,variant,description);
  const after=await snapshot();assert.deepEqual(after,expected);
  if(process.env.STUDIO_FSM_CAPTURE==='1'){
    const out=process.env.STUDIO_FRONTEND_OUTPUT||'validation/local/frontend-regression';
    await writeFile(path.join(out,variant+'-callback.json'),JSON.stringify({variant,before,after},null,2));
  }
}
