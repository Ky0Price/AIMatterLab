import type {FrontendErrorRequest} from '../../contracts/dto/diagnostics';
import {formatOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import {version} from '../../package.json';
import type operationEdges from '../../contracts/frontend/operation-edges.json';
import {invoke} from './studio';

export type OperationId = keyof typeof operationEdges;

const references = new WeakMap<Error, string>();

export function operationErrorReference(error: unknown): string | undefined {
 return error instanceof Error ? references.get(error) : undefined;
}

// Bind failures at their owning operation, independently of other actions or polling.
export function markOperationError(edgeId: OperationId, error: unknown): Error {
 const original = error instanceof Error ? error : undefined;
 if(original && references.has(original))return original;
 const message = original?.message ?? String(error);
 const diagnostic = new Error(message,{cause:error});
 diagnostic.name = original?.name ?? 'Error';
 diagnostic.stack = original?.stack;
 references.set(diagnostic,formatOperationReference(version,edgeId));
 if(typeof window!=='undefined'&&window.studio){
  const request: FrontendErrorRequest = {edgeId,message:message.slice(0,16_384)};
  void invoke('diagnostics.frontendError',request).catch(()=>{});
 }
 return diagnostic;
}

export function operationErrorMessage(edgeId: OperationId, error: unknown, message?: string): string {
 const diagnostic = markOperationError(edgeId,error);
 return `${message ?? diagnostic.message} [${operationErrorReference(diagnostic)}]`;
}
