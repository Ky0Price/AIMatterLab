import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

const enabled = process.env.STUDIO_FSM_CAPTURE === '1';
const pending = new WeakMap();
const nativeCapture = new WeakMap();
const folder = path.resolve(process.env.STUDIO_FRONTEND_OUTPUT || 'validation/local/frontend-regression', 'captures');

async function photograph(page,usePageScreenshot=false) {
  const privateFields=page.locator('input[type=password]:visible');
  const registered=nativeCapture.get(page);
  const native=registered&&(!usePageScreenshot||registered.conditionFrames)&&registered.photograph;
  const bytes=native && !await privateFields.count() ? await native() :
    await page.screenshot({type:'jpeg',quality:73, animations:'disabled',mask:[privateFields]});
  const image = createHash('sha256').update(bytes).digest('hex') + '.jpg';
  await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,image),bytes);
  return image;
}

// Some hidden desktop fixture windows require Electron's stayAwake capture.
export function registerNativeCapture(page, photographWindow, {conditionFrames=false}={}) {
  if(enabled)nativeCapture.set(page,{photograph:photographWindow,conditionFrames});
}

function record(page,entry) {
  if (!pending.has(page)) pending.set(page,[]);
  pending.get(page).push(entry);
}

export async function captureState(page,variant,description='') {
  if (enabled) record(page,{variant,description,image:await photograph(page)});
}

export async function captureTransition(page,{from,to,button,action,description='',when,conditionId}) {
  if (!enabled) return action();
  const before = await photograph(page,Boolean(conditionId));
  const result = await action();
  record(page,{from,to,button,description,when,conditionId,before,after:await photograph(page,Boolean(conditionId))});
  return result;
}

// Publish only after the scenario's assertions and renderer isolation checks pass.
export async function finishCaptures(page,scenario,mode) {
  const entries = pending.get(page);
  if (!entries?.length) return;
  const filename = createHash('sha256').update(scenario).digest('hex') + '.json';
  await writeFile(path.join(folder,filename),JSON.stringify({scenario,mode,recordedAt:new Date().toISOString(),entries},null,2));
  pending.delete(page);
}
