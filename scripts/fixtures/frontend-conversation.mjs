// Install an ordinary selected conversation before mounting the isolated App.
export async function selectFixtureConversation(page,projectId=null){
 await page.evaluate(projectId=>{
  const original=window.studio.invoke;
  const chat={id:'codex:manual-check',provider:'codex',threadId:'manual-check',name:'Manual check',taskId:null,projectId};
  localStorage.setItem('studio.conversation',chat.id);
  window.__test.conversation=chat;
  window.studio.invoke=async(method,data)=>{
   if(method==='conversation.list')return [chat];
   if(method==='conversation.select'&&!data.new)return chat;
   if(method==='agent.rpc'&&['thread/read','thread/resume'].includes(data.method))return {thread:{id:chat.threadId,turns:[]}};
   if(method==='conversation.workspace.ensure'){
    if(data.conversationId!==chat.id)throw Error('Unexpected workspace owner');
    window.__test.calls.push({method,data});
    return {conversationId:chat.id,project:{...window.__test.project,authoring_only:true}};
   }
   return original(method,data);
  };
 },projectId);
}
