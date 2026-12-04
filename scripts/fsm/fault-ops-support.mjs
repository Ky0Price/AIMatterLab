export const gate=(page, name)=>page.waitForFunction(name=>!!window.__test.ops.pending[name],name);
export const finish=(page,name,value)=>page.evaluate(({name,value})=>window.__test.ops.pending[name](value),{name,value});
export const calls=(page,method)=>page.evaluate(method=>window.__test.ops.calls.filter(call=>!method||call.method===method),method);
export const button=(area,name)=>area.getByRole('button',{name,exact:true});
export const expand=(area,name)=>area.locator('summary').filter({hasText:name}).click();

// Loaded in the isolated test renderer only. Receipts still go through the
// components' normal asynchronous window.studio.invoke calls.
export function installResourceFixture(initial,invoke) {
 const previous=window.studio.invoke;
 const fixture=window.__test.ops={...initial,calls:[],pending:{}};
 const hold=(name,response)=>new Promise((resolve,reject)=>{
  if(fixture.pending[name])throw Error('Duplicate fixture request '+name);
  fixture.pending[name]=value=>{
   delete fixture.pending[name];
   try {resolve(response(value));}
   catch(error){reject(error);}
  };
 });
 window.studio.invoke=async(method,data)=>{
  fixture.calls.push({method,data});
  return invoke({method,data,fixture,hold,previous});
 };
 return fixture;
}
