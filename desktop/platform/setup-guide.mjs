import {randomUUID} from 'node:crypto';

const pages = new Set(['welcome', 'agent', 'compute', 'ready', 'complete']);
const uiPreferences = [
  'theme','language','fontFamily','fontSize','minimumFontSize','chatFontSize','editorFontSize','terminalFontSize',
  'agentLayout','overviewAgentLayout','resourceBadgeMotion',
];

function resetUiPreferences(previous, defaults) {
  const next = {...previous};
  for (const key of uiPreferences) {
    if (Object.hasOwn(defaults, key)) next[key] = defaults[key];
    else delete next[key];
  }
  return next;
}

export function createSetupGuide({catalog, existingProfile, directory, directoryKind, openDirectory}) {
  const read = () => catalog.get('setup-guide', 'desktop');
  const write = (page, preferenceResetId) => catalog.put('setup-guide', 'desktop', {
    version: 1, page, ...(preferenceResetId ? {preferenceResetId} : {}),
  });
  catalog.transaction(()=>{if (!read()) write(existingProfile ? 'complete' : 'welcome');});

  return {
    info() {
      const {page,preferenceResetId} = read();
      return {page, directory, directoryKind, ...(preferenceResetId ? {preferenceResetId} : {})};
    },
    progress(request) {
      if (!request || Array.isArray(request) || Object.keys(request).length !== 1 || !pages.has(request.page)) throw Error('Invalid setup page');
      // Reopening the guide from Help is voluntary, including after the next restart.
      catalog.transaction(()=>{
        const current = read();
        if (current.page !== 'complete') write(request.page, current.preferenceResetId);
      });
      return this.info();
    },
    resetPreferences(request, current, defaults) {
      if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length) throw Error('Unexpected reset preferences argument');
      return catalog.transaction(()=>{
        // A fresh profile may only have a language stored. Preserve the other
        // persisted fields exactly, without saving runtime-only defaults.
        const saved = resetUiPreferences(catalog.get('settings','main'), defaults);
        catalog.put('settings','main',saved);
        write('welcome', randomUUID());
        return {settings:resetUiPreferences(current, defaults), setupGuide:this.info()};
      });
    },
    async open(request) {
      if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length) throw Error('Unexpected workspace location argument');
      const error = await openDirectory(directory);
      if (error) throw Error(error);
      return {opened: true};
    }
  };
}
