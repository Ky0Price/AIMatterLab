import {pixelFontSize} from "../ui-font.mjs";
import {useEffect,useRef} from 'react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

(self as any).MonacoEnvironment={getWorker:()=>new EditorWorker()};
// Monaco cancels background tokenization when its model is disposed on tab changes.
// Treat that exact cancellation as expected; all other async failures remain visible.
window.addEventListener('unhandledrejection',event=>{const e=event.reason;if(e instanceof Error&&e.name==='Canceled'&&e.message==='Canceled')event.preventDefault();});
const themeTokens = {
 'editor.background':'--surface-sunken',
 'editor.foreground':'--text',
 'editorLineNumber.foreground':'--text-subtle',
 'editorLineNumber.activeForeground':'--text',
 'editorCursor.foreground':'--accent',
 'editor.selectionBackground':'--editor-selection',
 'editor.inactiveSelectionBackground':'--editor-selection-inactive',
 'editor.lineHighlightBackground':'--editor-line-highlight',
};
function editorTheme(theme?:string){
 const root=document.documentElement,light=(theme??root.dataset.theme)==='light';
 const style=getComputedStyle(root),name=light?'aimatterlab-light':'aimatterlab-dark';
 const colors=Object.fromEntries(Object.entries(themeTokens).map(([key,token])=>
  [key,style.getPropertyValue(token).trim()]).filter(([,color])=>color.startsWith('#')));
 monaco.editor.defineTheme(name,{base:light?'vs':'vs-dark',inherit:true,rules:[],colors});
 return name;
}
function editorFontSize(){
 const style=getComputedStyle(document.documentElement);
 return pixelFontSize(parseFloat(style.getPropertyValue('--editor-font-size'))||18,10);
}
function CodeEditor({value,onChange,language='python',theme,height='100%',readOnly=false,syncValue=true,onLineSelection}:{value:string;onChange:(v:string)=>void;language?:string;theme?:string;height?:string;readOnly?:boolean;syncValue?:boolean;onLineSelection?:(range:{firstLine:number;lastLine:number}|null)=>void}){
 const host=useRef<HTMLDivElement>(null),editor=useRef<monaco.editor.IStandaloneCodeEditor|null>(null),changed=useRef(onChange);changed.current=onChange;
 const lineSelection=useRef(onLineSelection);lineSelection.current=onLineSelection;
 const themeRef=useRef(theme);themeRef.current=theme;
 useEffect(()=>{
  if(!host.current)return;
  const instance=monaco.editor.create(host.current,{value,language,theme:editorTheme(themeRef.current),fontSize:editorFontSize(),fontFamily:'Cascadia Code, Consolas, monospace',minimap:{enabled:false},padding:{top:16},scrollBeyondLastLine:false,automaticLayout:true,tabSize:language==='yaml'?2:4,readOnly});editor.current=instance;
  const history={past:[] as string[],future:[] as string[],last:instance.getValue(),applying:false};
  const subscription=instance.onDidChangeModelContent(()=>{
   const next=instance.getValue();
   if(!syncValue&&instance.getModel()?.getLanguageId()==='yaml'&&!history.applying&&next!==history.last){
    history.past.push(history.last);if(history.past.length>32)history.past.shift();history.future=[];
   }
   history.last=next;changed.current(next);
  });
  const element=host.current;
  const draftUndo=(event:KeyboardEvent)=>{
   const key=event.key.toLowerCase();
   if(syncValue||instance.getModel()?.getLanguageId()!=='yaml'||instance.getOption(monaco.editor.EditorOption.readOnly)||!(event.ctrlKey||event.metaKey)||event.altKey||!['z','y'].includes(key))return;
   const redo=key==='y'||event.shiftKey,from=redo?history.future:history.past,to=redo?history.past:history.future;
   const next=from.pop();if(next===undefined)return;
   event.preventDefault();event.stopPropagation();to.push(history.last);
   history.applying=true;
   try{const selection=instance.getSelection();instance.setValue(next);if(selection)instance.setSelection(selection);}finally{history.applying=false;}
  };
  element.addEventListener('keydown',draftUndo,true);
  const selection=instance.onDidChangeCursorSelection(({selection})=>{
   const firstLine=selection.startLineNumber;
   const lastLine=Math.max(firstLine,selection.endLineNumber-(selection.endColumn===1?1:0));
   lineSelection.current?.(selection.isEmpty()?null:{firstLine,lastLine});
  });
  const appearance=()=>{instance.updateOptions({fontSize:editorFontSize()});monaco.editor.setTheme(editorTheme(themeRef.current));};
  window.addEventListener('studio:appearance',appearance);
  return()=>{window.removeEventListener('studio:appearance',appearance);subscription.dispose();selection.dispose();const model=instance.getModel();element.removeEventListener('keydown',draftUndo,true);instance.dispose();model?.dispose();editor.current=null;};
 },[]);
 useEffect(()=>{if(syncValue&&editor.current&&editor.current.getValue()!==value)editor.current.setValue(value);},[value,syncValue]);
 useEffect(()=>{const model=editor.current?.getModel();if(model)monaco.editor.setModelLanguage(model,language);editor.current?.updateOptions({readOnly});},[language,readOnly]);
 useEffect(()=>{monaco.editor.setTheme(editorTheme(theme));},[theme]);
 return <div ref={host} style={{height,width:'100%',minHeight:0}}/>;
}
export default CodeEditor;
