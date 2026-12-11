// Display-only Markdown subset. All leaves remain strings; no HTML, URLs or executable nodes.
export function inlineMarkup(text,depth=0){
 const nodes=[];const append=value=>{if(!value)return;const last=nodes.at(-1);if(last?.type==='text')last.text+=value;else nodes.push({type:'text',text:value});};
 // Scan ordinary text in spans so each streamed update does not rebuild it one character at a time.
 const tokens=depth<2?/\\[\\`*_{}\[\]()#+.!|>~-]|`+|\*\*|__/g:/\\[\\`*_{}\[\]()#+.!|>~-]|`+/g;
 let start=0;
 for(let token=tokens.exec(text);token;token=tokens.exec(text)){
  const [marker]=token,i=token.index,character=marker[0];
  append(text.slice(start,i));
  start=tokens.lastIndex;
  if(character==='\\'){append(marker[1]);continue;}
  let end=text.indexOf(marker,start);
  while(end>=0&&(text[end-1]===character||text[end+marker.length]===character))end=text.indexOf(marker,end+marker.length);
  if(end<0){append(text.slice(i));return nodes;}
  if(end===start){append(marker);continue;}
  const value=text.slice(start,end);
  nodes.push(character==='`'?{type:'code',text:value}:{type:'strong',children:inlineMarkup(value,depth+1)});
  start=tokens.lastIndex=end+marker.length;
 }
 append(text.slice(start));
 return nodes;
}

const fence=line=>line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/);

const heading=line=>line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/);
// Only unescaped pipes delimit cells; GFM unescapes a pipe even inside a code span.
const cells=line=>{
 let source=line.trim();if(source.startsWith('|'))source=source.slice(1);
 let slashes=0;for(let j=source.length-2;j>=0&&source[j]==='\\';j--)slashes++;
 if(source.endsWith('|')&&slashes%2===0)source=source.slice(0,-1);
 const result=[];let value='',escaped=false;
 for(const char of source){if(char==='|'&&!escaped){result.push(value.trim());value='';}else if(char==='|'&&escaped)value=value.slice(0,-1)+'|';else value+=char;escaped=char==='\\'?!escaped:false;}
 result.push(value.trim());return result;
};
const tableStart=(lines,i)=>{
 if(i+1>=lines.length||!lines[i].includes('|'))return null;
 const header=cells(lines[i]),delimiter=cells(lines[i+1]);
 if(header.length!==delimiter.length||!delimiter.every(cell=>/^:?-+:?$/.test(cell)))return null;
 return {header,align:delimiter.map(cell=>cell.startsWith(':')?(cell.endsWith(':')?'center':'left'):(cell.endsWith(':')?'right':null))};
};

const item=line=>line.match(/^ {0,3}(?:([-+*])|([0-9]{1,9})[.)])\s+(.+)$/);

export function messageMarkup(raw){
 const lines=raw.replace(/\r\n?/g,'\n').split('\n'),blocks=[];let i=0;
 while(i<lines.length){
  if(!lines[i].trim()){i++;continue;}
  const opening=fence(lines[i]);
  if(opening){
   const first=i,marker=opening[1];i++;const start=i;
   const closing=new RegExp('^ {0,3}'+marker[0]+'{'+marker.length+',}\\s*$');
   while(i<lines.length&&!closing.test(lines[i]))i++;
   const closed=i<lines.length, tag=opening[2].trim().match(/^ya?ml magus-draft:([a-f0-9-]{36})$/i)?.[1];blocks.push({type:'code',text:closed?lines.slice(start,i).join('\n')+(i>start?'\n':''):lines.slice(first,i).join('\n'),closed,...tag&&{magusDraft:tag}});if(closed)i++;continue;
  }
  const title=heading(lines[i]);
  if(title){blocks.push({type:'heading',level:title[1].length,text:(title[2]||'').replace(/[ \t]+#+[ \t]*$/,'').trim()});i++;continue;}
  const table=tableStart(lines,i);
  if(table){i+=2;const rows=[];while(i<lines.length&&lines[i].trim()&&lines[i].includes('|')&&!fence(lines[i])&&!heading(lines[i])&&!item(lines[i])){const row=cells(lines[i++]);rows.push(table.header.map((_,column)=>row[column]||''));}blocks.push({type:'table',...table,rows});continue;}
  const entry=item(lines[i]);
  if(entry){
   const ordered=entry[2]!==undefined,items=[],start=ordered?Number(entry[2]):1;
   while(i<lines.length){const row=item(lines[i]);if(!row||(row[2]!==undefined)!==ordered)break;items.push(row[3]);i++;}
   blocks.push({type:ordered?'ol':'ul',start,items});continue;
  }
  const start=i;i++;while(i<lines.length&&lines[i].trim()&&!fence(lines[i])&&!item(lines[i])&&!heading(lines[i])&&!tableStart(lines,i))i++;
  blocks.push({type:'paragraph',text:lines.slice(start,i).join('\n')});
 }
 return blocks;
}
