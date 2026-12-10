import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import {useState} from 'react';
import {t} from '../../ui/i18n';
import type {MagusSeedUse} from '../../../contracts/dto/runs';

type Format='traj'|'xdatcar';
const path=(n:number,f:Format)=>f==='traj'?`Seeds/seeds_${n}.traj`:`Seeds/POSCARS_${n}`;
export function seedPorts(names:string[]):Record<string,{filename:string}>{
 const out:Record<string,{filename:string}>={};
 for(const filename of names){const m=/^Seeds\/(?:seeds_([1-9][0-9]?|100)\.traj|POSCARS_([1-9][0-9]?|100))$/.exec(filename);if(m)out[`seed-${m[1]?'traj':'xdatcar'}-${m[1]||m[2]}`]={filename};}return out;
}
export function seedNamesFromPorts(keys:string[]){return keys.flatMap(k=>{const m=/^seed-(traj|xdatcar)-([1-9][0-9]?|100)$/.exec(k);return m?[path(Number(m[2]),m[1] as Format)]:[];});}
export function SeedEditor({names,change,manifest=false}:{names:string[];change:(s:string[])=>void;manifest?:boolean}){
 const [n,setN]=useState('1'),[f,setF]=useState<Format>('traj');const generation=Number(n),name=path(generation,f);
 return <Disclosure summary={<> {magusText('copy.94bdaf2ac0ad')}</>}><p>{magusText('copy.c4b6f1d7da61')}</p>
 {manifest?<small>{magusText('copy.c0c9485d9ea6')} <code>Seeds/POSCARS_1</code> · <code>Seeds/seeds_2.traj</code></small>:<><label>{magusText('copy.aac92990991a')}<input type="number" min={1} max={100} step={1} value={n} onChange={e=>setN(e.target.value)}/></label><label>{magusText('copy.84f8c0673248')}<select value={f} onChange={e=>setF(e.target.value as Format)}><option value="traj">ASE trajectory</option><option value="xdatcar">VASP XDATCAR</option></select></label><button type="button" disabled={!Number.isInteger(generation)||generation<1||generation>100||names.includes(name)} onClick={()=>change([...names,name])}>{magusText('copy.b8fa0b7c3b27')}</button>
 {names.map(k=><p key={k}><code>{k}</code> <button type="button" onClick={()=>change(names.filter(x=>x!==k))}>{magusText('copy.6135d4159e89')}</button></p>)}</>}
 </Disclosure>;
}
export function SeedResults({rows,check}:{rows:MagusSeedUse[];check?:boolean}){
 if(!rows.length)return null;
 return <section><h5>{magusText('copy.05e058574974')}</h5><small>check_seed: {String(check??false)}</small><table><thead><tr>{[magusText('copy.0eda571dff15'),magusText('editor.fileSection'),magusText('copy.5a006cdde19a'),magusText('copy.9fff24f6ab0d'),magusText('copy.e1b59bec7710'),magusText('copy.23f5f9523c53')].map(k=><th key={k}>{t(k)}</th>)}</tr></thead><tbody>{rows.map(s=><tr key={s.file}><td>{s.generation}</td><td><code>{s.file}</code></td><td>{s.frames}</td><td>{s.loaded}</td><td>{s.before_relax}</td><td>{s.after_filter}</td></tr>)}</tbody></table></section>;
}
