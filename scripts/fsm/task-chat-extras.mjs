import assert from 'node:assert/strict';
import {captureState,captureTransition} from './capture.mjs';
import {capturePendingCallback} from './pending-callback.mjs';

async function setupChatSelection(page){
    page.setDefaultTimeout(15000);
    await page.evaluate(()=>{
      const old=window.studio.invoke, f=window.__test, a={id:'codex:fresh-a',provider:'codex',threadId:'fresh-a',name:'Original synthetic chat',projectId:null,taskId:null},
       b={...a,id:'codex:fresh-b',threadId:'fresh-b',name:'Other synthetic chat'};
      f.phase='idle';f.request=null;
      window.studio.invoke=async(method,data)=>{
        if(method==='conversation.list')return [a,b];
        if(method==='conversation.select'){
         if(f.phase==='hold')return new Promise((resolve,reject)=>{
           const gate=f.fsmGate={method,data,settled:false};
           f.request={data,resolve(ok){gate.settled=true;if(ok)resolve(data.new?{fresh:true}:data.id===a.id?a:b);else reject(Error('Synthetic selection not acknowledged: '+(data.new?'new':data.id)));}};
         });
         return data.new?{fresh:true}:data.id===a.id?a:b;
        }
        if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:data.params.threadId,turns:[]}};
        if(method==='conversation.remember')return data.threadId===a.threadId?a:b;
        return old(method,data);
      };
      localStorage.setItem('studio.conversation',a.id);return window.renderTest('App');
    });
    const row=page.getByTestId('conversation-sidebar').getByRole('button',{name:'Original synthetic chat',exact:true});
    await row.waitFor();await page.locator('.conversation-item.selected-conversation').filter({hasText:'Original synthetic chat'}).waitFor();
    await page.evaluate(()=>{window.__test.phase='hold';});
}

export async function additionalChatCases({check}){
  await check('fsm-chat-queue-admission-steer-and-unconfirmed-read',async page=>{
    await page.evaluate(()=>{
      const f=window.__test,invoke=window.studio.invoke;
      const owner={provider:'codex',threadId:'fixture-thread'};
      let revision=0;const view=(items=[],pause=null)=>({...owner,revision:++revision,after:'fixture-turn',pause,items});
      f.awaiting={};f.eventsQueue=(items,pause)=>f.events.forEach(fn=>fn({provider:'codex',method:'studio/agentQueueChanged',params:view(items,pause)}));
      window.studio.invoke=async(name,data)=>{
        if(name==='agent.rpc'&&data.method==='turn/steer')return new Promise((resolve,reject)=>{f.awaiting.steer=()=>reject(Error('Synthetic steer result unavailable'));});
        if(name==='agent.queue') {
          if(data.action==='read')return {queue:view()};
          if(data.action==='enqueue')return new Promise(resolve=>{f.awaiting.enqueue=()=>resolve({queue:view([{...data.item,status:'queued',steerable:true}]),admitted:true});});
          if(data.action==='reconcile')return new Promise((resolve,reject)=>{f.awaiting.check=()=>reject(Error('Synthetic original receipt unavailable'));});
        }
        return invoke(name,data);
      };
      return window.renderTest('Agent',{width:620,planningMode:false,onPlanningModeChange(){},context:'{}',onError:e=>{throw e;}});
    });
    const edit=page.locator('.composer textarea'),queue=page.getByTestId('agent-queue'),steer=page.getByTestId('agent-steer');
    await page.getByTestId('agent-connect').click();await edit.fill('Original synthetic question');await edit.press('Enter');
    await queue.waitFor();await edit.fill('Keep this follow-up');
    const move=(from,to,button,action)=>captureTransition(page,{from,to,button,action});
    await move('chat.turn.running','chat.queue.steering','引导／回车备用键',async()=>{
      await steer.click();await steer.and(page.locator('[aria-busy=true]')).waitFor();
    });
    await move('chat.queue.steering','chat.queue.error','引导结果待核对',async()=>{
      await page.evaluate(()=>window.__test.awaiting.steer());
      await page.getByText(/^引导结果待核对，消息已保留。\s*\[[^\]\s]+@chat\.queue-steer-draft\]$/).waitFor();
    });
    assert.equal(await edit.inputValue(),'Keep this follow-up');
    await queue.click();await page.waitForFunction(()=>typeof window.__test.awaiting.enqueue==='function');
    assert(await queue.isDisabled());await captureState(page,'chat.queue.admitting','入队请求仍在途，草稿保留，排队按钮停用。');
    await move('chat.queue.admitting','chat.queue.waiting','入队承认',async()=>{
      await page.evaluate(()=>window.__test.awaiting.enqueue());await page.getByTestId('agent-queued-message').getByText('Keep this follow-up',{exact:true}).waitFor();
    });
    await page.evaluate(()=>window.__test.eventsQueue([{id:'delivery-id',status:'unconfirmed',text:'Original dispatch',steerable:false}],'unconfirmed'));
    const reconcile=page.getByTestId('agent-queued-reconcile');await reconcile.waitFor();
    await move('chat.queue.unconfirmed','chat.queue.checking','核对原回执',async()=>{
      await reconcile.click();await page.waitForFunction(()=>typeof window.__test.awaiting.check==='function');assert(await reconcile.isDisabled());
    });
    await move('chat.queue.checking','chat.queue.error','核对调用失败',async()=>{
      await page.evaluate(()=>window.__test.awaiting.check());
      await page.getByText(/^Synthetic original receipt unavailable\s*\[[^\]\s]+@chat\.queue-reconcile\]$/).waitFor();
    });
    assert.equal(await page.getByTestId('agent-queued-message').getAttribute('data-status'),'unconfirmed');
  });

  await check('fsm-chat-unbound-draft-missing-tool-and-attachment',async page=>{
    await page.evaluate(()=>{
      const f=window.__test,invoke=window.studio.invoke,owner={id:'codex:fixture-existing',provider:'codex',threadId:'fixture-existing',name:'Synthetic saved conversation',projectId:null,taskId:null};
      localStorage.setItem('studio.conversation',owner.id);
      localStorage.setItem('studio.composer.v1.'+JSON.stringify(['codex','thread',owner.threadId]),JSON.stringify({version:1,text:'Saved fixture draft'}));
      const props={width:620,planningMode:false,onPlanningModeChange(){},context:'{}',onError:e=>{throw e;}};
      window.studio.invoke=async(method,data)=>{
        if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:data.params.threadId,turns:[]}};
        if(method==='conversation.remember')return owner;
        if(method==='agent.attachments.import')return new Promise((resolve,reject)=>{f.failFile=()=>reject(Error('Synthetic attachment reading failure'));});
        return invoke(method,data);
      };
      f.renderMissing=()=>window.renderTest('Agent',{...props,selectedLocalConversation:owner,missingWorkflowToolQuestion:{...owner,id:'missing-tool-request',tool:'Demo calculator',onAnswer:value=>{f.toolAnswer=value;window.renderTest('Agent',props);}}});
      return window.renderTest('Agent',props);
    });
    const edit=page.locator('.composer textarea');
    await page.getByTestId('agent-connect').click();const restore=page.getByTestId('agent-restore-draft');await restore.waitFor();
    await captureState(page,'chat.composer.unbound');await restore.click();await restore.waitFor({state:'hidden'});assert.equal(await edit.inputValue(),'Saved fixture draft');
    await page.evaluate(()=>window.__test.renderMissing());
    const question=page.getByTestId('agent-missing-tool-question');await question.waitFor();
    await captureTransition(page,{from:'chat.question.missingTool',to:'chat.composer.draft',button:'稍后',action:async()=>{
      await question.getByRole('radio',{name:/稍后/}).click();await question.waitFor({state:'hidden'});
    }});
    assert.equal(await page.evaluate(()=>window.__test.toolAnswer),'later');
    await captureTransition(page,{from:'chat.composer.draft',to:'chat.attach.reading',button:'添加文件、拖放或粘贴',action:async()=>{
      await page.getByTestId('chat-file-picker').setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')});
      await page.getByText('正在读取附件…',{exact:true}).waitFor();
    }});
    await captureTransition(page,{from:'chat.attach.reading',to:'chat.attach.error',button:'附件读取失败／草稿已变化',action:async()=>{
      await page.evaluate(()=>window.__test.failFile());
      await page.getByText(/^Synthetic attachment reading failure\s*\[[^\]\s]+@chat\.attachment-import\]$/).waitFor();
    }});
    assert.equal(await edit.inputValue(),'Saved fixture draft');
  });

  await check('fsm-chat-new-selection-failure-and-retry',async page=>{
    await setupChatSelection(page);
    await page.getByTestId('new-conversation').click();
    await page.getByTestId('agent-history-state').getByText('正在读取所选会话…',{exact:true}).waitFor();
    await page.waitForFunction(()=>window.__test.request?.data.new===true);
    await captureState(page,'chat.select.new','新建操作仍等待选择回执，输入区显示读取提示。');
    await page.evaluate(()=>window.__test.request.resolve(false));
    await page.waitForFunction(()=>window.__test.request?.data.id==='codex:fresh-a');
    const toast=page.getByTestId('global-diagnostic-toast');await toast.waitFor();
    await captureState(page,'chat.select.restoring','新选择失败，错误提示已出现；原会话恢复请求尚未返回。');
    await page.evaluate(()=>window.__test.request.resolve(false));
    await page.getByText('新对话尚未准备好，请重试。',{exact:true}).waitFor();
    await captureTransition(page,{from:'chat.select.newError',to:'chat.select.new',button:'重试',action:async()=>{
     await page.locator('.agent-panel').getByRole('button',{name:'重试',exact:true}).click();await page.getByText('新对话尚未准备好，请重试。',{exact:true}).waitFor({state:'hidden'});
     await page.waitForFunction(()=>window.__test.request?.data.new===true);
    }});
    await page.evaluate(()=>{window.__test.phase='idle';window.__test.request.resolve(true);});await page.getByTestId('agent-history-state').waitFor({state:'hidden'});
  });
  await check('fsm-chat-existing-selection-failure',async page=>{
    await setupChatSelection(page);
    const row=page.getByTestId('conversation-sidebar').getByRole('button',{name:'Other synthetic chat',exact:true});
    const previous=page.locator('.conversation-item.selected-conversation').filter({hasText:'Original synthetic chat'});
    const description='已点击另一条会话，选择请求已发出，回执尚未返回。侧栏仍选中原会话，没有新的切换忙态。';
    await captureTransition(page,{from:'chat.sidebar',to:'chat.select.existing',button:'选择会话',description,action:async()=>{
      await row.click();await page.waitForFunction(()=>window.__test.request?.data.id==='codex:fresh-b');await previous.waitFor();
      await capturePendingCallback(page,{variant:'chat.select.existing',method:'conversation.select',data:{id:'codex:fresh-b'},description});
    }});
    await captureTransition(page,{from:'chat.select.existing',to:'chat.select.error',button:'选择请求失败',action:async()=>{
      await page.evaluate(()=>window.__test.request.resolve(false));await page.getByTestId('global-diagnostic-toast').waitFor();await previous.waitFor();
    }});
    assert(await page.evaluate(()=>window.__test.fsmGate.settled));
  });
  await check('fsm-chat-provider-switch-waits-for-acknowledgement',async page=>{
    await page.evaluate(()=>{
      const original=window.studio.invoke;
      window.studio.invoke=async(method,data)=>{
        if(method==='conversation.select'&&data.new&&data.provider==='qwen')return new Promise(resolve=>{
          const gate=window.__test.fsmGate={method,data,settled:false};
          window.ackProvider=()=>{gate.settled=true;resolve({fresh:true});};
        });
        return original(method,data);
      };
      return window.renderTest('Agent',{width:620,planningMode:false,onPlanningModeChange(){},context:'{}',onError:e=>{throw e;}});
    });
    await page.getByTestId('agent-options').click();
    const picker=page.getByTestId('agent-provider'),draft=page.locator('.composer textarea');
    await draft.fill('Old provider fixture draft');
    const busyLabels=()=>page.locator('.agent-panel [role=status]:visible').allInnerTexts();
    const before=await busyLabels();
    const description='Qwen 切换请求已发出，回执尚未返回。选项仍显示 Codex，原草稿保留，界面没有新忙态。';
    await captureTransition(page,{from:'chat.options.open',to:'chat.provider.switch',button:'选择服务商',description,action:async()=>{
      await picker.selectOption('qwen');await page.waitForFunction(()=>typeof window.ackProvider==='function');
      assert.equal(await picker.inputValue(),'codex');assert.equal(await draft.inputValue(),'Old provider fixture draft');
      assert.deepEqual(await busyLabels(),before);assert.equal(await picker.getAttribute('aria-busy'),null);
      await capturePendingCallback(page,{variant:'chat.provider.switch',method:'conversation.select',data:{new:true,provider:'qwen'},description});
    }});
    await captureTransition(page,{from:'chat.provider.switch',to:'chat.provider.disconnected',button:'切换成功',action:async()=>{
      await page.evaluate(()=>window.ackProvider());await page.getByTestId('agent-connect').filter({hasText:'Qwen'}).waitFor();
    }});
    assert.equal(await draft.inputValue(),'');
  });

}
