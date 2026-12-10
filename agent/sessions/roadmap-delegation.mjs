import {workspaceContextHeader} from '../../contracts/agent/user-message.mjs';

// Sender-validated desktop IPC only. The isolated preload strips source fields
// unless it witnessed that exact ordinary Send. This is provenance, not intent.
export function desktopComposerRpc(value,dispatch,ordinary=dispatch){
 const composerSend=captureComposerRoadmapSend(value);
 const {source:_source,...rpc}=value;
 return composerSend?dispatch(rpc,{composerSend}):ordinary(rpc);
}

export function captureComposerRoadmapSend(value){
 const input=value?.params?.input;
 if(!Array.isArray(input)||!input.length||input.length>3||input.slice(1).some(row=>row?.type!=='text'&&row?.type!=='skill'))return null;
 const additionalText=input.slice(1).filter(item=>item?.type==='text');
 if(additionalText.length>1||additionalText.some(item=>typeof item.text!=='string'||!item.text.startsWith(workspaceContextHeader+'\n')))return null;
 if(value?.method!=='turn/start'||value.source?.kind!=='composer-send'||Object.keys(value.source).length!==1||
    value.params?.reviewMode!==false||typeof value.params.threadId!=='string'||!value.params.threadId||value.params.threadId.length>200||
    typeof value.params.studioTurnRequestId!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(value.params.studioTurnRequestId))return null;
 const text=input[0]?.type==='text'?input[0].text:null;
 if(typeof text!=='string'||!text.trim()||text.length>100000)return null;
 return Object.freeze({request:text,requestId:value.params.studioTurnRequestId});
}
