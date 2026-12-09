import Disclosure from '../../ui/Disclosure';
import type {MagusQeTraining} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

export default function QeTrainingResults({report:r}:{report:MagusQeTraining}){
 if(r?.mode!=='qe-training'||!Array.isArray(r.rounds)||!r.rounds.length)return null;
 return <section data-testid="qe-training-results"><h3>{t(r.reference_correction==='DFTRelax'?'ML 搜索 · QE 弛豫末态与 GPU 训练':'ML 搜索 · QE 标注与 GPU 训练')}</h3><p>{t('输入训练集')}：{r.seed_frames} · {t('训练集兼作测试集，无独立精度评估。')}</p>
  <p>{t('参考计算 / 新增 / 累计')}</p>{r.rounds.map(g=><Disclosure key={g.round} data-testid={'qe-training-round-'+g.round} summary={<> {t(g.stage==='initial_pool'?'初始训练池':'代数')} {g.number}{g.reference_mode&&` · ${g.reference_mode==='scf'?'SCF':'DFTRelax'}`} · {g.returned} / {g.added.length} / {g.dataset_frames}</>}><p>{t('候选编号')}：{g.added.join(', ')||'—'}</p>{g.reference_mode==='relax'&&<ul data-testid="qe-training-terminal-labels">{g.references?.filter(a=>a.added).map(a=><li key={a.id}>{a.id} · BFGS {a.bfgs_steps} · {t('最大位移')} {a.max_displacement_A?.toFixed(5)} Å</li>)}</ul>}{g.used_model_sha256&&<p>{t('本代弛豫使用的模型')}<br/><code>{g.used_model_sha256}</code></p>}<p>{t('本轮训练输出')}<br/><code>{g.model_sha256}</code></p></Disclosure>)}
 </section>;
}
