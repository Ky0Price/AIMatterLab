import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {sanitizeProtocolTranscript} from '../../../contracts/agent/transcript-sanitizer.mjs';
const transcriptKind=kind=>/^(?:(?:compatible|deepseek)(?:-native|-legacy|-dsh)?-history|compatible-codex-thread|api-dsh-history|kimi-history|thread|agent-thread|conversation-context-history)$/.test(kind);
// SQLite and JavaScript accept different JSON nesting depths. Index the normal
// case, then let the existing decoder recover or validate exceptional rows.
const taskProvider="CASE WHEN json_valid(data) THEN json_extract(data,'$.provider') END";
const taskThread="CASE WHEN json_valid(data) THEN json_extract(data,'$.threadId') END";
const taskJsonType='CASE WHEN json_valid(data) THEN json_type(data) END';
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
    this.db.exec(`CREATE INDEX IF NOT EXISTS agent_task_owner ON records(${taskProvider},${taskThread},id) WHERE kind='agent-task'`);
    // Reuse bytecode for the fixed query set; values remain bound on every call.
    this.statements = Object.fromEntries(Object.entries({
      get:'SELECT data FROM records WHERE kind=? AND id=?',
      put:'INSERT OR REPLACE INTO records VALUES(?,?,?)',
      remove:'DELETE FROM records WHERE kind=? AND id=?',
      keys:'SELECT id FROM records WHERE kind=?',
      list:'SELECT id,data FROM records WHERE kind=?',
      tasksForConversation:`SELECT id,data FROM records WHERE kind='agent-task' AND (${taskProvider})=? AND (${taskThread})=?
        UNION ALL SELECT id,data FROM records INDEXED BY agent_task_owner
        WHERE kind='agent-task' AND (${taskProvider}) IS NULL AND (${taskThread}) IS NULL AND (${taskJsonType}) IS NOT 'object'
        ORDER BY id`,
      preserve:'INSERT OR IGNORE INTO record_recovery VALUES(?,?,?,?,?)',
      recovery:'SELECT kind,id,error,detected_at FROM record_recovery ORDER BY detected_at',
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
  /** Wrap old blob storage with a small JS projection for the latest/older display page. */
  historyPage(kind,id,before,limit){
    const metadata=this.statements.historyMetadata.get(kind,id);
    if(!metadata)return null;
    const anchor=before?this.statements.historyAnchor.all(kind,id,before):[];
    if(before&&anchor.length!==1)return null;
    const end=before?anchor[0].ordinal:metadata.length,start=Math.max(0,end-limit);
    const rows=this.statements.historyPage.all(kind,id,start,end),turns=rows.map(row=>JSON.parse(row.value));
    if(rows.length!==end-start||turns.some(turn=>typeof turn?.id!=='string'||!turn.id)||new Set(turns.map(turn=>turn.id)).size!==turns.length)return null;
    return {metadata,turns,hasEarlier:start>0};
  }
  put(kind,id,data) {
    const clean=transcriptRecord(kind,data);
    this.statements.put.run(kind,id,JSON.stringify(clean));
    return clean;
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
  #decodeList(kind,rows) {
    const values=[];
    for(const row of rows){
      try{const value=this.decode(kind,row.id,row.data);if(!value||typeof value!=='object'||Array.isArray(value)){this.statements.preserve.run(kind,row.id,row.data,'Expected an object list record',Date.now());continue;}values.push({id:row.id,...value});}catch(error){if(error.code!=='catalog_record_corrupt')throw error;}
    }
    return values;
  }
  recovery(){return this.statements.recovery.all();}
}
