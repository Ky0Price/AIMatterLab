// Renderer identities only. A tab never confers a resource or an ownership grant.
export const sharedTerminalKey=sessionId=>JSON.stringify(['shared',sessionId]);
export const managedTerminalKey=(connectionId,lane,sessionId)=>JSON.stringify(['managed',connectionId,lane,sessionId??null]);

export function orderTerminalKeys(current,keys){
 const present=new Set(keys);
 return [...new Set([...current.filter(key=>present.has(key)),...present])];
}

export function nextTerminalKey(keys,current){
 const index=keys.indexOf(current);
 return index<0?undefined:keys[index+1]??keys[index-1];
}

export const standaloneTerminal=session=>!!session?.sessionId&&!session.connectionId&&session.resource?.kind!=='ssh-connection'&&
 (session.kind==='local'||session.kind==='ssh');

export const hasAuthTerminal=connection=>connection.status==='authenticating'&&connection.authentication==='pending'||connection.retainedAuthOutput===true;

export function connectionHasTerminal(connection){
 return hasAuthTerminal(connection)||connection.status==='authenticated'&&connection.authentication==='verified'&&connection.capabilities.multiplex;
}

export function shellForConnection(shell,connection){
 const {connectionId,profileId,profileVersion}=connection,resource=shell.resource;
 return (shell.connectionId===connectionId||!shell.connectionId&&resource?.kind==='ssh-connection'&&resource.connectionId===connectionId)&&
  (!resource||resource.kind==='ssh-connection'&&resource.connectionId===connectionId&&
   (resource.profileId===undefined||resource.profileId===profileId)&&(resource.profileVersion===undefined||resource.profileVersion===profileVersion));
}

export const shellInScope=shell=>!shell.conversationTerminal||shell.currentConversation===true;
