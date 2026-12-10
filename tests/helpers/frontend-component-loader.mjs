import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);

export const deferred = () => Promise.withResolvers();

export function fixtureStateHooks(hooks, takeSlot, notify, {notifyUnchanged = false} = {}) {
 function useState(initial) {
  const index = takeSlot();
  hooks[index] ??= {value: typeof initial === 'function' ? initial() : initial};
  return [hooks[index].value, next => {
   const value = typeof next === 'function' ? next(hooks[index].value) : next;
   if (notifyUnchanged || !Object.is(hooks[index].value, value)) {
    hooks[index].value = value;
    notify();
   }
  }];
 }
 function useRef(initial) {
  return hooks[takeSlot()] ??= {current: initial};
 }
 return {useState, useRef};
}

export function compileFixtureComponent(source, fileName) {
 return ts.transpileModule(source, {fileName, compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
 }}).outputText;
}

export function fixtureTreeNodes(node) {
 if (Array.isArray(node)) return node.flatMap(fixtureTreeNodes);
 return node && typeof node === 'object' ? [node, ...fixtureTreeNodes(node.props?.children)] : [];
}

export function fixtureTreeText(node) {
 if (Array.isArray(node)) return node.map(fixtureTreeText).join('');
 if (node == null || typeof node === 'boolean') return '';
 return typeof node === 'object' ? fixtureTreeText(node.props?.children) : String(node);
}

export function frontendComponentLoader(overrides = {}, localStorage) {
 const modules = new Map();
 function load(file) {
  const absolute = path.resolve(file);
  if (modules.has(absolute)) return modules.get(absolute).exports;
  const module = {exports: {}};
  modules.set(absolute, module);
  const resolve = name => {
   if (Object.hasOwn(overrides, name)) return overrides[name];
   if (name.endsWith('.css')) return {};
   if (!name.startsWith('.')) return require(name);
   const base = path.resolve(path.dirname(absolute), name);
   if (base.endsWith('.json') && fs.existsSync(base)) {
    return {default: JSON.parse(fs.readFileSync(base, 'utf8'))};
   }
   const resolved = [base, base + '.ts', base + '.tsx'].find(candidate => fs.existsSync(candidate));
   if (!resolved) throw Error('Unresolved frontend test import ' + name + ' in ' + absolute);
   return load(resolved);
  };
  const source = fs.readFileSync(absolute, 'utf8');
  const compiled = compileFixtureComponent(source, absolute);
  new Function('require', 'module', 'exports', 'localStorage', compiled)(resolve, module, module.exports, localStorage);
  return module.exports;
 }
 return load;
}

export function loadFrontendI18n(localStorage) {
 return frontendComponentLoader({}, localStorage)('frontend/ui/i18n.ts');
}

const operationDiagnosticsSource = fs.readFileSync(new URL('../../frontend/api/operation-diagnostics.ts',import.meta.url),'utf8');
const operationDiagnosticsCompiled = ts.transpileModule(operationDiagnosticsSource,{compilerOptions:{
 module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
}}).outputText;

export function loadOperationDiagnostics(invoke) {
 const module = {exports:{}};
 const resolve = name => name==='./studio' ? {invoke} : require(fileURLToPath(new URL(name,new URL('../../frontend/api/',import.meta.url))));
 new Function('require','module','exports','window',operationDiagnosticsCompiled)(resolve,module,module.exports,{studio:invoke?{}:undefined});
 return module.exports;
}

export function fixtureDisclosure({summary, summaryProps, forceOpen, children, ...props}) {
 return {type:'details',props:{...props,open:forceOpen||props.open,children:[{type:'summary',props:{...summaryProps,children:summary}},children]}};
}

export function fixtureNotice({severity, announce, ...props}) {
 const role=announce===false?undefined:severity==='error'?'alert':'status';
 return {type:'div',props:{role,severity,...props}};
}

export const fixtureStates = {EmptyState:'EmptyState', ErrorState:'ErrorState', LoadingState:'LoadingState'};

export function fixtureStateNode(type, props) {
 if (type === 'LoadingState') return props.busy === false ? null : {type:'span',props:{...props,children:props.label}};
 if (type === 'EmptyState' || type === 'ErrorState') {
  return {type:'div',props:{...props,children:[props.title,props.body,props.retained,props.action,props.details]}};
 }
 return {type,props};
}

// Hook harnesses exercise the feature's state and IPC through its host controls.
// Component tests cover the controls' DOM behavior independently.
export function fixtureControlModule(name) {
 if (/\/Button$/.test(name)) return {default: 'button', Button: 'button'};
 if (/\/Notice$/.test(name)) return {default: 'div'};
 if (/\/Disclosure$/.test(name)) return {default: 'details', Disclosure: 'details'};
 if (/\/ActionBar$/.test(name)) return {default: 'div', ActionBar: 'div'};
 if (/\/States$/.test(name)) return {EmptyState: 'div', LoadingState: 'span', ErrorState: 'div'};
 if (/\/StatusBadge$/.test(name)) {
  return {default: 'span', StatusBadge: 'span', statusLabel: status => status};
 }
}
