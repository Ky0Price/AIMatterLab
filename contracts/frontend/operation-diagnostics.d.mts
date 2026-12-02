type TransitionSelector = {from: string; kind: string; button: string; to: string};

export function formatOperationReference(version: string, operationId: string): string;
export function parseOperationReference(value: unknown): {operationId: string; version?: string} | undefined;
export function operationTransitionKey(selector: TransitionSelector): string;
export function operationBindings(registry: Record<string, TransitionSelector | TransitionSelector[]>): [string, TransitionSelector[]][];
