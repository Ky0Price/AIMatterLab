import {taskFieldDisplay} from '../../contracts/workflows/task-fields.mjs';

const legacyOrder=['engine','files','family','mode','structure_file','structure','model_file','potential_file','bias_file','cv_definition','cv','cvs','atom_selection','atom_i','atom_j','pbc_convention','cutoff','cv_size','ensemble','temperature','temperature_K','sigma','sigmas','height','hill_height','pace','deposition_stride','interval','bias_factor','center','force_constant','time_step_fs','steps','n_steps'];
const legacyRank=field=>{const index=legacyOrder.indexOf(field.key.split('.').at(-1));return index<0?100:index;};

function displayRows(fields){
 return fields.map((field,index)=>{
  const display=taskFieldDisplay(field.display)?field.display:null;
  return {field,index,tier:display?display.advanced:field.advanced,priority:display?.priority??-1};
 });
}
const byPriority=(a,b)=>b.priority-a.priority||a.index-b.index;
const tiers=(primary,advanced)=>({primary:primary.map(row=>row.field),advanced:advanced.map(row=>row.field)});

/** Retain the regular editor's legacy grouping outside module cards. */
export function partitionFields(fields){
 const primary=[],advanced=[];
 for(const row of displayRows(fields)){
  const {field,tier}=row,essential=legacyRank(field)<100||['file','files'].includes(field.type);
  (tier===true||tier===undefined&&!essential&&!field.required?advanced:primary).push(row);
 }
 primary.sort((a,b)=>b.priority-a.priority||(a.priority<0?legacyRank(a.field)-legacyRank(b.field):0)||a.index-b.index);
 return tiers(primary,advanced.sort(byPriority));
}

/** Compact undeclared legacy fields without moving anything explicitly declared primary. */
export function moduleFields(fields){
 const rows=displayRows(fields);
 const declared=rows.filter(row=>row.tier===false).sort(byPriority);
 const fallback=rows.filter(row=>row.tier===undefined).sort((a,b)=>Number(b.field.required)-Number(a.field.required)||a.index-b.index);
 const primary=[...declared,...fallback.slice(0,Math.max(0,3-declared.length))];
 const shown=new Set(primary);
 return tiers(primary,rows.filter(row=>!shown.has(row)).sort((a,b)=>b.priority-a.priority||
  (a.priority<0?Number(b.field.required)-Number(a.field.required):0)||a.index-b.index));
}
