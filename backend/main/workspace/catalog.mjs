import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {canonicalJsonMayNeedRedaction,sanitizeProtocolTranscript} from '../../../contracts/agent/transcript-sanitizer.mjs';
const transcriptKind=kind=>/^(?:(?:compatible|deepseek)(?:-native|-legacy|-dsh)?-history|compatible-codex-thread|api-dsh-history|kimi-history|thread|agent-thread|conversation-context-history)$/.test(kind);
// SQLite and JavaScript accept different JSON nesting depths. Index the normal
// case, then let the existing decoder recover or validate exceptional rows.
const ownerProvider="CASE WHEN json_valid(data) THEN json_extract(data,'$.provider') END";
const ownerThread="CASE WHEN json_valid(data) THEN json_extract(data,'$.threadId') END";
const replacementThread="CASE WHEN json_valid(data) THEN json_extract(data,'$.replacementThreadId') END";
const rowJsonType='CASE WHEN json_valid(data) THEN json_type(data) END';
const exceptionalOwner=`(${ownerProvider}) IS NULL AND (${ownerThread}) IS NULL AND (${rowJsonType}) IS NOT 'object'`;
const taskOwnerIndex=['agent-task','agent_task_owner'];
const textDuplicateIndex='agent_task_ambiguous_owner';
const binaryDuplicateIndex='agent_task_binary_ambiguous_owner';
const blobTaskRows="kind='agent-task' AND typeof(data)='blob'";
const noticeOwnerIndex=['agent-service-notification','agent_service_notification_owner'];
const attemptOwnerIndex=['managed-compute-submit-attempt','managed_compute_attempt_owner'];
const runOwnerIndex=['conversation-compute-run','conversation_compute_run_owner'];
const sessionWorkspaceOwnerIndex=['resource-workspace-session','resource_workspace_session_owner'];
const roadmapExecutionKind='roadmap-execution-index';
const taskIndexes={
 [roadmapExecutionKind]:'roadmap_execution_task',
 'tool-workflow-index':'tool_workflow_task',
 'tool-workflow-creation':'tool_workflow_creation_task',
};
// NULL keeps rows whose canonical owner cannot be selected without decoding.
const recordTask=`CASE WHEN typeof(data)='text' AND (${rowJsonType})='object' THEN
 CASE WHEN json_type(json_remove(data,'$.task_id'),'$.task_id') IS NULL THEN json_extract(data,'$.task_id') END END`;
const createOwnerIndex=(kind,index)=>`CREATE INDEX IF NOT EXISTS ${index} ON records(${ownerProvider},${ownerThread},id) WHERE kind='${kind}'`;
const selectOwnerRows=(kind,index,additionalRows='')=>`SELECT id,data FROM records WHERE kind='${kind}' AND (${ownerProvider})=? AND (${ownerThread})=?
        UNION ALL SELECT id,data FROM records INDEXED BY ${index}
        WHERE kind='${kind}' AND ${exceptionalOwner}
        ${additionalRows}
        ORDER BY id`;
function ensureOptionalIndex(db,sql){
 try{
  db.exec(sql);
  return true;
 }catch(error){
  // A second process can have the only writable transaction during upgrade.
  // Continue to read the original records if the optional index cannot be made.
  if([5,6,8,13].includes(error.errcode&255))return false;
  throw error;
 }
}
function taskQueries(db){
 const queries={unorderedScanDirection:'PRAGMA reverse_unordered_selects'};
 for(const [kind,index] of Object.entries(taskIndexes)){
  const scope=`kind='${kind}'`;
  if(!ensureOptionalIndex(db,`CREATE INDEX IF NOT EXISTS ${index} ON records(${recordTask},id) WHERE ${scope}`))continue;
  const rows=`SELECT id,data FROM records INDEXED BY ${index} WHERE ${scope} AND (${recordTask})`;
  queries['task:'+kind]=`${rows}=? UNION ALL ${rows} IS NULL ORDER BY id`;
 }
 return queries;
}
function duplicateOwnerRows(db,scope,textIndex,binaryIndex,columns){
 // Reuse completed indexes on older catalogs. The binary intermediate avoids
 // serializing the whole task back to JSON text while building a fresh index.
 const existing=db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?");
 const binary=!existing.get(textIndex)&&
  !!db.prepare("SELECT 1 FROM pragma_function_list WHERE name='jsonb_remove'").get();
 const index=binary?binaryIndex:textIndex;
 const remove=binary?'jsonb_remove':'json_remove';
 // SQLite reads the first duplicate key, while JSON.parse retains the last.
 const predicate=`${scope} AND (CASE WHEN json_valid(data) THEN
  json_type(${remove}(data,'$.provider'),'$.provider') IS NOT NULL OR
  json_type(${remove}(data,'$.threadId'),'$.threadId') IS NOT NULL ELSE 0 END)`;
 if(!existing.get(index)&&!ensureOptionalIndex(db,`CREATE INDEX IF NOT EXISTS ${index} ON records(${columns}) WHERE ${predicate}`))return null;
 return `FROM records INDEXED BY ${index} WHERE ${predicate}`;
}
function conversationOwnerQueries(db){
 const definitions=[['serviceNotificationsForConversation',noticeOwnerIndex],
  ['computeAttemptsForConversation',attemptOwnerIndex],['computeRunsForConversation',runOwnerIndex],
  ['sessionWorkspacesForConversation',sessionWorkspaceOwnerIndex]];
 const scope=`kind IN (${definitions.map(([, [kind]])=>`'${kind}'`).join(',')})`;
 const duplicates=duplicateOwnerRows(db,scope,'conversation_ambiguous_owner','conversation_binary_ambiguous_owner','kind,id');
 const queries={};
 const retired="kind='retired-conversation-context'";
 if(ensureOptionalIndex(db,`CREATE INDEX IF NOT EXISTS retired_conversation_replacement ON records(${ownerProvider},${replacementThread}) WHERE ${retired}`)){
  queries.retiredContextsForReplacement=`SELECT id,data FROM records WHERE ${retired} AND (${ownerProvider})=? AND (${replacementThread})=?`;
 }
 if(!duplicates)return queries;
 for(const [name,[kind,index]] of definitions){
  if(ensureOptionalIndex(db,createOwnerIndex(kind,index))){
   queries[name]=selectOwnerRows(kind,index,`UNION ALL SELECT id,data ${duplicates}
    AND kind='${kind}' AND NOT ((${ownerProvider}) IS ? AND (${ownerThread}) IS ?)`);
  }
 }
 return queries;
}
function transcriptRecord(kind,value,knownClean=false){
 if(!transcriptKind(kind))return value;
 const {id,threadId,thread_id,provider,...content}=value;
 const body=knownClean?content:sanitizeProtocolTranscript(content,[],{kind});
 return {...body,...id!==undefined?{id}:{},...threadId!==undefined?{threadId}:{},...thread_id!==undefined?{thread_id}:{},...provider!==undefined?{provider}:{}};
}
function transcriptEdges(record){
 if(!Array.isArray(record.turns)||typeof record.toJSON==='function'||typeof record.turns.toJSON==='function')return null;
 const fields=Object.entries(record),index=fields.findIndex(([key])=>key==='turns');
 const members=entries=>JSON.stringify(Object.fromEntries(entries)).slice(1,-1);
 const first=members(fields.slice(0,index)),last=members(fields.slice(index+1));
 return {opening:'{'+(first?first+',':'')+'"turns":[',closing:']'+(last?','+last:'')+'}'};
}
function transcriptCheckpoint(kind,id,record,size,revision){
 const edges=transcriptEdges(record);
 if(!edges)return null;
 const offset=Buffer.byteLength(edges.opening),length=record.turns.length;
 const tailBytes=length?Buffer.byteLength(JSON.stringify(record.turns.at(-1))??'null'):0;
 return {kind,id,revision,offset,historyBytes:size-offset-Buffer.byteLength(edges.closing),tailBytes,size,length};
}
const recordObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function boundedJsonDepth(value,depth=0){
 if(value===null||typeof value!=='object')return true;
 return depth<128&&Object.values(value).every(child=>boundedJsonDepth(child,depth+1));
}
function ordinaryDshRecord(value,id){
 return value?.harness==='dsh'&&value.schemaVersion===1&&value.id===id&&Array.isArray(value.turns)&&
   !['nativeTurns','legacyTurns','thread','turn','data','method'].some(key=>Object.hasOwn(value,key))&&
   value.turns.every(turn=>recordObject(turn)&&(turn.items===undefined||Array.isArray(turn.items)&&turn.items.every(recordObject)))&&boundedJsonDepth(value);
}
export class Catalog {
  #utf8;
  constructor(root) {
    fs.mkdirSync(root, { recursive: true });
    this.db = new DatabaseSync(path.join(root, 'catalog.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))');
    this.#utf8=this.db.prepare('PRAGMA encoding').get().encoding==='UTF-8';
    this.db.exec('CREATE TABLE IF NOT EXISTS record_recovery(kind TEXT,id TEXT,data TEXT,error TEXT,detected_at INTEGER,PRIMARY KEY(kind,id,data))');
    const taskIndex=ensureOptionalIndex(this.db,createOwnerIndex(...taskOwnerIndex));
    const ambiguousTaskRows=taskIndex&&duplicateOwnerRows(this.db,"kind='agent-task'",textDuplicateIndex,binaryDuplicateIndex,'id');
    // JSON1 also accepts some BLOBs that JavaScript cannot decode as records.
    const blobTaskIndex=ensureOptionalIndex(this.db,`CREATE INDEX IF NOT EXISTS agent_task_blob_recovery ON records(id) WHERE ${blobTaskRows}`);
    const blobTasks=`FROM records INDEXED BY agent_task_blob_recovery WHERE ${blobTaskRows}`;
    // Reuse bytecode for the fixed query set; values remain bound on every call.
    this.statements = Object.fromEntries(Object.entries({
      get:'SELECT data FROM records WHERE kind=? AND id=?',
      put:'INSERT OR REPLACE INTO records VALUES(?,?,?)',
      transcriptBytes:'SELECT length(CAST(data AS BLOB)) AS size FROM records WHERE kind=? AND id=?',
      putDshTurn:`UPDATE records SET data=CAST(? || substr(CAST(data AS BLOB),?,?) || ? AS TEXT)
        WHERE kind=? AND id=? AND length(CAST(data AS BLOB))=?`,
      remove:'DELETE FROM records WHERE kind=? AND id=?',
      keys:'SELECT id FROM records WHERE kind=?',
      list:'SELECT id,data FROM records WHERE kind=?',
      ...ambiguousTaskRows&&blobTaskIndex?{
        tasksForConversation:selectOwnerRows(...taskOwnerIndex,`UNION ALL SELECT id,data ${ambiguousTaskRows}
          AND NOT ((${ownerProvider}) IS ? AND (${ownerThread}) IS ?)
          UNION SELECT id,data ${blobTasks}`),
        taskConversationOwners:`SELECT DISTINCT (${ownerProvider}) AS provider,(${ownerThread}) AS threadId
        FROM records INDEXED BY agent_task_owner WHERE kind='agent-task' AND (${ownerThread}) IS NOT NULL AND (${ownerThread})!=''
        UNION ALL SELECT NULL,NULL WHERE EXISTS (
          SELECT 1 FROM records INDEXED BY agent_task_owner WHERE kind='agent-task' AND ${exceptionalOwner})
        OR EXISTS (SELECT 1 ${ambiguousTaskRows}) OR EXISTS (SELECT 1 ${blobTasks})`,
      }:{},
      ...conversationOwnerQueries(this.db),
      ...this.#utf8?taskQueries(this.db):{},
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
  readDshTranscript(kind,id,secrets){
    const revision=this.#utf8?this.readRevision():null;
    const row=this.statements.get.get(kind,id);
    if(!row)return {value:null,checkpoint:null};
    const {data}=row;
    if(revision!=null&&!canonicalJsonMayNeedRedaction(data,secrets)){
      try{
        const value=JSON.parse(data);
        if(ordinaryDshRecord(value,id)&&
          JSON.stringify(transcriptRecord(kind,value,true))===data&&this.readRevision()===revision){
          return {value,checkpoint:transcriptCheckpoint(kind,id,value,Buffer.byteLength(data),revision)};
        }
      }catch{ /* The ordinary decoder still owns damage reporting and recovery. */ }
    }
    return {value:this.decode(kind,id,data),checkpoint:null};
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
    if(!this.#utf8||this.db.isTransaction!==false){this.put(kind,id,data);return null;}
    return this.transaction(()=>{
      const clean=this.put(kind,id,data);
      const {size}=this.statements.transcriptBytes.get(kind,id);
      return transcriptCheckpoint(kind,id,clean,size,this.#storageRevision());
    });
  }
  putDshTurn(kind,id,projected,previous,append){
    if(!this.#utf8||previous.kind!==kind||previous.id!==id)return null;
    const clean=transcriptRecord(kind,projected),edges=transcriptEdges(clean);
    if(!edges)return null;
    const turn=JSON.stringify(clean.turns[0])??'null';
    const separator=append&&previous.length?',':'';
    // The offsets came from our own canonical UTF-8 write. Keep the committed
    // prefix verbatim, including the comma before a turn that is replaced.
    const retained=previous.historyBytes-(append?0:previous.tailBytes);
    if(retained<0)return null;
    const offset=Buffer.byteLength(edges.opening),tailBytes=Buffer.byteLength(turn);
    const historyBytes=retained+separator.length+tailBytes,size=offset+historyBytes+Buffer.byteLength(edges.closing);
    return this.transaction(()=>{
      if(this.#storageRevision()!==previous.revision)return null;
      const {changes}=this.statements.putDshTurn.run(edges.opening,previous.offset+1,retained,separator+turn+edges.closing,kind,id,previous.size);
      return changes===1?{kind,id,revision:this.#storageRevision(),offset,historyBytes,tailBytes,size,length:previous.length+Number(append)}:null;
    });
  }
  remove(kind,id){this.statements.remove.run(kind,id);}
  keys(kind){return this.statements.keys.all(kind).map(row=>row.id);}
  transaction(work){this.db.exec('BEGIN IMMEDIATE');try{const value=work();this.db.exec('COMMIT');return value;}catch(error){this.db.exec('ROLLBACK');throw error;}}
  list(kind) {
    return this.#decodeList(kind,this.statements.list.all(kind));
  }
  encodedTaskList(sourceId) {
    const kind='agent-task';
    // Keep each validated JSON value intact for the renderer and send the saved ID separately.
    return this.#decodeList(kind,this.statements.list.all(kind),(task,row)=>[row.id,row.data,sourceId(task)]);
  }
  tasksForConversation(provider,threadId) {
    const rows=this.#taskRowsForConversation(provider,threadId);
    return rows&&this.#decodeList('agent-task',rows);
  }
  roadmapExecutionsForTask(taskId) {
    return this.recordsForTask(roadmapExecutionKind,taskId);
  }
  recordsForTask(kind,taskId) {
    const statement=this.statements['task:'+kind];
    // The fallback preserves JS equality for old non-round-trippable TEXT.
    if(!statement||typeof taskId!=='string'||!taskId.isWellFormed()||/[\u0000\ufffd]/.test(taskId)||
       this.statements.unorderedScanDirection.get().reverse_unordered_selects)return undefined;
    return this.#decodeList(kind,statement.all(taskId)).filter(row=>row.task_id===taskId);
  }
  taskKeysForConversation(provider,threadId) {
    const rows=this.#taskRowsForConversation(provider,threadId)??this.statements.list.all('agent-task');
    // A payload ID may disagree with the stored key. Delete only rows owned by this conversation.
    return this.#decodeList('agent-task',rows,(task,row)=>task.provider===provider&&task.threadId===threadId?row.id:null)
      .filter(key=>key!==null);
  }
  #taskRowsForConversation(provider,threadId) {
    // SQLite and JavaScript can compare different bytes for an old TEXT row
    // containing malformed UTF-8, which Node represents as U+FFFD on read.
    if(!provider.isWellFormed()||!threadId.isWellFormed()||threadId.includes('\ufffd'))return undefined;
    return this.statements.tasksForConversation?.all(provider,threadId,provider,threadId);
  }
  taskOwnersCovered(hasOwner) {
    // JSON containers become text in SQLite, and lone UTF-16 surrogates
    // become replacement characters at the JavaScript boundary.
    const plainText=value=>typeof value==='string'&&!value.includes('\ufffd')&&!value.startsWith('{')&&!value.startsWith('[');
    return this.statements.taskConversationOwners?.all().every(({provider,threadId})=>
      plainText(provider)&&plainText(threadId)&&hasOwner(provider,threadId));
  }
  serviceNotificationsForConversation(provider,threadId) {
    return this.#listByOwner('serviceNotificationsForConversation',noticeOwnerIndex[0],provider,threadId);
  }
  computeAttemptsForConversation(provider,threadId) {
    return this.#listByOwner('computeAttemptsForConversation',attemptOwnerIndex[0],provider,threadId);
  }
  retiredContextsForReplacement(provider,threadId) {
    const rows=this.statements.retiredContextsForReplacement?.all(provider,threadId);
    return rows&&this.#decodeList('retired-conversation-context',rows).filter(row=>row.provider===provider&&row.replacementThreadId===threadId);
  }
  computeRunsForConversation(provider,threadId) {
    return this.#listByOwner('computeRunsForConversation',runOwnerIndex[0],provider,threadId);
  }
  sessionWorkspacesForConversation(provider,threadId) {
    return this.#listByOwner('sessionWorkspacesForConversation',sessionWorkspaceOwnerIndex[0],provider,threadId);
  }
  #listByOwner(statement,kind,provider,threadId) {
    // JS preserves code units that SQLite cannot round-trip as JSON text.
    if(typeof provider!=='string'||typeof threadId!=='string'||!provider.isWellFormed()||!threadId.isWellFormed()||
       provider.includes('\ufffd')||threadId.includes('\ufffd'))return undefined;
    const rows=this.statements[statement]?.all(provider,threadId,provider,threadId);
    return rows&&this.#decodeList(kind,rows).filter(row=>row.provider===provider&&row.threadId===threadId);
  }
  #decodeList(kind,rows,project=value=>value) {
    const values=[];
    for(const row of rows){
      try{const value=this.decode(kind,row.id,row.data);if(!value||typeof value!=='object'||Array.isArray(value)){this.statements.preserve.run(kind,row.id,row.data,'Expected an object list record',Date.now());continue;}values.push(project({id:row.id,...value},row));}catch(error){if(error.code!=='catalog_record_corrupt')throw error;}
    }
    return values;
  }
  recovery(){return this.statements.recovery.all();}
}
