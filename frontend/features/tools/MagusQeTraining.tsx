import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusQeTraining} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function QeTrainingResults({report:r}:{report:MagusQeTraining}){
 if(r?.mode!=='qe-training'||!Array.isArray(r.rounds)||!r.rounds.length)return null;
 return <section data-testid="qe-training-results"><h3>{t(r.reference_correction==='DFTRelax'?magusText('preset.qeRelaxTrain'):magusText('preset.qeTrain'))}</h3><p>{magusText('copy.6bbc9ddd3c19')}：{r.seed_frames} · {magusText('copy.5a140bcfb8ea')}</p>
  <p>{magusText('copy.f86c7a09e26d')}</p>{r.rounds.map(g=><Disclosure key={g.round} data-testid={'qe-training-round-'+g.round} summary={<> {t(g.stage==='initial_pool'?magusText('copy.03dd4a070c7a'):magusText('copy.1134b29b83de'))} {g.number}{g.reference_mode&&` · ${g.reference_mode==='scf'?'SCF':'DFTRelax'}`} · {g.returned} / {g.added.length} / {g.dataset_frames}</>}><p>{magusText('copy.9eacb07d1f60')}：{g.added.join(', ')||'—'}</p>{g.reference_mode==='relax'&&<ul data-testid="qe-training-terminal-labels">{g.references?.filter(a=>a.added).map(a=><li key={a.id}>{a.id} · BFGS {a.bfgs_steps} · {magusText('copy.8e2d5ef89d0b')} {a.max_displacement_A?.toFixed(5)} Å</li>)}</ul>}{g.used_model_sha256&&<p>{magusText('copy.d8793cf7e793')}<br/><code>{g.used_model_sha256}</code></p>}<p>{magusText('copy.08d27f3d2c1a')}<br/><code>{g.model_sha256}</code></p></Disclosure>)}
 </section>;
}
