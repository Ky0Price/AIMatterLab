import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const brandIconDirectory='branding';
export const sourceBrandIcon='docs/design/brand/horizon-am/AIMatterLab-dark.ico';
const iconName=/^AIMatterLab-[0-9a-f]{16}\.ico$/;

export function brandIconFilename(bytes){
 return 'AIMatterLab-'+createHash('sha256').update(bytes).digest('hex').slice(0,16)+'.ico';
}

export function windowsBrandIconPath(root,resources){
 if(!resources)return path.join(root,sourceBrandIcon);
 const directory=path.join(resources,brandIconDirectory);
 try{
  const icons=fs.readdirSync(directory,{withFileTypes:true}).filter(entry=>entry.isFile()&&iconName.test(entry.name));
  return icons.length===1?path.join(directory,icons[0].name):null;
 }catch(error){
  if(error.code==='ENOENT')return null;
  throw error;
 }
}
