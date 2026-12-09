import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {fieldMissing} from '../../contracts/workflows/task-fields.mjs';
import {parameterDisplayLabel} from '../../frontend/ui/parameter-label.mjs';
import {moduleFields} from '../../frontend/ui/task-fields.mjs';
import {moduleFieldValue} from '../../frontend/features/workflows/task-module-fields.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const source=fs.readFileSync(new URL('../../frontend/features/workflows/AgentTaskPage.tsx',import.meta.url),'utf8');
const ast=ts.createSourceFile('AgentTaskPage.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let card;
function walk(n){
 if(ts.isJsxElement(n)&&n.openingElement.attributes.properties.some(a=>a.name?.getText(ast)==='data-testid'&&a.initializer?.text==='module-field-preview'))card=n.getText(ast);
 ts.forEachChild(n,walk);
}walk(ast);
assert(card);
const compile=text=>ts.transpileModule(text,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
const preview=new Function('React','primary','step','parameters','fieldMissing','moduleFieldValue','locateField','parameterDisplayLabel','t',compile('return ('+card+');'));
function fixture(value,type='list',fields){
 const parameters={cv:{atoms:value}},before=structuredClone(parameters),field={key:'cv.atoms',label:'Atoms',type,required:true}, calls=[];
 const {primary}=moduleFields(fields||[field]);
 const element=preview(React,primary,{id:'cv-step'},parameters,fieldMissing,moduleFieldValue,(...args)=>calls.push(args),parameterDisplayLabel,x=>x);
 return {parameters,before,field,calls,element,html:renderToStaticMarkup(element),summary:moduleFieldValue(field,parameters,x=>x)};
}
function buttons(node){if(!node||typeof node!=='object')return [];return [...(node.type==='button'?[node]:[]),...React.Children.toArray(node.props?.children).flatMap(buttons)];}

test('actual module card compresses a 32-index list, preserves the readable name and locates the original editable field',()=>{
 const f=fixture(Array.from({length:32},(_,i)=>i));assert.match(f.html,/32 项 · 0–31/);assert(f.summary.length<40);assert.match(f.html,/>Atoms</);assert.doesNotMatch(f.html,/>cv\.atoms</);
 buttons(f.element)[0].props.onClick();assert.deepEqual(f.calls,[['cv-step','cv.atoms']]);assert.deepEqual(f.parameters,f.before);
});

test('noncontiguous, descending and long scalar lists retain original preview order and bounded text',()=>{
 for(const values of [[7,1,8,3,20,2,9],[9,8,7,6,5,4,3],Array(8).fill('x'.repeat(1000))]){
  const f=fixture(values);assert(f.summary.length<120);assert.doesNotMatch(f.summary,/–/);assert.deepEqual(f.parameters,f.before);
 }
 assert.match(fixture([7,1,8,3,20,2,9]).html,/7 项 · 7, 1, 8/);
 assert.equal(fixture([3,1,2]).summary,'3, 1, 2');
});

test('matrix and ragged nested values use dimensions or row count; file summaries keep basenames',()=>{
 const matrix=fixture([[8.18,0,0],[0,8.18,0],[0,0,8.18]]);assert.equal(matrix.summary,'3 × 3');assert.doesNotMatch(matrix.html,/8\.18/);assert.deepEqual(matrix.parameters,matrix.before);
 assert.match(fixture([[1],[2,3]]).summary,/^2 /);
 const files=fixture(['/owned/a.xyz','/owned/b.xyz','/owned/c.xyz'],'files');assert.equal(files.summary,'3 个文件 · a.xyz, b.xyz…');assert.doesNotMatch(files.html,/\/owned\//);assert.deepEqual(files.parameters,files.before);
});

test('previews preserve a saved false and do not present a default as a saved value',()=>{
 assert.equal(fixture(false,'boolean').summary,'否');
 const fields=[{key:'cv.atoms',label:'Defaultable',type:'integer',required:false,default:12,default_source:'Declaration'}];
 const f=fixture(undefined,'integer',fields);
 assert.match(f.html,/Defaultable<\/span><strong>—/);
 assert.doesNotMatch(f.html,/>12</);
 assert.deepEqual(f.parameters,f.before);
});

test('equal display priorities preserve declaration order in both tiers, including required secondary fields',()=>{
 const field=(key,required,advanced)=>({key,required,display:{priority:70,advanced}});
 const fields=[field('first',false,false),field('optional-secondary',false,true),field('second',true,false),field('required-secondary',true,true)];
 const {primary,advanced}=moduleFields(fields);
 assert.deepEqual(primary.map(field=>field.key),['first','second']);
 assert.deepEqual(advanced.map(field=>field.key),['optional-secondary','required-secondary']);
});

test('preview follows the declared tier and displays units and real missing status without imposing a cap',()=>{
 const field=(key,label,priority,advanced=false)=>({key,label,type:'number',required:true,unit:'ps',display:{priority,advanced}});
 const fields=[field('unknown','Fourth primary',50),field('secondary','Secondary field',100,true),field('cv.atoms','Period',99),field('missing','Missing field',98),field('also','Third primary',72),{key:'unranked',label:'Legacy required',type:'text',required:true}];
 const f=fixture(0,'number',fields);
 assert.equal(buttons(f.element).length,4);assert.match(f.html,/Period<\/span><strong>0 <small>ps/);assert.match(f.html,/Missing field<\/span><strong>待补充 <small>ps/);
 assert.match(f.html,/Fourth primary/);assert.doesNotMatch(f.html,/Secondary field|Legacy required/);assert.deepEqual(f.parameters,f.before);
 assert.doesNotMatch(source,/data-testid="(?:workflow-key-parameters|workflow-entry-summary|workflow-overview)"/);
});

test('d22ebcf2: a contiguous atom group becomes a bounded read-only summary with exact field navigation',()=>checkGenerated(({integer})=>{
 const start=integer(0,200),count=integer(8,160),values=Array.from({length:count},(_,i)=>start+i),f=fixture(values);
 assert.equal(f.summary,`${count} 项 · ${start}–${start+count-1}`);
 buttons(f.element)[0].props.onClick();
 assert.deepEqual(f.calls,[['cv-step','cv.atoms']]);assert.deepEqual(f.parameters,f.before);
}));
