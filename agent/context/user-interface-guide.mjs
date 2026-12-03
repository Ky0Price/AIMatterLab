import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {formatOperationReference, parseOperationReference} from '../../contracts/frontend/operation-diagnostics.mjs';
import {frontendFsmCatalog} from '../../contracts/frontend/custom-fsm-catalog.mjs';

const canvas = 'developer/frontend-state-machine.html';
const guideFile = new URL('./user-interface-guide.json', import.meta.url);
const maxQuery = 512;
const maxReference = 240;
const maxResults = 6;
const maxResultBytes = 12 * 1024;

export const userInterfaceGuideDefinition = {
 name: 'lookup_user_interface_guide',
 description: 'Look up AIMatterLab controls, navigation, conditions, outcomes and UI error references in the bundled offline guide. Use a short Chinese or English query or a copied operation_id. Explain the actual labels and pick the matching entry using the user’s starting screen or symptom. version_status="different" describes only the current release. no_match means this bundle has no evidence for the lookup. Use actual observations to diagnose the cause of an error or report live screen, resource, authorization or job state.',
 annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false},
 inputSchema: {
  type: 'object',
  properties: {
   query: {type: 'string', minLength: 1, maxLength: maxQuery, description: 'Use the starting screen and the intended action or symptom in Chinese or English.'},
   operation_id: {type: 'string', minLength: 1, maxLength: maxReference, description: 'Bare operation ID or copied versioned diagnostic. Query can refine its matching conditions.'},
   limit: {type: 'integer', minimum: 1, description: 'Defaults to 3. Values above 6 are capped at 6.'},
  },
  anyOf: [{required: ['query']}, {required: ['operation_id']}],
  additionalProperties: false,
 },
};

const segmenter = new Intl.Segmenter(['zh-CN', 'en'], {granularity: 'word'});
const stopWords = new Set((
 'a an and are at button can could did do does for from how i if in is it me my of on or please the this to was what when where why will with would you your ' +
 'aimatterlab app click clicking working get page screen interface ui error reference ' +
 '我 我的 请 问 一下 怎么 怎样 如何 为什么 请问 哪里 哪儿 可以 能 不能 有 什么 这个 现在 这里 上面 按钮 界面 页面 之后 以后 一直 是否 功能 出现 发生'
).split(' '));

function normalized(value) {
 return value.normalize('NFKC').toLowerCase()
  .replace(/(\p{Script=Han})([a-z0-9])/gu, '$1 $2')
  .replace(/([a-z0-9])(\p{Script=Han})/gu, '$1 $2')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function searchText(values) {
 const phrases = [...new Set(values.filter(value => typeof value === 'string' && value.trim()).map(normalized))].filter(Boolean);
 const words = new Set();
 const pairs = new Set();
 for (const phrase of phrases) {
  for (const {segment, isWordLike} of segmenter.segment(phrase)) {
   if (isWordLike && segment.length > 1 && !stopWords.has(segment)) words.add(segment);
  }
  for (const han of phrase.match(/\p{Script=Han}+/gu) || []) {
   const characters = [...han];
   for (let i = 1; i < characters.length; i++) {
    const pair = characters[i - 1] + characters[i];
    if (!stopWords.has(pair)) pairs.add(pair);
   }
  }
 }
 return {phrases, words, pairs};
}

function matchedWords(query, field) {
 let words = 0;
 let pairs = 0;
 for (const word of query.words) if (field.words.has(word)) words++;
 for (const pair of query.pairs) if (field.pairs.has(pair)) pairs++;
 return words * 4 + Math.min(pairs, 8);
}

function phrasePosition(sentence, text) {
 return /\p{Script=Han}/u.test(text) ? sentence.indexOf(text) : ` ${sentence} `.indexOf(` ${text} `);
}

function phraseScore(query, field) {
 const [phrase] = query.phrases;
 if (!phrase || !(query.words.size || query.pairs.size)) return 0;
 if (field.phrases.includes(phrase)) return 40;
 let score = 0;
 for (const text of field.phrases) {
  if (!stopWords.has(text) && text.length > 1 && phrasePosition(phrase, text) >= 0) score = Math.max(score, 9 + Math.min(text.length, 18));
 }
 return score;
}

function namedOriginScore(query, field) {
 const [phrase = ''] = query.phrases;
 let score = 0;
 for (const name of field.phrases) {
  if (name.length < 2 || stopWords.has(name)) continue;
  const position = phrasePosition(phrase, name);
  if (position < 0) continue;
  const prefix = phrase.slice(0, position).trim();
  // A leading page name or a location phrase is stronger than an incidental
  // mention. For example, "connect compute resources" names an action.
  if ((!prefix && phrase.length > name.length) || /(?:[从在]|(?:^| )(?:from|on|in|at)(?: the)?)$/u.test(prefix)) {
   score = Math.max(score, 9 + Math.min(name.length, 18));
  }
 }
 return score;
}

function makeIndex(data, bytes) {
 if (data.schemaVersion !== 1 || !data.appVersion || !data.revision || !Array.isArray(data.states) || !data.states.length) {
  throw Error('Unexpected frontend guide manifest');
 }
 const states = data.states.map(state => ({
  state,
  primary: searchText([state.id, state.label, state.labelEn, ...state.keywords]),
  context: searchText([state.group, ...state.actions.flatMap(action => [action.label, action.labelEn])]),
  details: searchText([state.visibility, state.availableActions,
   ...state.variants.flatMap(variant => [variant.label, variant.visibility, variant.availableActions])]),
  variants: new Map(state.variants.map(variant => [variant.id, variant])),
  outgoing: [],
 }));
 const byState = new Map(states.map(entry => [entry.state.id, entry]));
 const entries = [];
 const operations = new Map();
 for (const entry of states) {
  entries.push(entry);
  for (const action of entry.state.actions) {
   const targetEntry = byState.get(action.to);
   if (!targetEntry) throw Error('Frontend guide target is missing');
   const cases = action.cases.map(value => ({value, search: searchText([value.when, value.outcome])}));
   const item = {
    state: entry.state, action, target: targetEntry.state, cases,
    primary: searchText([action.id, action.operationId, action.label, action.labelEn, ...action.keywords]),
    origin: entry.primary, destination: targetEntry.primary,
    details: searchText(action.cases.flatMap(value => [value.when, value.outcome])),
   };
   entries.push(item);
   entry.outgoing.push(item);
   if (action.operationId) {
    if (!operations.has(action.operationId)) operations.set(action.operationId, []);
    operations.get(action.operationId).push(item);
   }
  }
 }
 return {
  entries, operations, states: byState,
  frontendRevision:typeof data.frontendRevision==='string'&&/^ui-[a-f0-9]{12,64}$/.test(data.frontendRevision)?data.frontendRevision:data.revision,
  source: {kind: 'bundled_frontend_state_machine', app_version: data.appVersion, revision: data.revision,
   index_sha256: createHash('sha256').update(bytes).digest('hex'), canvas},
 };
}

let bundledIndex;
function loadIndex() {
 if (bundledIndex) return bundledIndex;
 const bytes = readFileSync(guideFile);
 bundledIndex = makeIndex(JSON.parse(bytes.toString('utf8')), bytes);
 return bundledIndex;
}

export function bundledFrontendFsm() {
 const {states,frontendRevision:revision}=loadIndex();
 return {revision,catalog:frontendFsmCatalog(states)};
}

function findReference(text, operations) {
 const exact = parseOperationReference(text);
 if (exact) return exact;
 let bare;
 for (const token of text.match(/[A-Za-z0-9][A-Za-z0-9.@+-]*/g) || []) {
  const reference = parseOperationReference(token.replace(/\.+$/, ''));
  if (reference?.version) return reference;
  if (!bare && operations.has(reference?.operationId)) bare = reference;
 }
 return bare;
}

function rank(entry, query) {
 const primary = phraseScore(query, entry.primary) + 3 * matchedWords(query, entry.primary);
 const details = 0.4 * matchedWords(query, entry.details);
 if (!entry.action) return primary + details + 0.4 * matchedWords(query, entry.context);
 // A named starting page selects the appropriate route for a matching action.
 // Destination mentions can help find the route, but weigh less than its origin.
 const namedOrigin = primary > 4 ? 2 * namedOriginScore(query, entry.origin) : 0;
 return primary + details + namedOrigin + 0.8 * matchedWords(query, entry.origin)
  + 0.35 * matchedWords(query, entry.destination);
}

function snippet(value, limit = 300) {
 if (!value) return '';
 return value.length > limit ? value.slice(0, limit - 1) + '…' : value;
}

function formatMatch(entry, index, query) {
 const {state, action, target} = entry;
 const position = {id: state.id, group: state.group, label: state.label, canvas_anchor: state.canvasAnchor,
  ...(state.labelEn ? {label_en: state.labelEn} : {}),
  visibility: snippet(state.visibility), available_actions: snippet(state.availableActions)};
 if (!action) {
  const variants = state.variants.map((variant, order) => ({variant, order,
   score: matchedWords(query, searchText([variant.label, variant.visibility, variant.availableActions]))}))
   .sort((a, b) => b.score - a.score || a.order - b.order);
  return {state: {...position, variants_total: variants.length, variants: variants.slice(0, 3).map(({variant}) => ({
   id: variant.id, label: variant.label, visibility: snippet(variant.visibility), available_actions: snippet(variant.availableActions),
  }))}};
 }
 const cases = entry.cases.map(({value, search}, order) => ({value, order, score: matchedWords(query, search)}))
  .sort((a, b) => b.score - a.score || a.order - b.order);
 const variant = (stateId, id) => ({id, label: index.states.get(stateId).variants.get(id)?.label ?? id});
 return {state: position, action: {
  id: action.id, label: action.label, kind: action.kind, canvas_anchor: action.canvasAnchor,
  ...(action.labelEn ? {label_en: action.labelEn} : {}),
  to_state: {id: target.id, label: target.label, canvas_anchor: target.canvasAnchor,
   ...(target.labelEn ? {label_en: target.labelEn} : {})},
  ...(action.operationId ? {operation_id: action.operationId, operation_reference: formatOperationReference(index.source.app_version, action.operationId)} : {}),
  cases_total: cases.length,
  cases: cases.slice(0, 4).map(({value}) => ({id: value.id,
   from_variant: variant(state.id, value.fromVariant), to_variant: variant(target.id, value.toVariant),
   when: snippet(value.when), outcome: snippet(value.outcome, 460),
  })),
 }};
}

function validateArguments(args) {
 if (!args || typeof args !== 'object' || Array.isArray(args) ||
  Object.keys(args).some(key => !['query', 'operation_id', 'limit'].includes(key))) throw Error('Invalid frontend guide arguments');
 const {query, operation_id, limit = 3} = args;
 if (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > maxQuery)) throw Error('Invalid frontend guide query');
 const requestedReference = typeof operation_id === 'string' && operation_id.length <= maxReference ? parseOperationReference(operation_id) : undefined;
 if (operation_id !== undefined && !requestedReference) {
  throw Error('Invalid frontend guide operation_id');
 }
 if (query === undefined && !requestedReference) throw Error('A frontend guide query or operation_id is required');
 if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid frontend guide result limit');
 return {text: query ?? '', requestedReference, limit: Math.min(limit, maxResults)};
}

export function lookupUserInterfaceGuide(args) {
 const {text, requestedReference, limit} = validateArguments(args);
 let index;
 try { index = loadIndex(); }
 catch { return {status: 'blocked', reason: 'bundled_ui_guide_unavailable', results: []}; }
 const directState = requestedReference ? undefined : index.states.get(text.trim());
 const reference = requestedReference ?? (directState ? undefined : findReference(text, index.operations));
 const {source} = index;
 const query = searchText([text]);
 const candidates = directState ? [directState, ...directState.outgoing] : reference ? index.operations.get(reference.operationId) || [] : index.entries;
 const matches = candidates.map((entry, order) => ({entry, order, score: rank(entry, query)}))
  .filter(match => directState || reference || match.score > 0)
  .sort((a, b) => b.score - a.score || a.order - b.order);
 const results = [];
 const receipt = {
  status: matches.length ? 'passed' : 'no_match',
  source: {...source},
  ...(reference ? {lookup: {operation_id: reference.operationId,
   ...(reference.version ? {requested_version: reference.version,
    version_status: reference.version === source.app_version ? 'current' : 'different'} : {}),
  }} : {}),
  match_count: matches.length,
  results,
 };
 for (const {entry} of matches.slice(0, limit)) {
  results.push(formatMatch(entry, index, query));
  // MCP embeds the JSON text in another JSON result, which escapes quotes and backslashes.
  if (Buffer.byteLength(JSON.stringify(JSON.stringify(receipt))) > maxResultBytes - 128) {
   results.pop();
   break;
  }
 }
 return {...receipt, truncated: results.length < matches.length ||
  results.some(row => row.action ? row.action.cases.length < row.action.cases_total : row.state.variants.length < row.state.variants_total)};
}
