import {magusText,magusRecipeLabel} from '../../ui/magus-text';
import {t} from '../../ui/i18n';
import type {ResourceToolManifest} from '../../../contracts/dto/resource-tools';

type Test = ResourceToolManifest['test'];
export default function MagusResourceInputs({recipe,test,onChange,disabled}:{recipe:ResourceToolManifest;test:Test;onChange:(value:Test)=>void;disabled:boolean}){
 return <fieldset disabled={disabled} data-testid="magus-resource-inputs"><legend>{magusRecipeLabel(recipe)} · {recipe.version}</legend>
  <p>{magusText('ssh.testHint')}</p>
  {recipe.id.startsWith('magus-native-')&&<p>{magusText('native.help')}</p>}
  {recipe.id.startsWith('magus-fit-')&&<p>{magusText('copy.29f49a0e0854')}</p>}
  {recipe.id.startsWith('magus-calculate-external-dp')&&<p>{magusText('copy.777e0ddf10dd')} · {recipe.id.endsWith('-cuda')?'GPU':'CPU'} · dp / bwrap · model.yaml</p>}
  {recipe.id==='magus-calculate-external-confine'&&<p>{magusText('copy.a2791aa0f025')} · vasp_confine / bwrap · INCAR</p>}
  {recipe.id==='magus-calculate-dftb'&&<p>DFTB+ · SCC · {magusText('copy.f1161a1b1a45')}</p>}
  {recipe.id.startsWith('magus-dataset-')&&<p>{t(recipe.id.startsWith('magus-dataset-dp-otf')?magusText('copy.d1e5c523b0d4'):magusText('copy.cc406ab3e4ea'))} · dataset.yaml + labels.traj · {magusText('copy.591b7247a2ca')}</p>}
  {recipe.id==='magus-summary-phase'&&<p>Cu–Ag · {magusText('copy.4ac5df0f5eba')}</p>}
  {recipe.id==='magus-search-binary-emt'&&<p>EMT · {magusText('copy.0d5c926cb833')} · CPU · config.yaml + formula-pool.txt + inputFold/EMT/emt.yaml</p>}
  {['magus-calculate-kim','magus-search-kim'].includes(recipe.id)&&<p>OpenKIM · CPU · <code>MainCalculator.model</code> · {magusText('copy.28517da756a4')}</p>}
  {recipe.id==='magus-calculate-ani'&&<p>ANI-1ccx · CPU · H/C/N/O · PBC = false · inputFold/ANI/ani.yaml: {'{}'}</p>}
  {recipe.id==='magus-calculate-xtb'&&<p>xTB · {magusText('copy.91ca28910db8')} · CPU · inputFold/XTB/xtb.yaml</p>}
  {recipe.id==='magus-search-tblite'&&<p>TBLite · {magusText('copy.57f90667d2d3')} · CPU · config.yaml + inputFold/TB/tblite.yaml</p>}
  {recipe.id==='magus-calculate-tblite'&&<p>TBLite · {magusText('copy.720188ed2a20')} · CPU · inputFold/TB/tblite.yaml</p>}
  {recipe.id==='magus-search-qe-relax-train-nep'&&<p>{magusText('copy.e7c502bc854b')}</p>}
  {['magus-search-qe-train-nep','magus-search-qe-relax-train-nep'].includes(recipe.id)&&<p>{magusText('copy.69f19650a0fd')}</p>}
  {recipe.id==='magus-search-qe'&&<p>{magusText('copy.7c8f4f2c379c')} · pw.relax · UPF · pw / bwrap</p>}
  {recipe.id==='magus-calculate-qe-relax'&&<p>{magusText('method.ionicRelax')} · pw.relax · UPF · pw / bwrap</p>}
  {recipe.id==='magus-calculate-qe'&&<p>{magusText('copy.6f5397fb3efa')}</p>}
  {recipe.id.startsWith('magus-search-smfr')&&<p>{magusText('copy.172f80468af7')}</p>}
  {recipe.id.startsWith('magus-search-pa')&&<p>{magusText('copy.ff7e46fb9695')}</p>}
  {recipe.id.startsWith('magus-search-queue')&&<p>{magusText('copy.2bbe2c3669c0')}</p>}
  {recipe.id==='magus-generate-layer-pool'&&<p>{magusText('copy.73aee27d575c')} · plane (1–17) / layer (1–80) · config.yaml + formula-pool.txt</p>}
  {recipe.id==='magus-generate-molecular-pool'&&<p>{magusText('copy.7ca675a5041a')} · molMode: true · formulaType: fix / var · config.yaml + formula-pool.txt + 2 XYZ</p>}
  {(recipe.id.startsWith('magus-generate-workers')||['magus-generate-layer-pool','magus-generate-molecular-pool'].includes(recipe.id))&&<p>{magusText('copy.865bbc1791ad')}</p>}
   {['magus-search-train-nep','magus-search-queue-train-nep'].includes(recipe.id)&&<p>{magusText('copy.6a35e2f04a6d')}</p>}
   {Object.entries(test.inputs).map(([port,source])=><label key={port}>
   {t(port.startsWith('model-')?magusText('copy.3e42303211de'):port==='config'?magusText('copy.8a335ee38c45'):port==='structures'?magusText('copy.394b10dd9903'):port)} · <code>{recipe.inputs[port].filename}</code>
   {'path' in source?<input required aria-label={recipe.inputs[port].filename} value={source.path} onChange={e=>onChange({...test,inputs:{...test.inputs,[port]:{path:e.currentTarget.value}}})}/>:<textarea required aria-label={recipe.inputs[port].filename} value={source.text} rows={port==='config'?7:2} onChange={e=>onChange({...test,inputs:{...test.inputs,[port]:{text:e.currentTarget.value}}})}/>}
  </label>)}
  <small>{magusText('copy.b1aab91fc439')} · {Object.values(recipe.outputs).map(item=>item.filename).join(' · ')}</small>
 </fieldset>;
}
