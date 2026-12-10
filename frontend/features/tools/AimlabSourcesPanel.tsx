import {magusText} from '../../ui/magus-text';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import type {AimlabSourceInspection,AimlabSourceSummary} from '../../../contracts/dto/tools';
import {aimlabSources} from '../../api/tools';
import {t} from '../../ui/i18n';

export default function AimlabSourcesPanel(){
 const [records,setRecords]=useState<AimlabSourceSummary[]>([]),[candidate,setCandidate]=useState<AimlabSourceInspection|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const mounted=useRef(false),operation=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function action(work:()=>Promise<void>){
  if(operation.current)return;operation.current=true;setBusy(true);setError('');
  try{await work();}catch(e){if(mounted.current)setError(e instanceof Error?e.message:String(e));}
  finally{operation.current=false;if(mounted.current)setBusy(false);}
 }
 async function refresh(){const values=await aimlabSources.list();if(mounted.current)setRecords(values);}
 const registered=records.find(item=>item.tool_id===candidate?.id);
 function choose(){void action(async()=>{
  const result=await aimlabSources.choose();if(!result.source_root||!mounted.current)return;
  const checked=await aimlabSources.inspect(result.source_root);
  if(!mounted.current)return;
  setCandidate(checked);await refresh();
 });}
 function save(){if(!candidate)return;const checked=candidate;void action(async()=>{
  const value={source_root:checked.source_repo_root,commit:checked.source_commit,expected_declaration_sha256:checked.declaration_sha256};
  const stored=registered?await aimlabSources.update({...value,tool_id:checked.id,expected_revision:registered.revision}):await aimlabSources.register(value);
  if(stored.version.declaration_sha256!==checked.declaration_sha256)throw Error(t('登记版本与已检查的声明不符。'));
  if(!mounted.current)return;
   setCandidate(null);await refresh();
 });}
 return <Disclosure className="card tool-packages-panel" data-testid="aimlab-sources-panel" summary={<> {t('内部源码声明')}</>}>
  <p>{t('选择含内部声明的已提交 Git 仓库。登记固定提交，不复制源码、不安装软件。')}</p>
  <div className="button-row"><button className="button" data-testid="aimlab-source-choose" disabled={busy} onClick={choose}>{t('选择并检查源码')}</button><button className="button" disabled={busy} onClick={()=>void action(refresh)}>{t('读取已登记源码')}</button></div>
  {busy&&<Notice compact>{t('处理中…')}</Notice>}{error&&<Notice compact severity="error">{error}</Notice>}
  {candidate&&<div data-testid="aimlab-source-candidate"><h3>{candidate.name}</h3><p>{t('声明检查通过；软件安装与功能测试未执行。')}</p><p><code>{candidate.source_commit}</code></p><p>{candidate.function_count} {t('项功能')} · {candidate.test_case_count} {t('项用例')}</p>{candidate.worktree_dirty&&<p>{t('工作树有修改；运行环境必须使用干净的候选提交。')}</p>}<button className="button primary" data-testid="aimlab-source-register" disabled={busy||registered?.declaration_sha256===candidate.declaration_sha256} onClick={save}>{t(registered?'更新已登记源码':'登记此源码')}</button></div>}
  {records.length>0&&<ul>{records.map(item=><li key={item.tool_id}>{item.name} · <code>{item.source_commit.slice(0,12)}</code> · {t('声明已登记')}</li>)}</ul>}
   <p>{magusText('source.sshHint')}</p>
 </Disclosure>;
}
