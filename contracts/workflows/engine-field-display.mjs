import contracts from '../tools/engine-contracts.json' with {type:'json'};
import recommendations from '../tools/engine-parameter-display.json' with {type:'json'};
import {taskFieldDisplay} from './task-fields.mjs';

// These are exact, engine-owned declarations, not a cross-tool ordering of keywords.
export function engineFieldDisplay(engine,key){
 if(typeof engine!=='string'||!Object.hasOwn(contracts.engines,engine))return undefined;
 const rule=contracts.engines[engine],declared=recommendations.engines[engine];
 if(!declared)return undefined;
 const direct=Object.hasOwn(declared,key)?declared[key]:undefined;
 if(taskFieldDisplay(direct))return direct;
 const aliases=Object.entries(rule.aliases||{}).filter(([name,paths])=>paths.includes(key)&&Object.hasOwn(declared,name));
 const fromAlias=aliases.length===1?declared[aliases[0][0]]:undefined;
 return taskFieldDisplay(fromAlias)?fromAlias:undefined;
}
