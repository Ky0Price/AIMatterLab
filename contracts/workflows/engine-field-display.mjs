import contracts from '../tools/engine-contracts.json' with {type:'json'};
import recommendations from '../tools/engine-parameter-display.json' with {type:'json'};
import {taskFieldDisplay} from './task-fields.mjs';
import {scientificFieldDisplay} from './scientific-parameter-view.mjs';
import scientificViews from '../tools/scientific-parameter-views.json' with {type:'json'};

// These are exact, engine-owned declarations, not a cross-tool ordering of keywords.
export function engineFieldDisplay(engine,key,context){
 if(typeof engine!=='string'||!Object.hasOwn(contracts.engines,engine))return undefined;
 if(Object.hasOwn(scientificViews.engines,engine))return scientificFieldDisplay(engine,key,context);
 if(context?.toolFunction!=null)return undefined;
 const rule=contracts.engines[engine],declared=recommendations.engines[engine];
 if(!declared)return undefined;
 const direct=Object.hasOwn(declared,key)?declared[key]:undefined;
 if(taskFieldDisplay(direct))return direct;
 const aliases=Object.entries(rule.aliases||{}).filter(([name,paths])=>paths.includes(key)&&Object.hasOwn(declared,name));
 const fromAlias=aliases.length===1?declared[aliases[0][0]]:undefined;
 return taskFieldDisplay(fromAlias)?fromAlias:undefined;
}
