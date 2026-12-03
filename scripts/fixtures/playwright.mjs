import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function bundledPlaywright(useOverride = true) {
 const module = (useOverride && process.env.STUDIO_PLAYWRIGHT_MODULE)
  || path.resolve(path.dirname(process.execPath), '../node_modules/playwright/index.mjs');
 return import(pathToFileURL(module).href);
}

export async function loadPlaywright({useOverride = true, explainMissing = false} = {}) {
 try {
  return await import('playwright');
 } catch (cause) {
  return bundledPlaywright(useOverride).catch(error => {
   if (!explainMissing) throw error;
   throw Error('Playwright is required for renderer checks. Set STUDIO_PLAYWRIGHT_MODULE to its index.mjs path.', {cause});
  });
 }
}
