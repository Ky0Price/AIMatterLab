import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusStageComposition} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

type Asset={name:string;sha256:string;project_id:string;run_id:string};
type Search={id:string;project_id:string;status:string;engine:string;snapshots:{name:string;sha256:string}[]};
function valid(q:MagusStageComposition){
 const pos=(n:number)=>Number.isSafeInteger(n)&&n>0;
 return (q.formula_type==='fix'||q.formula_type==='var')&&Array.isArray(q.symbols)&&q.symbols.length>0&&q.symbols.every(s=>typeof s==='string')&&pos(q.pool_rows)&&pos(q.distinct_element_counts)&&Array.isArray(q.generations)&&q.generations.length>0&&q.generations.every((g,i)=>g.generation===i+1&&pos(g.good_frames)&&pos(g.current_frames)&&pos(g.distinct_good_compositions))&&Array.isArray(q.last_good_compositions)&&q.last_good_compositions.every(g=>Array.isArray(g.counts)&&g.counts.length===q.symbols.length&&g.counts.every(n=>Number.isSafeInteger(n)&&n>=0)&&pos(g.frames));
}
export function collectedComposition(text:string,run:Search,files:Asset[]):MagusStageComposition|null{
 try{const q=JSON.parse(text) as MagusStageComposition;
  const owned=(n:string)=>files.find(a=>a.project_id===run.project_id&&a.run_id===run.id&&a.name==='simulation/'+n)?.sha256;
  if(run.status!=='succeeded'||run.engine!=='private.magus-search-stages-pool'||!valid(q)||!q.archive_sha256||!q.final_sha256||q.archive_sha256!==owned('stage-populations.zip')||q.final_sha256!==owned('final-generation.traj'))return null;
  if(!q.source_sha256||q.source_sha256!==q.inputs['formula-pool.txt']||q.config_sha256!==q.inputs['config.yaml']||Object.keys(q.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>q.inputs[s.name]===s.sha256))return null;
  return q;
 }catch{return null;}
}
export default function CompositionResults({report:q}:{report:MagusStageComposition}){
 if(!valid(q))return null;
 return <section data-testid="magus-stage-composition"><h4>{magusText('copy.34f80aa0d6a7')}</h4><p>{magusText('copy.466d50fe76f0')}：{q.pool_rows} · {magusText('copy.16f25e80a966')}：{q.distinct_element_counts}</p>
 <Disclosure summary={<> {magusText('copy.5f9dd61f8e15')}</>}><table><thead><tr>{[magusText('copy.0eda571dff15'),magusText('copy.6d3807c47c73'),magusText('copy.3829af96c6fc'),magusText('copy.0d43af9cf99a')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{q.generations.map(g=><tr key={g.generation}><td>{g.generation}</td><td>{g.current_frames}</td><td>{g.good_frames}</td><td>{g.distinct_good_compositions}</td></tr>)}</tbody></table></Disclosure>
 <p>{magusText('copy.1cef5c2b3976')} · {q.symbols.join(' / ')}：{q.last_good_compositions.map(g=>`(${g.counts.join(', ')}) × ${g.frames}`).join('；')}</p></section>;
}
