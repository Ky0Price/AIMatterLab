import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export async function downloadClusterFile({relative,expected_sha256},read,choose,check){
 const first=await read(0);
 if(typeof first.base64!=='string'||!first.sha256)throw Error('Select a regular file in an authorized read root');
 if(expected_sha256!==undefined&&expected_sha256!==first.sha256)throw Error('远程文件已变化，请重新预览后下载');
 const response=await choose(path.basename(relative));
 if(response.canceled)return null;
 check();
 const file=response.filePath,temp=file+'.partial-'+randomUUID(),hash=createHash('sha256');
 let fd=null,created=false,current=first,offset=0;
 try{
  fd=fs.openSync(temp,'wx',0o600);created=true;
  for(let pages=0;;pages++){
   if(pages>16384)throw Error('Remote file exceeds the bounded download window');
   const data=Buffer.from(current.base64,'base64');
   if(!Number.isSafeInteger(first.size)||first.size<0||current.size!==first.size||
     current.offset!==offset+data.length||current.offset>first.size||!data.length&&offset<first.size)throw Error('Remote file changed');
   fs.writeFileSync(fd,data);hash.update(data);offset=current.offset;
   if(offset===first.size)break;
   current=await read(offset);check();
  }
  if(hash.digest('hex')!==first.sha256)throw Error('Remote file hash mismatch');
  fs.closeSync(fd);fd=null;
  check();fs.renameSync(temp,file);created=false;
 }finally{
  if(fd!==null)fs.closeSync(fd);
  if(created)fs.rmSync(temp,{force:true});
 }
 return {path:file,bytes:offset,sha256:first.sha256};
}
