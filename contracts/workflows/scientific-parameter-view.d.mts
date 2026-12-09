import type {TaskField, TaskFieldDisplay, TaskToolFunction} from './task-fields.mjs';

export interface ScientificAdapterContext {
  /** A separately registered tool function; never treated as a built-in by engine name alone. */
  toolFunction?: TaskToolFunction | null;
  /** Optional trusted resolver evidence that this exact immutable function uses the shipped adapter. Never fill from task hints. */
  verifiedAdapter?: {binding: TaskToolFunction; engine: string; sourceRevision: string};
  /** Omit for the built-in release adapter; an explicit unrecognized revision never borrows its grammar. */
  sourceRevision?: string;
  /** Exact registered NEP parser bytes, not a file presence or task hint. */
  nepDetailParser?: string;
}
export type ScientificSource = {
  kind: 'field' | 'native' | 'input' | 'component';
  key?: string;
  path?: string;
  name?: string;
  resourceId?: string;
  port?: string;
  /** 1-based line, with 1-based operands after the command (operand zero). */
  line?: number;
  operand?: number;
};
export type ScientificBinding =
  | {kind: 'field'; key: string; source: ScientificSource}
  | {kind: 'native'; source: ScientificSource; command: string; syntax: string; start: number; end: number; expected: string; lineStart: number; expectedLine: string; expectedText: string; affectedStages?: number[]; dialect?: 'gpumd'}
  | {kind: 'native-insert'; source: ScientificSource; command: string; syntax: 'number'; end: number; expectedLine: string; expectedText: string};
export interface ScientificRow {
  id: string;
  status: 'known' | 'unknown' | 'omitted' | 'configured' | 'not-configured' | 'not-applicable';
  value?: unknown;
  raw?: string;
  field?: TaskField;
  binding?: ScientificBinding;
  slots?: ScientificRow[];
  source?: ScientificSource;
  sources?: ScientificSource[];
  stage?: number;
  command?: string;
  role?: string;
  unit?: string;
  axis?: string;
  product?: string;
  condition?: string;
  mode?: string;
  appliesBias?: boolean;
  reason?: string;
  advanced?: boolean;
  priority?: number;
  display?: TaskFieldDisplay;
  displayOrigin?: 'provider' | 'task' | 'fallback';
}
export interface ScientificComponent {
  /** Actual enabled binding, not mere availability or a discovered filename. Native annotations refer to the original directive, not its projected stage copies. */
  enabled?: boolean;
  name?: string;
  command?: string;
  stage?: number;
  model?: string;
  config?: string;
  mode?: string;
  appliesBias?: boolean;
  source: ScientificSource;
}
export interface ScientificParameterOptions extends ScientificAdapterContext {
  engine?: string;
  /** Logical control name, or its exact path when path-shaped; not a basename hint for a different mount. */
  sourceName?: string;
  sourcePath?: string;
  sourceText?: string;
  /** True only for a verified complete read; omissions and native edits require it. */
  sourceComplete?: boolean;
  readOnly?: boolean;
  fields?: readonly TaskField[];
  parameters?: Record<string, unknown>;
  node?: {parameter_field?: string};
  /** Row or weight-slot ID -> real full field key in this invocation. Use `stage:row-id` to scope native stages explicitly. A GPUMD time-step mirror does not replace the file or authorize a one-sided edit. */
  fieldBindings?: Record<string, string>;
  /** Already-authorized, exact provider receipt for this immutable function. */
  provider?: {binding: TaskToolFunction; fields: readonly {key: string; display: TaskFieldDisplay}[]};
  /** Actual mounted/bound inputs. The name is the consumer's logical input name, not an arbitrary basename. */
  inputs?: readonly {name?: string; path?: string; role?: 'training' | 'monitoring' | 'evaluation'; source?: ScientificSource}[];
  components?: readonly ScientificComponent[];
  /** True only if the relevant static component declarations were checked in full; not evidence that GPUMD run.in was read. */
  componentsComplete?: boolean;
  /** Already-resolved PyDyn declarations with explicit units and a real line in the complete, same-source driver. No Python evaluation. */
  staticParameters?: readonly {id: string; stage?: number; source: ScientificSource; value: unknown; unit?: string}[];
}
export interface ScientificParameterView {
  supported: boolean;
  engine?: string;
  source?: ScientificSource;
  sourceRevision?: string;
  sourceRead?: boolean;
  sourceComplete?: boolean;
  sections: {id: string; rows: ScientificRow[]}[];
  details: {field: TaskField; display?: TaskFieldDisplay; source: ScientificSource; value: unknown}[];
  /** Original native directives without a primary row; not parsed for Python. */
  nativeDetails: {command: string; raw: string; source: ScientificSource}[];
  stages: {id: number; status: 'run' | 'pending'; source: ScientificSource}[];
}
export const nepDetailParser:string;
export function scientificFieldDisplay(engine: unknown, key: string, context?: ScientificAdapterContext): TaskFieldDisplay | undefined;
export function projectScientificParameters(options?: ScientificParameterOptions): ScientificParameterView;
/** Returns new source text or throws a scientific_edit_readonly/conflict/invalid_value error. Reproject before the next edit. */
export function applyScientificEdit(text: string, binding: ScientificBinding | undefined, value: unknown): string;
