import Disclosure from '../../ui/Disclosure';
import {useState} from 'react';
import type {MagusSimilarity,MagusSimilarityCounts} from '../../../contracts/dto/runs';
import {t} from '../../ui/i18n';

const names=['naive','zurek','PMG-SM','soap'];
export function SimilarityConfig(){
 const [order,setOrder]=useState(['naive','zurek']),[gate,setGate]=useState('or'),[fp,setFp]=useState('nepdes');
 const toggle=(n:string)=>setOrder(order.includes(n)?order.filter(k=>k!==n):[...order,n]);
 const examples:Record<string,string>={naive:'{dE: 0.01, dV: 0.05}',zurek:'{angle_tol: 3.0, stol: 0.05, to_primitive: true}','PMG-SM':'{scale: true, stol: 0.3}',soap:'{periodic: true, rcut: 6.0, nmax: 8, lmax: 6, threshold: 0.95}'};
 return <Disclosure data-testid="magus-similarity-config" summary={<> {t('结构去重与聚类指纹')}</>}><p>{t('按所需顺序勾选比较器，再将下方配置加入项目输入。')}</p>{names.map(n=><label key={n}><input type="checkbox" checked={order.includes(n)} onChange={()=>toggle(n)}/>{n}</label>)}<label>{t('比较器组合')}<select value={gate} onChange={e=>setGate(e.target.value)}><option value="or">OR · {t('任一匹配')}</option><option value="and">AND · {t('全部匹配')}</option></select></label><label>{t('聚类指纹')}<select value={fp} onChange={e=>setFp(e.target.value)}><option>nepdes</option><option>soap</option></select></label>{order.length?<pre>{`Comparator:\n  connect: ${gate}\n  comparator_list: [${order.join(', ')}]\n${order.map(n=>`  ${n}: ${examples[n]}`).join('\n')}\nFingerprint: ${fp==='soap'?'{name: soap, periodic: true, r_cut: 5.0, nmax: 6, lmax: 4}':'{name: nepdes}'}`}</pre>:<p>{t('请至少选择一个比较器。')}</p>}</Disclosure>;
}

const sha=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export function validSimilarity(s?:MagusSimilarity,c?:MagusSimilarityCounts){
 if(s===undefined&&c===undefined)return true; // Older stage reports did not observe the population plugins.
 if(!s||!c||!['and','or'].includes(s.gate)||!s.gate_plugin||!sha(s.gate_plugin.sha256)||!Array.isArray(s.components)||!s.components.length||s.components.length>names.length||!s.fingerprint||!Number.isFinite(s.symprec_A)||s.symprec_A<=0)return false;
 const plugins=[s.fingerprint,...s.components],keys=s.components.map(v=>v?.name);
 if(!plugins.every(v=>v&&typeof v.class==='string'&&sha(v.sha256)&&v.settings&&typeof v.settings==='object'&&!Array.isArray(v.settings)&&Object.values(v.settings).every(x=>typeof x==='boolean'||Number.isFinite(x)))||!keys.every(k=>names.includes(k))||new Set(keys).size!==keys.length||!['soap','nepdes'].includes(s.fingerprint.name)||s.fingerprint.name==='nepdes'&&!sha(s.nepdes_sha256))return false;
 if(!s.packages||!s.soap_api||!Object.values(s.packages).every(v=>typeof v==='string')||!Object.values(s.soap_api).every(v=>['native','keyword-aliases'].includes(v)))return false;
 return [c.pairs,c.matches,c.gate_builds,c.fingerprint_builds,c.fingerprint_calls].every(count)&&c.gate_builds>0&&c.gate_builds===c.fingerprint_builds&&c.matches<=c.pairs&&Array.isArray(c.component_calls)&&c.component_calls.length===keys.length&&c.component_calls[0]===c.pairs&&c.component_calls.every((n,i)=>count(n)&&(!i||n<=c.component_calls[i-1]))&&(c.fingerprint_calls===0?c.dimension===null:count(c.dimension)&&c.dimension!==0);
}
export function SimilarityResults({spec:s,counts:c}:{spec?:MagusSimilarity;counts?:MagusSimilarityCounts}){
 if(!s||!c||!validSimilarity(s,c))return null;
 return <section data-testid="magus-search-similarity"><h5>{t('结构去重与聚类指纹')}</h5><p>{s.components.map(v=>v.name).join(' '+s.gate.toUpperCase()+' ')} · {t('判为相似 / 比较次数')}：{c.matches} / {c.pairs}</p><table><thead><tr><th>{t('比较器')}</th><th>{t('实际调用次数')}</th></tr></thead><tbody>{s.components.map((p,i)=><tr key={p.name}><td>{p.name}</td><td>{c.component_calls[i]}</td></tr>)}</tbody></table><p>{t('聚类指纹')}：{s.fingerprint.name} · {t('实际调用次数')}：{c.fingerprint_calls} · {t('向量维数')}：{c.dimension??'—'}</p><small>{t('匹配次数不是去重结构数；读取已缓存的指纹不计入计算次数。')}</small><Disclosure summary={<> {t('插件参数与环境版本')}</>}><pre>{JSON.stringify(s,null,2)}</pre></Disclosure></section>;
}
