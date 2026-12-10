import {magusText} from '../../ui/magus-text';
import {t} from '../../ui/i18n';
import type {MagusSmfr} from '../../../contracts/dto/runs';

export function SmfrOption({active,disabled,change,native=false}:{active:boolean;disabled:boolean;change:(on:boolean)=>void;native?:boolean}){
 if(native)return null;
 return <fieldset disabled={disabled} data-testid="magus-smfr-option"><legend>SMFR · search -smfr</legend><label><input type="checkbox" checked={active} onChange={e=>change(e.target.checked)}/>{magusText('copy.0cba4274b017')}</label>{active&&<p>{magusText('copy.172f80468af7')}</p>}</fieldset>;
}
export function SmfrResults({report}:{report:MagusSmfr}){
 const rows=report?.generations;if(report?.mode!=='bulk-smfr'||!Array.isArray(rows)||!rows.length||rows.length>100||rows.some((r,i)=>!r||r.generation!==i+1||![r.random_frames,r.mined_groups,r.pooled_fragments,r.fragment_frames].every(v=>Number.isSafeInteger(v)&&v>=0)||r.fragment_frames>r.random_frames))return null;
 return <section className="magus-smfr-results" data-testid="magus-smfr-results"><h4>SMFR · {magusText('copy.0cba4274b017')}</h4><table><thead><tr>{[magusText('copy.1134b29b83de'),magusText('copy.a7720e3f8fb4'),magusText('copy.d34724c9cc82'),magusText('copy.4b4891eaeaf6')].map(v=><th key={v}>{t(v)}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.generation}><td>{r.generation}</td><td>{r.mined_groups}</td><td>{r.pooled_fragments}</td><td>{r.fragment_frames} / {r.random_frames}</td></tr>)}</tbody></table></section>;
}
