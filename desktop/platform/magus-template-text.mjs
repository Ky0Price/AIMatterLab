import fs from 'node:fs/promises';
import path from 'node:path';
import {isMagusTemplateName,isMagusTemplateText,magusTemplateTextLimit} from '../../contracts/tools/magus-template-text.mjs';

export async function readMagusTemplateFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||!isMagusTemplateName(path.basename(file)))throw Error('Choose a supported MAGUS text template');
 const resolved=await fs.realpath(file);
 if(!isMagusTemplateName(path.basename(resolved))||!(await fs.stat(resolved)).isFile())throw Error('Choose a regular MAGUS text template');
 const fd=await fs.open(resolved,'r');
 try{
  const before=await fd.stat();
  if(!before.isFile()||before.size>magusTemplateTextLimit)throw Error('Choose a text template up to 256 KiB');
  const buffer=Buffer.alloc(magusTemplateTextLimit+1);let count=0;
  while(count<buffer.length){const {bytesRead}=await fd.read(buffer,count,buffer.length-count,count);if(!bytesRead)break;count+=bytesRead;}
  const after=await fd.stat();
  if(count!==before.size||before.mtimeMs!==after.mtimeMs||after.size!==count)throw Error('Template changed while being read');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,count));
  if(!isMagusTemplateText(text))throw Error('Choose a UTF-8 text template');
  return {text};
 }finally{await fd.close();}
}
