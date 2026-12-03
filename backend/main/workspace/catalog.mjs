import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {sanitizeProtocolTranscript} from '../../../contracts/agent/transcript-sanitizer.mjs';
const transcriptKind=kind=>/^(?:(?:compatible|deepseek)(?:-native|-legacy|-dsh)?-history|compatible-codex-thread|api-dsh-history|kimi-history|thread|agent-thread|conversation-context-history)$/.test(kind);
// SQLite and JavaScript accept different JSON nesting depths. Index the normal
// case, then let the existing decoder recover or validate exceptional rows.
const ownerProvider="CASE WHEN json_valid(data) THEN json_extract(data,'$.provider') END";
const ownerThread="CASE WHEN json_valid(data) THEN json_extract(data,'$.threadId') END";
const rowJsonType='CASE WHEN json_valid(data) THEN json_type(data) END';
const taskOwnerIndex=['agent-task','agent_task_owner'];
const noticeOwnerIndex=['agent-service-notification','agent_service_notification_owner'];
const attemptOwnerIndex=['managed-compute-submit-attempt','managed_compute_attempt_owner'];
const runOwnerIndex=['conversation-compute-run','conversation_compute_run_owner'];
const createOwnerIndex=(kind,index)=>`CREATE INDEX IF NOT EXISTS ${index} ON records(${ownerProvider},${ownerThread},id) WHERE kind='${kind}'`;
const selectOwnerRows=(kind,index)=>`SELECT id,data FROM records WHERE kind='${kind}' AND (${ownerProvider})=? AND (${ownerThread})=?
        UNION ALL SELECT id,data FROM records INDEXED BY ${index}
        WHERE kind='${kind}' AND (${ownerProvider}) IS NULL AND (${ownerThread}) IS NULL AND (${rowJsonType}) IS NOT 'object'
        ORDER BY id`;
function ensureOptionalOwnerIndex(db,definition){
 try{
  db.exec(createOwnerIndex(...definition));
  return true;
 }catch(error){
  // A second process can have the only writable transaction during upgrade.
  // Continue to read the original records if the optional index cannot be made.
  if([5,6,8,13].includes(error.errcode&255))return false;
  throw error;
 }
}
function transcriptRecord(kind,value){
 if(!transcriptKind(kind))return value;
 const {id,threadId,thread_id,provider,...content}=value;
 return {...sanitizeProtocolTranscript(content,[],{kind}),...id!==undefined?{id}:{},...threadId!==undefined?{threadId}:{},...thread_id!==undefined?{thread_id}:{},...provider!==undefined?{provider}:{}};
}
export class Catalog {
  constructor(root) {
    fs.mkdirSync(root, { recursive: true });
    this.db = new DatabaseSync(path.join(root, 'catalog.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))');
    this.db.exec('CREATE TABLE IF NOT EXISTS record_recovery(kind TEXT,id TEXT,data TEXT,error TEXT,detected_at INTEGER,PRIMARY KEY(kind,id,data))');
    this.db.exec(createOwnerIndex(...taskOwnerIndex));
    const optionalOwnerQueries=[['serviceNotificationsForConversation',noticeOwnerIndex],
      ['computeAttemptsForConversation',attemptOwnerIndex],['computeRunsForConversation',runOwnerIndex]];
    const indexedOwnerQueries=Object.fromEntries(optionalOwnerQueries.filter(([,definition])=>ensureOptionalOwnerIndex(this.db,definition))
      .map(([statement,definition])=>[statement,selectOwnerRows(...definition)]));
    // Reuse bytecode for the fixed query set; values remain bound on every call.
    this.statements = Object.fromEntries(Object.entries({
      get:'SELECT data FROM records WHERE kind=? AND id=?',
      put:'INSERT OR REPLACE INTO records VALUES(?,?,?)',
      putDshTurn:`UPDATE records SET data=json_set(json(?),'$.turns',json_extract(json_set(data,?,json(?)),'$.turns'))
        WHERE kind=? AND id=? AND json_valid(data) AND json_type(data,'$.turns')='array'
          AND json_array_length(data,'$.turns')=? AND json_valid(?)`,
      remove:'DELETE FROM records WHERE kind=? AND id=?',
      keys:'SELECT id FROM records WHERE kind=?',
      list:'SELECT id,data FROM records WHERE kind=?',
      tasksForConversation:selectOwnerRows(...taskOwnerIndex),
      ...indexedOwnerQueries,
      preserve:'INSERT OR IGNORE INTO record_recovery VALUES(?,?,?,?,?)',
      recovery:'SELECT kind,id,error,detected_at FROM record_recovery ORDER BY detected_at',
      localChanges:'SELECT total_changes() AS count',
      externalVersion:'PRAGMA data_version',
      historyMetadata:`SELECT
        json_extract(data,'$.id') AS threadId,
        json_extract(data,'$.provider') AS provider,
        json_extract(data,'$.harness') AS harness,
        json_extract(data,'$.schemaVersion') AS schemaVersion,
        json_array_length(data,'$.turns') AS length
        FROM records WHERE kind=? AND id=? AND json_valid(data) AND json_type(data,'$.turns')='array'`,
      historyAnchor:`SELECT key AS ordinal FROM records,json_each(records.data,'$.turns') AS turn
        WHERE records.kind=? AND records.id=? AND turn.type='object' AND json_extract(turn.value,'$.id')=?
        LIMIT 2`,
      historyPage:`SELECT key AS ordinal,turn.value AS value FROM records,json_each(records.data,'$.turns') AS turn
        WHERE records.kind=? AND records.id=? AND turn.type='object' AND key>=? AND key<?
        ORDER BY key`,
    }).map(([name,sql])=>[name,this.db.prepare(sql)]));
  }
  decode(kind,id,data) {
    try {
      const value=JSON.parse(data);
      if(!transcriptKind(kind))return value;
      if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Expected a transcript object record');
      const clean=transcriptRecord(kind,value);
      if(JSON.stringify(clean)!==data)this.put(kind,id,clean);
      return clean;
    } catch(error) {
      this.statements.preserve.run(kind,id,data,String(error.message).slice(0,300),Date.now());
      throw Object.assign(Error('Stored '+kind+' record is damaged; original preserved for recovery'),{code:'catalog_record_corrupt',cause:error});
    }
  }
  get(kind, id) {
    const row = this.statements.get.get(kind,id);
    return row ? this.decode(kind,id,row.data) : null;
  }
  readRevision() {
    // A transaction can see provisional changes which disappear after rollback.
    if(this.db.isTransaction!==false)return null;
    return this.#storageRevision();
  }
  #storageRevision() {
    return `${this.statements.localChanges.get().count}:${this.statements.externalVersion.get().data_version}`;
  }
  /** Wrap old blob storage with a small JS projection for the latest/older display page. */
  historyPage(kind,id,before,limit){
    const metadata=this.statements.historyMetadata.get(kind,id);
    if(!metadata)return null;
    const anchor=before?this.statements.historyAnchor.all(kind,id,before):[];
    if(before&&anchor.length!==1)return null;
    const end=before?anchor[0].ordinal:metadata.length,start=Math.max(0,end-limit);
    const rows=this.statements.historyPage.all(kind,id,start,end),turns=rows.map(row=>JSON.parse(row.value));
    if(rows.length!==end-start||turns.some(turn=>typeof turn?.id!=='string'||!turn.id)||new Set(turns.map(turn=>turn.id)).size!==turns.length)return null;
    return {metadata,turns,hasEarlier:start>0,sourceCharacters:rows.reduce((total,row)=>total+row.value.length,0)};
  }
  put(kind,id,data) {
    const clean=transcriptRecord(kind,data);
    this.statements.put.run(kind,id,JSON.stringify(clean));
    return clean;
  }
  putDshTranscript(kind,id,data){
    if(this.db.isTransaction!==false){this.put(kind,id,data);return null;}
    return this.transaction(()=>{
      this.put(kind,id,data);
      return this.#storageRevision();
    });
  }
  putDshTurn(kind,id,projected,previousLength,append,revision){
    const clean=transcriptRecord(kind,projected), [turn]=clean.turns;
    const receipt=JSON.stringify(clean);
    clean.turns=[];
    return this.transaction(()=>{
      if(this.#storageRevision()!==revision)return null;
      const {changes}=this.statements.putDshTurn.run(JSON.stringify(clean),append?'$.turns[#]':'$.turns[#-1]',JSON.stringify(turn),
        kind,id,previousLength,receipt);
      return changes===1?this.#storageRevision():null;
    });
  }
  remove(kind,id){this.statements.remove.run(kind,id);}
  keys(kind){return this.statements.keys.all(kind).map(row=>row.id);}
  transaction(work){this.db.exec('BEGIN IMMEDIATE');try{const value=work();this.db.exec('COMMIT');return value;}catch(error){this.db.exec('ROLLBACK');throw error;}}
  list(kind) {
    return this.#decodeList(kind,this.statements.list.all(kind));
  }
  tasksForConversation(provider,threadId) {
    return this.#decodeList('agent-task',this.statements.tasksForConversation.all(provider,threadId));
  }
  serviceNotificationsForConversation(provider,threadId) {
    return this.#listByOwner('serviceNotificationsForConversation',noticeOwnerIndex[0],provider,threadId);
  }
  computeAttemptsForConversation(provider,threadId) {
    return this.#listByOwner('computeAttemptsForConversation',attemptOwnerIndex[0],provider,threadId);
  }
  computeRunsForConversation(provider,threadId) {
    return this.#listByOwner('computeRunsForConversation',runOwnerIndex[0],provider,threadId);
  }
  #listByOwner(statement,kind,provider,threadId) {
    // JS preserves code units that SQLite cannot round-trip as JSON text.
    if(typeof provider!=='string'||typeof threadId!=='string'||!provider.isWellFormed()||!threadId.isWellFormed())return undefined;
    const rows=this.statements[statement]?.all(provider,threadId);
    return rows&&this.#decodeList(kind,rows);
  }
  #decodeList(kind,rows) {
    const values=[];
    for(const row of rows){
      try{const value=this.decode(kind,row.id,row.data);if(!value||typeof value!=='object'||Array.isArray(value)){this.statements.preserve.run(kind,row.id,row.data,'Expected an object list record',Date.now());continue;}values.push({id:row.id,...value});}catch(error){if(error.code!=='catalog_record_corrupt')throw error;}
    }
    return values;
  }
  recovery(){return this.statements.recovery.all();}
}
