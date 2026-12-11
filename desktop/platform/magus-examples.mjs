import fs from 'node:fs/promises';
import path from 'node:path';
import catalog from '../../contracts/tools/magus-examples.json' with {type:'json'};

const yamlLimit=256*1024;
export function exampleSource({id,file}) {
 const row=catalog.examples.find(example=>example.id===id);
 if(!row||!['input.yaml',...row.variants?.map(variant=>variant.file)??[]].includes(file))throw Error('Choose an example YAML from the catalog');
 return {id:row.id,file};
}

export async function resolveExamplesDirectory(directory){
 if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('Select a local MAGUS checkout or examples folder');
 const base=await fs.realpath(directory);
 for(const candidate of [path.join(base,'examples'),base]){
  try{
   const target=await fs.realpath(candidate);
   if(target!==candidate||!(await fs.stat(target)).isDirectory())continue;
   if((await fs.stat(path.join(target,'01--1-B12','input.yaml'))).isFile())return target;
  }catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
 }
 throw Error('This folder does not contain the MAGUS examples (01--1-B12/input.yaml)');
}

export async function readMagusExample(directory,request){
 const {id,file}=exampleSource(request);
 const base=await resolveExamplesDirectory(directory);
 const entry=path.join(base,id,file);
 const source=await fs.realpath(entry).catch(error=>{if(error.code==='ENOENT')throw Error(`The selected MAGUS checkout does not contain ${id}/${file}`);throw error;});
 if(source!==entry||!(await fs.stat(source)).isFile())throw Error('Choose a regular example YAML inside the selected MAGUS examples folder');
 const fd=await fs.open(source,'r');
 try{
  const stat=await fd.stat();if(!stat.isFile()||stat.size>yamlLimit)throw Error('Example YAML exceeds 256 KiB or is not a file');
  const buffer=Buffer.alloc(yamlLimit+1),{bytesRead}=await fd.read(buffer,0,buffer.length,0);
  if(bytesRead>yamlLimit)throw Error('Example YAML exceeds 256 KiB');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,bytesRead));
  if(!text.trim()||text.includes('\0'))throw Error('The example is not nonempty UTF-8 YAML');
  return {text};
 }finally{await fd.close();}
}
