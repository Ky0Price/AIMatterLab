import assert from 'node:assert/strict';
import test from 'node:test';
import * as taskFields from '../../contracts/workflows/task-fields.mjs';
import * as fileBindings from '../../contracts/workflows/task-input-fields.mjs';
import * as fieldLabels from '../../frontend/ui/parameter-label.mjs';
import * as fieldPresentation from '../../frontend/ui/task-fields.mjs';
import {fixtureDisclosure,frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const jsx=(type,props)=>({type,props});
let renderState;
const controls=frontendComponentLoader({
 react:{useState:value=>{
  const state=renderState,index=state.cursor++;
  if(index>=state.values.length)state.values.push(value);
  return [state.values[index],next=>{state.values[index]=next;}];
 }},
 'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
 'lucide-react':{FolderOpen:'FolderOpen',FileText:'FileText',Plus:'Plus',X:'X'},
 './Button':{default:'button'},
 './Disclosure':{default:fixtureDisclosure},
 './Field':{default:({label,children})=>jsx('div',{children:[label,children({id:'field'})]})},
 './i18n':{t:value=>value},
 './parameter-label.mjs':fieldLabels,
 './task-fields.mjs':fieldPresentation,
 '../../contracts/workflows/task-fields.mjs':taskFields,
 '../../contracts/workflows/task-input-fields.mjs':fileBindings,
 '../api/studio':{invoke:()=>assert.fail('The renderer must not read files while presenting fields')},
});
const {GroupedParameterFields,workflowFileView}=controls('frontend/ui/ParameterFields.tsx');
const field=(key,label,type='file')=>({key,label,type,required:true});
const steps=[
 {title:'运行清单',fields:[field('files','训练输入','files')]},
 {title:'配置',fields:[field('training.config','训练配置'),field('training.validation','验证数据')]},
 {title:'复核',fields:[field('training.review_file','人工复核'),field('notes.output_file','输出位置')]},
];

function nodes(item){
 if(Array.isArray(item))return item.flatMap(nodes);
 if(!item||typeof item!=='object')return [];
 if(typeof item.type==='function')return nodes(item.type(item.props));
 return [item,...nodes(item.props?.children)];
}
function expand(item){
 if(Array.isArray(item))return item.map(expand);
 if(!item||typeof item!=='object')return item;
 if(typeof item.type==='function')return expand(item.type(item.props));
 return {...item,props:{...item.props,children:expand(item.props?.children)}};
}
function text(item){
 if(Array.isArray(item))return item.map(text).join('');
 if(!item||typeof item!=='object')return typeof item==='string'?item:'';
 return typeof item.type==='function'?text(item.type(item.props)):text(item.props?.children);
}
function fixture(parameters,{manualEdits,savedSteps=steps,fields=steps.flatMap(step=>step.fields)}={}){
 const actions=[],previews=[];
 const state={values:[],cursor:0};
 const props={fields,parameters,fileView:workflowFileView(steps,parameters,savedSteps),
  manualEdits,compact:true,onChange:(key,value)=>actions.push([key,value]),onPreview:file=>previews.push(file),onError:assert.fail};
 const render=()=>{renderState=state;state.cursor=0;return expand(GroupedParameterFields(props));};
 const rows=key=>nodes(render()).filter(node=>node.props?.['data-field']===key).flatMap(field=>
  nodes(field.props.children).filter(node=>node.props?.className==='parameter-file parameter-input-file'));
 return {actions,previews,render,rows};
}
const preview=row=>nodes(row).find(node=>node.type==='button'&&node.props?.['aria-label']?.startsWith('预览实际文件 '));
const remove=row=>nodes(row).find(node=>node.type==='button'&&node.props?.['aria-label']?.startsWith('移除文件 · '));
const input=row=>nodes(row).find(node=>node.type==='input');
function editPath(f,key,index,value){
 input(f.rows(key)[index]).props.onChange({currentTarget:{value}});
 input(f.rows(key)[index]).props.onBlur();
}

test('58f3d61d: field guidance is shown in its own disclosure and edits use the actual value',()=>checkGenerated(({index,string})=>{
 const words='abcdefghijklmnopqrstuvwxyz';
 const entry={...field(`sample${index}`,`Label ${string(words)}`,'text'),description:`Guidance ${string(words)}`};
 const value=`Value ${string(words)}`,updated=`Updated ${string(words)}`;
 const f=fixture({[entry.key]:value},{fields:[entry],manualEdits:{[entry.key]:index+1}});
 const rendered=nodes(f.render());
 const notes=rendered.find(node=>node.props?.className==='parameter-notes');
 assert(notes,'Field guidance should be available through the notes disclosure');
 assert(text(notes).includes(entry.description));
 assert(!text(notes).includes(value));
 const editable=rendered.find(node=>node.type==='input'&&node.props.value===value);
 assert(editable,'Value remains in the editable field');
 editable.props.onChange({target:{value:updated}});
 assert.deepEqual(f.actions,[[entry.key,updated]]);
}));

test('declared roles own edits to the exact execution entry and keep same basenames in different directories distinct',()=>{
 const existing='/task/train/input.yaml',other='/task/eval/input.yaml',newConfig='/task/train/next.yaml';
 const prior={engine:'hotpp.train',files:[existing,other],training:{config:existing,validation:other,review_file:other},
  notes:{output_file:'/references/output.yaml'}};
 const f=fixture(prior,{manualEdits:{'training.config':5}});
 const [training,validation]=f.rows('files');
 assert.match(text(training),/配置 · 训练配置/);
 assert.match(text(validation),/配置 · 验证数据/);
 assert.match(text(validation),/复核 · 人工复核/);
 assert.doesNotMatch(text(training),/验证数据/);
 assert.equal(preview(training),undefined);
 assert.equal(remove(training),undefined);
 assert.equal(input(training),undefined);
 const [config]=f.rows('training.config'),[data]=f.rows('training.validation');
 assert.match(text(config),/在执行清单中/);
 assert.match(text(f.rows('notes.output_file')[0]),/未列入执行清单/);
 preview(config).props.onClick();
 preview(data).props.onClick();
 assert.deepEqual(f.previews,[existing,other]);
 editPath(f,'training.config',0,newConfig);
 const [[key,value]]=f.actions;
 assert.deepEqual([key,value],['training.config',newConfig]);
 const binding=fileBindings.bindWorkflowInputFields(steps,taskFields.setParameter(prior,key,value),{previous:prior,changes:{[key]:value}});
 assert.deepEqual(binding.files,[other,newConfig]);
 assert.equal(binding.training.config,newConfig);
 assert.equal(binding.training.validation,other);
 assert.equal(binding.training.review_file,other);
 assert.equal(binding.notes.output_file,prior.notes.output_file);
 const reopened=fixture(binding,{manualEdits:{[key]:6}});
 assert.match(text(reopened.rows('training.config')[0]),/next\.yaml/);
 assert.match(text(reopened.rows('files')[1]),/训练配置/);
 assert.match(text(reopened.render()),/训练配置/);
});

test('only a uniquely bound old basename can transfer manifest controls to its role',()=>{
 const roleField=field('training.config','训练配置');
 const named='/draft/input.yaml',other='/other/input.yaml';
 const known=fixture({files:[named],training:{config:'input.yaml'}});
 assert.equal(preview(known.rows('files')[0]),undefined);
 preview(known.rows('training.config')[0]).props.onClick();
 assert.deepEqual(known.previews,[named]);
 const unresolved=fixture({files:[named,other],training:{config:'input.yaml'}});
 assert(unresolved.rows('files').every(row=>preview(row)&&remove(row)&&input(row)));
 const old=fixture({files:[named],training:{config:named}},{fields:[steps[0].fields[0],roleField],savedSteps:null});
 assert(preview(old.rows('files')[0]));
 assert(preview(old.rows('training.config')[0]));
});

test('editing and removing a visible manifest entry preserves its actual list position',()=>{
 const params={files:['',null,'/draft/readme.txt','/draft/run.in']};
 const f=fixture(params,{fields:steps[0].fields});
 const [readme,script]=f.rows('files');
 editPath(f,'files',1,'/draft/new.in');
 remove(readme).props.onClick();
 assert.deepEqual(f.actions,[
  ['files',['',null,'/draft/readme.txt','/draft/new.in']],
  ['files',['',null,'/draft/run.in']],
 ]);
 assert.deepEqual(params.files,['',null,'/draft/readme.txt','/draft/run.in']);
});

test('reference tags require explicit metadata and yield to actual manifest membership',()=>{
 const config='/draft/input.yaml',source='/draft/raw.xyz';
 const reference={...field('provenance.raw_file','数据来源'),reference_only:true};
 const savedSteps=[...steps.slice(0,2),{title:'来源',fields:[reference]}];
 const fields=[...steps[0].fields,...steps[1].fields,reference];
 const draft={engine:'hotpp.train',files:[config],training:{config},provenance:{raw_file:source}};
 const declared=fixture(draft,{fields,savedSteps});
 assert.match(text(declared.rows('provenance.raw_file')[0]),/仅供参考/);
 const included=fixture({...draft,files:[config,source]},{fields,savedSteps});
 assert.match(text(included.rows('provenance.raw_file')[0]),/在执行清单中/);
 assert(preview(included.rows('files')[1]));
});

test('module editors directly render only primary fields; a required secondary remains in a closed menu and uses the same onChange',()=>{
 const fields=[
  {key:'count',label:'Count',type:'integer',required:true,display:{priority:100,advanced:false}},
  {key:'secondary',label:'Secondary',type:'integer',required:true,display:{priority:95,advanced:true,reason:'Rarely changed'}},
 ];
 const f=fixture({count:0},{fields}),tree=f.render();
 const menu=nodes(tree).find(node=>node.props?.className==='advanced-field-group');
 assert.equal(Boolean(menu.props.open),false);
 assert.match(text(menu.props.children[0]),/二级参数.*待补充/);
 const secondary=nodes(menu).find(node=>node.props?.['data-field']==='secondary');
 assert(secondary);
 const input=nodes(secondary).find(node=>node.type==='input');
 input.props.onChange({target:{value:'6'}});
 assert.deepEqual(f.actions,[['secondary',6]]);
 const primary=nodes(tree).find(node=>node.props?.['data-field']==='count');
 assert.equal(nodes(primary).find(node=>node.type==='input').props.value,0);
 assert(!nodes(menu).includes(primary));
});

test('path editing permits clearing and typing before one explicit save or Escape',()=>{
 const f=fixture({files:['/draft/run.in']},{fields:steps[0].fields});
 const path=()=>input(f.rows('files')[0]).props;
 path().onChange({currentTarget:{value:''}});
 assert.equal(path().value,'');
 assert.deepEqual(f.actions,[]);
 path().onBlur();
 assert.deepEqual(f.actions,[]);
 assert.equal(path().value,'/draft/run.in');
 path().onChange({currentTarget:{value:'/draft/'}});
 path().onKeyDown({key:'Escape',preventDefault(){},stopPropagation(){}});
 assert.equal(path().value,'/draft/run.in');
 path().onChange({currentTarget:{value:'/draft/new.in'}});
 path().onKeyDown({key:'Enter',preventDefault(){}});
 path().onBlur();
 assert.deepEqual(f.actions,[['files',['/draft/new.in']]]);
});

test('a Windows alias of the same mount path is one manifest row with the actual role',()=>{
 const windows=String.raw`C:\owned\input.yaml`,mount='/mnt/c/owned/input.yaml';
 const other='/mnt/c/Other/input.yaml';
 const params={files:[windows,mount,other],training:{config:mount}};
 const f=fixture(params);
 assert.equal(f.rows('files').length,2);
 assert.match(text(f.rows('files')[0]),/配置 · 训练配置/);
 assert(preview(f.rows('files')[1]));
 assert.equal(preview(f.rows('files')[0]),undefined);
 assert.deepEqual(params.files,[windows,mount,other]);
 const list=fixture({files:[windows,mount,other]},{fields:steps[0].fields});
 remove(list.rows('files')[0]).props.onClick();
 assert.deepEqual(list.actions,[['files',[other]]]);
});
