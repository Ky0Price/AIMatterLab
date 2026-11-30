import {t} from '../../ui/i18n';
import type {MagusUpdateCandidate} from '../../../contracts/dto/runs';
export function UpdateOptions({params,disabled,change}:{params:Record<string,unknown>;disabled:boolean;change:(v:Record<string,unknown>)=>void}){
 return <fieldset disabled={disabled}><legend>{t('隔离更新')}</legend><p>{t('使用已登记的固定提交，在独立目录安装候选版本。不联网、不替换现有环境。')}</p><label><input type="checkbox" checked={params.force===true} onChange={e=>change({...params,force:e.currentTarget.checked})}/>{t('强制重新安装，不重装依赖')} (--force)</label><label><input type="checkbox" checked={params.user===true} onChange={e=>change({...params,user:e.currentTarget.checked})}/>{t('安装到候选环境的用户目录')} (--user)</label></fieldset>;
}
export function UpdateCandidate({report:r}:{report:MagusUpdateCandidate}){
 return <section data-testid="magus-update-candidate"><h4>{t('候选安装已核验')} · MAGUS {r.version}</h4><p>{t('当前项目仍使用原环境。')}</p><dl><dt>Git</dt><dd><code>{r.commit}</code></dd><dt>MAGUS CLI</dt><dd><code>{r.cli}</code></dd><dt>Python</dt><dd><code>{r.python}</code></dd>{r.userbase&&<><dt>PYTHONUSERBASE</dt><dd><code>{r.userbase}</code></dd></>}</dl></section>;
}
