// Check registry coverage of the status table, not scientific execution or arbitrary combinations.
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export function audit(markdown,inventory){
 const sections={calculators:new Map(),connectors:new Map()};let section=null;
 for(const line of markdown.split(/\r?\n/)){
  if(line.startsWith('| 原生计算器名称 |')){section='calculators';continue;}
  if(line.startsWith('| 原生连接器 |')){section='connectors';continue;}
  if(!line.startsWith('|')){section=null;continue;}
  if(!section||line.startsWith('| ---'))continue;
  const [,names,label,description]=line.split('|').map(s=>s.trim());
  if(!names||!label||(section==='calculators'&&!description))throw Error(`Incomplete ${section} row: ${line}`);
  const keys=[...names.matchAll(/`([^`]+)`/g)].map(m=>m[1]);if(!keys.length)throw Error(`No registered name in ${names}`);
  for(const k of keys){if(!Object.hasOwn(inventory[section],k))throw Error(`Unknown ${section} name: ${k}`);if(sections[section].has(k))throw Error(`Duplicate ${section} name: ${k}`);sections[section].set(k,{label,description});}
 }
 for(const [k,m] of Object.entries(sections)){const missing=Object.keys(inventory[k]).filter(n=>!m.has(n));if(missing.length)throw Error(`Missing ${k}: ${missing.join(', ')}`);}
 const calc=[...sections.calculators],executed=calc.filter(([,r])=>r.label.includes('已实算')).map(([k])=>k),untested=calc.filter(([,r])=>!r.label.includes('已实算')).map(([k])=>k);
 return {source_commit:inventory.source_commit,calculator_names:calc.length,names_with_reported_scientific_runs:executed,names_without_reported_scientific_runs:untested,connector_names:[...sections.connectors.keys()]};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const read=p=>fs.readFile(new URL(p,import.meta.url),'utf8');const [md,inv]=await Promise.all([read('../docs/magus-calculator-status.md'),read('../contracts/tools/magus-native-inventory.json')]);console.log(JSON.stringify(audit(md,JSON.parse(inv)),null,2));
}
