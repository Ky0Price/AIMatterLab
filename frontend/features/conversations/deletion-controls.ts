/** Keep native button semantics without re-rendering every conversation during a deletion. */
export function createConversationDeletionControls(){
 const buttons=new Set<HTMLButtonElement>();
 let pending=false;
 return {
  get pending(){return pending;},
  register(button:HTMLButtonElement|null){
   if(!button)return;
   buttons.add(button);
   if(button.disabled!==pending)button.disabled=pending;
   return()=>{buttons.delete(button);};
  },
  setPending(next:boolean){
   if(pending===next)return;
   pending=next;
   for(const button of buttons)button.disabled=next;
  },
 };
}

export type ConversationDeletionControls=ReturnType<typeof createConversationDeletionControls>;
