import type {Settings} from './settings';

export type SetupPage = 'welcome' | 'agent' | 'compute' | 'ready';
export type SetupProgress = SetupPage | 'complete';

export interface SetupGuideInfo {
  page: SetupProgress;
  directory: string;
  directoryKind: 'workspace' | 'profile';
  preferenceResetId?: string;
}

export interface SetupProgressRequest { page: SetupProgress }

export interface ResetPreferencesResult {
  settings: Settings;
  setupGuide: SetupGuideInfo;
}
