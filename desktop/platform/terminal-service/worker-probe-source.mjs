import {existsSync,readFileSync} from 'node:fs';

// The standalone Windows broker is shipped beside app.asar.unpacked. Electron
// main can also import the same probe from inside the application archive.
export function workerProbeSourceFile(relative,base=import.meta.url){
 const roots=['../app.asar.unpacked/worker/','../../../backend/worker/','../../../worker/'];
 for(const root of roots){
  const file=new URL(root+relative,base);
  if(existsSync(file))return file;
 }
 throw Error('Packaged worker probe module unavailable: '+relative);
}

export function readWorkerProbeSource(relative){
 return readFileSync(workerProbeSourceFile(relative),'utf8');
}
