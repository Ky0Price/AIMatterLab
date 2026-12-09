import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';
import type {MagusSymmetryReport} from '../../../contracts/dto/runs';

/** No symmetry calculation in the desktop: render the inspected native report only. */
export default function MagusSymmetry({report:r}:{report:MagusSymmetryReport}){
 const group=(g:MagusSymmetryReport['space_group'])=>`${g.symbol} (${g.number})`;
 return <section data-testid="magus-substrate-result"><h4>{t('衬底对称性分析')}</h4>
  <p>{r.input.formula} · {t('分析帧')} {r.input.frame_index+1} / {r.input.frames} · symprec {r.symprec_A} Å</p>
  <dl><div><dt>{t('空间群')}</dt><dd>{group(r.space_group)}</dd></div><div><dt>{t('沿 [001] 投影')}</dt><dd>{group(r.projection_001)}</dd></div>
   <div><dt>{t('候选层群')}</dt><dd>{r.layer_groups.join(', ')||'—'}</dd></div></dl>
  <Disclosure summary={<> {t('空间群超群')} · {r.supergroups.length}</>}><p>{r.supergroups.map(group).join(', ')}</p></Disclosure>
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
