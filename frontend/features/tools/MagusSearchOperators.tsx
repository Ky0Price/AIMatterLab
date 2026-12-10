import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusSearchOperators} from '../../../contracts/dto/runs';
import {SeedResults} from './MagusSearchSeeds';
import {SimilarityResults,validSimilarity} from './MagusSearchSimilarity';
import {FitnessResults,validFitness} from './MagusSearchFitness';
import {t} from '../../ui/i18n';

export function OperatorConfig(){
 return <Disclosure data-testid="magus-search-operator-options" summary={<> {magusText('copy.afd55b51dfb8')}</>}><p>{magusText('copy.70f329021b21')}</p><pre>{`OffspringCreator:\n  cutandsplice: {prob: 0.35}\n  rattle: {prob: 0.25, p: 0.3, rattle_range: 0.6}\nrandRatio: 0.2\nautoOpRatio: true`}</pre></Disclosure>;
}

type Run={id:string;project_id:string;engine:string;status:string;command?:string[];bound_invocation?:{owner?:{kind?:string;activation_id?:string};version?:{activation_id?:string}};snapshots:{name:string;sha256:string}[]};
type Asset={name:string;sha256:string;run_id:string;project_id:string};
const frac=(v:number)=>Number.isFinite(v)&&v>=0&&v<=1+1e-12;
const entries=(v:unknown,p:(x:number)=>boolean)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(v).every(x=>typeof x==='number'&&p(x));
function valid(q:MagusSearchOperators){
 const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
 if(!q?.inputs||!Array.isArray(q.generations)||!validFitness(q.controls?.fitness,q.fitness_counts,q.generations,q.xrd_sample)||!validSimilarity(q.controls?.similarity,q.similarity_counts))return false;
 const files=Object.keys(q.inputs).filter(k=>k.startsWith('Seeds/')),seeds=q.seeds??[];
 if(!Array.isArray(seeds)||seeds.some(s=>!s||typeof s!=='object')||(seeds.length>0&&typeof q.check_seed!=='boolean')||files.length!==seeds.length||new Set(seeds.map(s=>s.file)).size!==seeds.length||!seeds.every(s=>Number.isInteger(s.generation)&&s.generation>0&&s.generation<=q.generations.length&&['traj','xdatcar'].includes(s.format)&&s.file===(s.format==='traj'?`Seeds/seeds_${s.generation}.traj`:`Seeds/POSCARS_${s.generation}`)&&q.inputs[s.file]===s.sha256&&s.sha256&&count(s.frames)&&s.frames>0&&s.frames===s.loaded&&count(s.before_relax)&&count(s.after_filter)&&s.after_filter<=s.before_relax&&s.before_relax<=s.loaded))return false;
 return !!q?.controls&&['GAGenerator','AutoOPRatio'].includes(q.controls.generator)&&!!q.controls.registry&&typeof q.controls.registry==='object'&&Object.values(q.controls.registry).every(s=>typeof s==='string')&&!!q.controls.declared&&entries(q.controls.initial_weights,frac)&&Array.isArray(q.generations)&&q.generations.length>0&&q.generations.every((g,i)=>g.generation===i+1&&frac(g.random_fraction)&&entries(g.base_weights,frac)&&entries(g.init,count)&&entries(g.gen,count));
}
export function collectedOperators(text:string,run:Run,files:Asset[]):MagusSearchOperators|null{
 try{
  const q=JSON.parse(text) as MagusSearchOperators;
  const sha=(name:string)=>files.find(f=>f.name===`simulation/${name}`&&f.run_id===run.id&&f.project_id===run.project_id)?.sha256;
  if(!['private.magus-search-stages','private.magus-search-stages-pool'].includes(run.engine)||run.status!=='succeeded'||!valid(q)||!q.inputs['config.yaml']||Object.keys(q.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>s.sha256===q.inputs[s.name]))return null;
  const bound=run.bound_invocation;
  if((q.controls.similarity||q.controls.fitness)&&(!sha('stage-operators.json')||bound?.owner?.kind!=='magus-job'||!bound.owner.activation_id||bound.owner.activation_id!==bound.version?.activation_id))return null;
  const want=['queue','search','relax',q.stages.join(','),...(run.engine.endsWith('-pool')?['pool']:[])];
  if(JSON.stringify(run.command?.slice(2))!==JSON.stringify(want))return null;
  return q.final_sha256&&q.final_sha256===sha('final-generation.traj')&&q.lineage_sha256&&q.lineage_sha256===sha('stage-lineage.zip')?q:null;
 }catch{return null;}
}
export default function SearchOperatorResults({report:q}:{report:MagusSearchOperators}){
 if(!valid(q))return null;
 const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
 const label=(k:string)=>own(q.controls.registry,k)?q.controls.registry[k]:k;
 return <section data-testid="magus-search-operators"><h4>{magusText('copy.10450b197ef0')}</h4><p>{q.controls.generator}</p>
 <FitnessResults report={q}/>
  <SimilarityResults spec={q.controls.similarity} counts={q.similarity_counts}/>
 {q.seeds&&<SeedResults rows={q.seeds} check={q.check_seed}/>}
 <Disclosure summary={<> {magusText('copy.a1667b519b39')}</>}><pre>{JSON.stringify(q.controls.declared,null,2)}</pre></Disclosure>
 <p>{magusText('copy.4653aaed788b')}</p>
 {q.generations.map(g=><Disclosure key={g.generation} summary={<> {magusText('copy.0eda571dff15')} {g.generation} · {magusText('copy.e1b59bec7710')} {Object.values(g.init).reduce((a,b)=>a+b,0)} · {magusText('copy.23f5f9523c53')} {Object.values(g.gen).reduce((a,b)=>a+b,0)}</>}>
 <p>{magusText('copy.3c281e9e34b4')} {(g.random_fraction*100).toFixed(1)}%</p><table><thead><tr>{[magusText('copy.a488e93d69cc'),magusText('copy.ee03aa47973c'),magusText('copy.e1b59bec7710'),magusText('copy.23f5f9523c53')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{[...new Set([...Object.keys(g.base_weights),...Object.keys(g.init),...Object.keys(g.gen)])].map(k=><tr key={k}><td>{label(k)}</td><td>{own(g.base_weights,k)?`${(g.base_weights[k]*100).toFixed(1)}%`:'—'}</td><td>{g.init[k]??0}</td><td>{g.gen[k]??0}</td></tr>)}</tbody></table></Disclosure>)}
 </section>;
}
