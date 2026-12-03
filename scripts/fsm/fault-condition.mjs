import {readFileSync} from 'node:fs';
import {captureTransition} from './capture.mjs';

let conditions;

function officialConditions(){
  if(conditions)return conditions;
  const html=readFileSync(new URL('../../developer/frontend-state-machine.html',import.meta.url),'utf8');
  const prefix='const {graph,evidence={}}=';
  const line=html.split('\n').find(value=>value.startsWith(prefix));
  if(!line)throw Error('Missing official frontend state machine');
  const {graph}=JSON.parse(line.slice(prefix.length).trim().replace(/;$/,''));
  conditions=new Map();
  for(const state of graph.states)for(const edge of state.edges)for(const entry of edge.cases){
    if(conditions.has(entry.id))throw Error('Duplicate frontend condition '+entry.id);
    conditions.set(entry.id,{from:entry.fromVariant,to:entry.toVariant,button:edge.button,when:entry.when});
  }
  return conditions;
}

// The scenario establishes the starting state, performs its action and checks
// the resulting UI and side effects. The published graph supplies receipt labels.
export async function exerciseFault(page,id,action,description=''){
  const condition=officialConditions().get(id);
  if(!condition)throw Error('Unknown frontend condition '+id);
  return captureTransition(page,{...condition,conditionId:id,action,description});
}
