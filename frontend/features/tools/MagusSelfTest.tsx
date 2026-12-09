import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';
import type {MagusSelfTest} from '../../../contracts/dto/runs';

// Names come from the pinned MAGUS test directory. Editable input also supports native unittest globs.
const suites='calculator_interfaces calculator_lazy_import calculator_runtime crossover diagnostics formula_pool generator_config host_guest host_guest_history host_guest_operations molecule_safety mutation phasediagram preprocessing search_formula_pool slurm_export spg_generator validate'.split(' ');
export function SuiteSelector({value,change,disabled=false}:{value:string;change:(v:string)=>void;disabled?:boolean}){
 return <label>{t('自测套件或匹配模式')}<input required list="magus-native-test-suites" value={value} onChange={e=>change(e.currentTarget.value)} disabled={disabled}/><datalist id="magus-native-test-suites"><option value="*">{t('全部原生套件')}</option>{suites.map(s=><option key={s} value={s}/>)}</datalist></label>;
}
const labels:Record<string,string>={passed:'通过',passed_with_skips:'通过（含跳过）',failed:'失败',error:'错误',skipped:'跳过',empty:'没有匹配的测试',inconsistent:'用例计数不一致',unknown:'未知'};
export function SelfTestResults({report:r}:{report:MagusSelfTest}){
 return <section data-testid="magus-selftest-result"><h4>{t('原生自测')} · {r.selection}</h4><p>{t(labels[r.verdict])}{r.verdict==='inconsistent'?` · ${t('汇总通过数')} ${r.native_counts.testPass}/${r.total} · ${t('标记成功的用例行')} ${r.passed}/${r.total}`:` · ${t('通过')} ${r.passed}/${r.total} · ${t('失败')} ${r.failed} · ${t('错误')} ${r.errors} · ${t('跳过')} ${r.skipped}`}</p><Disclosure summary={<> {t('测试方法')} ({r.total})</>}><ul>{r.cases.map((c,i)=><li key={i}><code>{c.class_name}.{c.method}</code> · {t(labels[c.status])}</li>)}</ul></Disclosure></section>;
}
export function collectedSelfTest(text:unknown,sha:string|undefined,selection:unknown):MagusSelfTest|null{
 if(typeof text!=='string'||text.length>1024*1024||!sha)return null;try{const r=JSON.parse(text) as MagusSelfTest;
 if(!r.native_counts||!['testAll','testPass','testFail','testError','testSkip'].every(k=>Number.isSafeInteger(r.native_counts[k as keyof typeof r.native_counts]))||r.native_counts.testAll!==r.total||r.source!=='MagusTestReport.html'||r.sha256!==sha||r.selection!==selection||!Object.hasOwn(labels,r.verdict)||!Array.isArray(r.cases)||r.cases.length!==r.total||r.total>4096||![r.passed,r.failed,r.errors,r.skipped].every(n=>Number.isSafeInteger(n)&&n>=0)||!r.cases.every(c=>typeof c.class_name==='string'&&typeof c.method==='string'&&Object.hasOwn(labels,c.status)))return null;return r;
 }catch{return null;}
}
