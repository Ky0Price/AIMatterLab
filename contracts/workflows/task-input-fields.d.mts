import type {TaskField} from './task-fields.mjs';

type InputStep = {fields?: TaskField[]};
type Parameters = Record<string, unknown>;

export function workflowInputRoles(steps: InputStep[], parameters: Parameters):
  Map<string, {key: string; value: string}[]>;

export function workflowReferenceKeys(steps: InputStep[] | undefined, engine: unknown): Set<string>;

export function workflowInputPathKey<T>(path: T): T extends string ? string : T;

export function uniqueWorkflowInputPaths<T>(files: T[]): T[];

export function executionWorkflowParameters(
  steps: InputStep[] | undefined, engine: string, parameters: Parameters,
): Parameters;

export function bindWorkflowInputFields(
  steps: InputStep[], parameters: Parameters,
  options?: {previous?: Parameters; changes?: Parameters; manifestAuthoritative?: boolean},
): Parameters;
