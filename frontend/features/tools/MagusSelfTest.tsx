import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import {t} from '../../ui/i18n';
import type {MagusSelfTest} from '../../../contracts/dto/runs';

// Names come from the pinned MAGUS test directory. Editable input also supports native unittest globs.
const suites='calculator_interfaces calculator_lazy_import calculator_runtime crossover diagnostics formula_pool generator_config host_guest host_guest_history host_guest_operations molecule_safety mutation phasediagram preprocessing search_formula_pool slurm_export spg_generator validate'.split(' ');
export function SuiteSelector({value,change,disabled=false}:{value:string;change:(v:string)=>void;disabled?:boolean}){
 return <label>{magusText('copy.6aea28c18fcb')}<input required list="magus-native-test-suites" value={value} onChange={e=>change(e.currentTarget.value)} disabled={disabled}/><datalist id="magus-native-test-suites"><option value="*">{magusText('copy.1c938ad484c0')}</option>{suites.map(s=><option key={s} value={s}/>)}</datalist></label>;
}
const labels:Record<string,string>={passed:'通过',passed_with_skips:'通过（含跳过）',failed:'失败',error:'错误',skipped:'跳过',empty:'没有匹配的测试',inconsistent:'用例计数不一致',unknown:'未知'};
export function SelfTestResults({report:r}:{report:MagusSelfTest}){
 return <section data-testid="magus-selftest-result"><h4>{magusText('copy.0671f8a74d85')} · {r.selection}</h4><p>{t(labels[r.verdict])}{r.verdict==='inconsistent'?` · ${magusText('copy.cc84e46f8634')} ${r.native_counts.testPass}/${r.total} · ${magusText('copy.3ad2d99c4121')} ${r.passed}/${r.total}`:` · ${magusText('copy.1e9f2561b7cf')} ${r.passed}/${r.total} · ${magusText('copy.28384d7afd2e')} ${r.failed} · ${magusText('copy.0bc1fb72ae1b')} ${r.errors} · ${magusText('copy.fc50a99caae0')} ${r.skipped}`}</p><Disclosure summary={<> {magusText('copy.2d58b3364b00')} ({r.total})</>}><ul>{r.cases.map((c,i)=><li key={i}><code>{c.class_name}.{c.method}</code> · {t(labels[c.status])}</li>)}</ul></Disclosure></section>;
}
export function collectedSelfTest(text:unknown,sha:string|undefined,selection:unknown):MagusSelfTest|null{
 if(typeof text!=='string'||text.length>1024*1024||!sha)return null;try{const r=JSON.parse(text) as MagusSelfTest;
 if(!r.native_counts||!['testAll','testPass','testFail','testError','testSkip'].every(k=>Number.isSafeInteger(r.native_counts[k as keyof typeof r.native_counts]))||r.native_counts.testAll!==r.total||r.source!=='MagusTestReport.html'||r.sha256!==sha||r.selection!==selection||!Object.hasOwn(labels,r.verdict)||!Array.isArray(r.cases)||r.cases.length!==r.total||r.total>4096||![r.passed,r.failed,r.errors,r.skipped].every(n=>Number.isSafeInteger(n)&&n>=0)||!r.cases.every(c=>typeof c.class_name==='string'&&typeof c.method==='string'&&Object.hasOwn(labels,c.status)))return null;return r;
 }catch{return null;}
}
