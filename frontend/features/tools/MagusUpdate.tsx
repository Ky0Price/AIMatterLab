import {magusText} from '../../ui/magus-text';
import type {MagusUpdateCandidate} from '../../../contracts/dto/runs';
export function UpdateOptions({params,disabled,change}:{params:Record<string,unknown>;disabled:boolean;change:(v:Record<string,unknown>)=>void}){
 return <fieldset disabled={disabled}><legend>{magusText('copy.bb6063f7e714')}</legend><p>{magusText('copy.0c48c38294c2')}</p><label><input type="checkbox" checked={params.force===true} onChange={e=>change({...params,force:e.currentTarget.checked})}/>{magusText('copy.0d87b7f8b682')} (--force)</label><label><input type="checkbox" checked={params.user===true} onChange={e=>change({...params,user:e.currentTarget.checked})}/>{magusText('copy.23928e2ac531')} (--user)</label></fieldset>;
}
export function UpdateCandidate({report:r}:{report:MagusUpdateCandidate}){
 return <section data-testid="magus-update-candidate"><h4>{magusText('copy.516da6d05644')} · MAGUS {r.version}</h4><p>{magusText('copy.9e12d077a4a9')}</p><dl><dt>Git</dt><dd><code>{r.commit}</code></dd><dt>MAGUS CLI</dt><dd><code>{r.cli}</code></dd><dt>Python</dt><dd><code>{r.python}</code></dd>{r.userbase&&<><dt>PYTHONUSERBASE</dt><dd><code>{r.userbase}</code></dd></>}</dl></section>;
}
