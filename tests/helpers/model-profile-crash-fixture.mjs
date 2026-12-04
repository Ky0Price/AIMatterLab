import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {CredentialVault} from '../../desktop/platform/credential-vault.mjs';
import {ModelProfileStore} from '../../agent/providers/model-profile-store.mjs';

// Exercise the actual file replacement with a deterministic test encryption adapter.
const encryption={
 isEncryptionAvailable:()=>true,
 encryptString:value=>Buffer.from(value).map(byte=>byte^0x7f),
 decryptString:value=>value.map(byte=>byte^0x7f).toString(),
};
export function modelProfileFixture(root){
 const catalog=new Catalog(root),vault=new CredentialVault(path.join(root,'credentials'),encryption);
 return {catalog,vault,store:new ModelProfileStore({catalog,vault})};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [root,input]=process.argv.slice(2),{cut,request,provider}=JSON.parse(input);
 const {catalog,vault,store}=modelProfileFixture(root);
 if(cut==='after-vault'){
  const put=vault.put.bind(vault);
  vault.put=(id,entry)=>{put(id,entry);if(id==='model-provider-'+request.profile.id)process.exit(73);};
 }else if(cut==='after-commit'){
  const transaction=catalog.transaction.bind(catalog);
  catalog.transaction=work=>{
   const result=transaction(work);
   if(result?.id===request.profile.id)process.exit(73);
   return result;
  };
 }else{
  const put=catalog.put.bind(catalog);
  const profileId=request?.profile.id||'legacy-'+provider;
  catalog.put=(kind,id,value)=>{
   if(cut==='before-profile'&&kind==='model-provider'&&id===profileId)process.exit(73);
   const result=put(kind,id,value);
   if(kind==='model-provider'&&id===profileId)process.exit(73);
   return result;
  };
 }
 if(request)store.save(request);
 else store.list(provider);
 process.exit(cut==='after-commit'?73:74);
}
