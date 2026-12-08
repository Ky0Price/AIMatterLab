import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {verifyProgramIntegrity,writeProgramIntegrity} from '../../desktop/platform/release-integrity.mjs';
import {appIntegrityPath,appPathKind} from '../../desktop/platform/app-payload.mjs';

test('signed program inventory rejects missing, changed and extra program files and supports a layered update',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimatterlab-program-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const signer=bytes=>sign('sha256',bytes,privateKey).toString('base64');
 const files=['AIMatterLab.exe','resources/app.asar','resources/terminal-service/broker.mjs','locales/en-US.pak'];
 const write=(name,contents)=>{
  fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
  fs.writeFileSync(path.join(root,name),contents);
 };
 const verify=version=>verifyProgramIntegrity(root,version,{publicKey});
 for(const name of files)write(name,name);
 await writeProgramIntegrity(root,'1.2.3',files,signer,'same-runtime');
 write('.config/settings.json','user data');
 write('sources/tool/source.py','user source');
 await verify('1.2.3');
 await assert.rejects(verify('1.2.4'),/Invalid release manifest/);
 for(const name of files){
  write(name,'changed');
  await assert.rejects(verify('1.2.3'),/Release file differs/);
  write(name,name);
 }
 write('resources/terminal-service/added.mjs','extra');
 await assert.rejects(verify('1.2.3'),/Release file differs/);
 fs.unlinkSync(path.join(root,'resources/terminal-service/added.mjs'));
 fs.unlinkSync(path.join(root,'resources/terminal-service/broker.mjs'));
 await assert.rejects(verify('1.2.3'),/Missing release file/);
 write('resources/terminal-service/broker.mjs','new version');
 const staticPath=path.join(root,'resources/runtime-integrity.json');
 const previousRuntime=fs.readFileSync(staticPath);
 await writeProgramIntegrity(root,'1.2.4',files,signer,'same-runtime');
 assert.equal(appPathKind(appIntegrityPath),'file');
 assert.deepEqual(fs.readFileSync(staticPath),previousRuntime);
 await verify('1.2.4');
 const modified=JSON.parse(fs.readFileSync(path.join(root,appIntegrityPath),'utf8'));
 modified.payload+=' ';
 write(appIntegrityPath,JSON.stringify(modified));
 await assert.rejects(verify('1.2.4'),/Invalid release manifest/);
});
