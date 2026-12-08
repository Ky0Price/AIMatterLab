import {createContext,useContext} from 'react';
import type {UiDiagnostic} from './ui-diagnostics.mjs';
export type GlobalDiagnosticRepair=(record:UiDiagnostic,surface?:string)=>void;
export const DiagnosticRepairContext=createContext<GlobalDiagnosticRepair|null>(null);
export function useDiagnosticRepair(){return useContext(DiagnosticRepairContext);}
