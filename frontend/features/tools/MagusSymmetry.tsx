import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusSymmetryReport} from '../../../contracts/dto/runs';

/** No symmetry calculation in the desktop: render the inspected native report only. */
export default function MagusSymmetry({report:r}:{report:MagusSymmetryReport}){
 const group=(g:MagusSymmetryReport['space_group'])=>`${g.symbol} (${g.number})`;
 return <section data-testid="magus-substrate-result"><h4>{magusText('copy.a7b2b065fb80')}</h4>
  <p>{r.input.formula} · {magusText('copy.fe67d3b8f5ff')} {r.input.frame_index+1} / {r.input.frames} · symprec {r.symprec_A} Å</p>
  <dl><div><dt>{magusText('copy.779fa452d7f0')}</dt><dd>{group(r.space_group)}</dd></div><div><dt>{magusText('copy.ff10e3623b3f')}</dt><dd>{group(r.projection_001)}</dd></div>
   <div><dt>{magusText('copy.57f1c9a33ebf')}</dt><dd>{r.layer_groups.join(', ')||'—'}</dd></div></dl>
  <Disclosure summary={<> {magusText('copy.138dd68a660f')} · {r.supergroups.length}</>}><p>{r.supergroups.map(group).join(', ')}</p></Disclosure>
 </section>;
}

export function collectedSymmetry(text:unknown,sourceHash:string|undefined,logHash:string|undefined):MagusSymmetryReport|null{
 if(typeof text!=='string'||text.length>512*1024||!sourceHash||!logHash)return null;
 try{
  const r=JSON.parse(text),isGroup=(g:any)=>typeof g?.symbol==='string'&&Number.isInteger(g.number)&&g.number>=1&&g.number<=230;
  if(r?.mode!=='mine-substrate'||r.input?.sha256!==sourceHash||r.native_log_sha256!==logHash||r.input.file!=='Ref/layerslices.traj'||typeof r.input.formula!=='string'||
     !Number.isInteger(r.input.frames)||r.input.frames<1||r.input.frame_index!==r.input.frames-1||r.symprec_A!==.1||!isGroup(r.space_group)||!isGroup(r.projection_001)||
     !Array.isArray(r.layer_groups)||!r.layer_groups.every((v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=80)||!Array.isArray(r.supergroups)||!r.supergroups.every(isGroup))return null;
  return r;
 }catch{return null;}
}
