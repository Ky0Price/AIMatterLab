// Real React/Edge; all IPC is fixture-only, with no model, worker or scheduler.
import path from 'node:path';
import {rendererRegression} from './fixtures/headless-renderer-regression.mjs';
import {frontendIndependentScienceCases} from './frontend-independent-science-cases.mjs';

if(process.env.STUDIO_FRONTEND_FILTER)throw Error('Run all four independent scientific review cases without STUDIO_FRONTEND_FILTER');
const harness=await rendererRegression({out:path.resolve('validation/local/independent-science-regression'),scope:'Independent scientific review with a headless renderer and fixture-only IPC; no job execution.'});
let registered=0;
try{
 await frontendIndependentScienceCases({check:(name,run)=>{registered++;return harness.check(name,run);}});
 if(registered!==4)throw Error(`Expected four independent review cases, got ${registered}`);
}finally{await harness.finish();}
harness.report();
