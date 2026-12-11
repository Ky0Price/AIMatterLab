import {useState} from 'react';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import Field from '../../ui/Field';
import catalog from '../../../contracts/tools/magus-examples.json';
import {l} from './MagusAuthoringForm';
import type {AuthorOperation} from './magus-authoring.mjs';

const groups:Record<string,[string,string]>={bulk:['三维晶体与原型','Bulk crystals and prototypes'],molecule:['分子晶体与构件','Molecular crystals and building blocks'],layer:['二维与分子层','2D and molecular layers'],relax:['已有结构的批量弛豫','Batch relaxation of existing structures'],ml:['机器学习势辅助搜索','ML-assisted search'],cluster:['团簇','Clusters'],surface:['表面重构','Surface reconstruction'],special:['受限结构与主客体','Confined structures and host–guest']};
export type ExampleSelection={id:string;file:string;flags:string[];legacy?:boolean};
export default function MagusExamples({operation,busy,load,geometry}:{operation:AuthorOperation;busy:boolean;load:(example:ExampleSelection,choose?:boolean)=>void;geometry?:string}){
 const [selected,setSelected]=useState('basic');
 const rows=catalog.examples.filter(row=>row.operation===operation).flatMap(row=>[
  {...row,file:'input.yaml',flags:row.flags??[],label:l(row.zh,row.en)},
  ...row.variants?.map(variant=>({...row,file:variant.file,flags:('flags' in variant?variant.flags:undefined)??row.flags??[],label:l(row.zh,row.en)+' · '+l(variant.zh,variant.en)}))??[],
 ]);
 const selection=rows.find(row=>`${row.id}/${row.file}`===selected);
 return <Disclosure summary={l('载入示例','Load example')} data-testid="magus-load-author-example" variant="section">
  <p className="muted">{l('按当前任务查看 MAGUS 2.5.0 官方示例。首次载入时选择本机 MAGUS 源码目录或 examples 文件夹；只读取 YAML，不运行命令，也不复制模型或配套文件。','Official MAGUS 2.5.0 examples for this task. Choose a local MAGUS checkout or examples folder on first use. Loading reads YAML only; it does not execute commands or copy models or other files.')}</p>
  {geometry&&geometry!=='bulk'&&<p>{l('在下面选对应类型的示例，可同时查看它需要的输入和附属文件。','Select an example of this type to see its inputs and supporting files.')}</p>}
  <Field label={l('选择示例','Choose an example')}>{p=><select {...p} data-testid="magus-example-choice" value={selected} onChange={e=>setSelected(e.currentTarget.value)}>
   <option value="basic">{l('工作台入门示例','Workbench quick-start example')}</option>
   {Object.entries(groups).map(([key,label])=>{const matches=rows.filter(row=>row.group===key);return matches.length>0&&<optgroup key={key} label={l(...label)}>{matches.map(row=><option key={`${row.id}/${row.file}`} value={`${row.id}/${row.file}`}>{row.id} · {row.label}</option>)}</optgroup>;})}
  </select>}</Field>
  {selection&&<div data-testid="magus-example-description"><p>{selection.label}</p><p><code>magus {operation}{selection.flags.length?' '+selection.flags.join(' '):''}</code> · <code>{selection.id}/{selection.file}</code></p>
   {!!selection.inputs.length&&<p>{l('还需核对：','Also review: ')}{selection.inputs.join(' · ')}</p>}
   {selection.legacy&&<p>{l('此条仅在接入版 MAGUS eff10ec6 中存在。','This entry is from the MAGUS integration revision eff10ec6.')}</p>}
  </div>}
  <div className="button-row">
   <Button disabled={busy} data-testid="magus-apply-example" onClick={()=>load(selection??{id:'basic',file:'input.yaml',flags:[]})}>{l('载入到 YAML 草稿','Load into YAML draft')}</Button>
   {selection&&<Button disabled={busy} data-testid="magus-example-source" onClick={()=>load(selection,true)}>{l('改选示例目录并载入','Choose another examples folder and load')}</Button>}
  </div>
 </Disclosure>;
}
