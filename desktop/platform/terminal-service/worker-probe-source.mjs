import {existsSync,readFileSync} from 'node:fs';

// The standalone Windows broker is shipped beside app.asar.unpacked. Electron
// main can also import the same probe from inside the application archive.
export function readWorkerProbeSource(relative){
 const roots=['../app.asar.unpacked/worker/','../../../backend/worker/','../../../worker/'];
 for(const root of roots){
  const file=new URL(root+relative,import.meta.url);
  if(existsSync(file))return readFileSync(file,'utf8');
 }
 throw Error('Packaged worker probe module unavailable: '+relative);
}
