import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {engineContracts} from "../../contracts/tools/engine-contracts.mjs";

const read=file=>fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8');

function sorted(values){return [...new Set(values)].sort();}

test('execution engine identifiers match the renderer and skill routes; legacy deployment excludes dedicated MAGUS routes',()=>{
 const contract=sorted(Object.keys(engineContracts.engines));
 const deployment=read('contracts/compute/deployment.mjs').match(/const engines=new Set\(\[([^\]]+)\]\)/);
 assert.ok(deployment,'deployment engine allowlist missing');
 const adapter=sorted([...deployment[1].matchAll(/'([^']+)'/g)].map(match=>match[1]));
 const rendererSource=read('frontend/ui/presentation/engines.ts').match(/export const engines=\[([\s\S]*?)\];/);
 assert.ok(rendererSource,'renderer engine list missing');
 const renderer=sorted([...rendererSource[1].matchAll(/\['([^']+)'/g)].map(match=>match[1]));
 // MAGUS uses direct drafts and the tool-group roadmap, not legacy basename-only deployment.
 assert.deepEqual(adapter,contract.filter(engine=>!engine.startsWith('magus.')),'legacy deployment engines differ from their contract');
 assert.deepEqual(renderer,contract,'renderer and contract engine lists differ');
 const catalog=JSON.parse(read('agent/skills/scientific-skill-map.json'));
 assert.deepEqual(sorted(catalog.functions.flatMap(route=>route.engines??[])),contract,'scientific skill routes and contract engine lists differ');
});
