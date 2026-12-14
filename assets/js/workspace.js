
const $=id=>document.getElementById(id);
let docs=[],activeFile=null,lastText="",sortMode='name',activeDirectoryHandle=null;
let selectedFolderName='';
let directoryStack=[];
let directoryFolders=[];
function setSelectedFolder(name){selectedFolderName=name||'';const el=$('selectedFolder'),bar=$('folderBar');if(el){el.textContent=selectedFolderName||'No folder selected';el.title=selectedFolderName;}if(bar){bar.classList.toggle('visible',!!selectedFolderName);bar.setAttribute('aria-hidden',String(!selectedFolderName));}renderFolderNavigation();}
function esc(s){return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function safeMarkdownUrl(value,isImage=false){
 const url=String(value||'').trim().replace(/[\u0000-\u0020]+/g,'');
 if(!url)return '#';
 if(/^[a-z][a-z0-9+.-]*:/i.test(url)&&!/^(https?|mailto|tel):/i.test(url))return '#';
 // Private repository images are streamed through the authenticated Worker.
 if(isImage&&/^(?:\.\/)?assets\//i.test(url)){
  const root=window.UWGitHub?.state?.documentRoot||'docs';
  const relative=url.replace(/^(?:\.\/)+/,'');
  return window.UWGitHub?.imageUrl
   ?window.UWGitHub.imageUrl(root+'/'+relative)
   :'https://universeworkspace-auth.jsootv.workers.dev/api/image?path='+encodeURIComponent(root+'/'+relative);
 }
 return url;
 }
function inline(s){
  // Protect inline code from later emphasis/link transformations.
  const tokens=[];
  const hold=value=>{const key='\u0000INLINE_TOKEN_'+tokens.length+'\u0000';tokens.push(value);return key;};
  // Preserve only explicit HTML line-break tags; escape all other raw HTML.
  const brTokens=[];
  s=s.replace(/<br\s*\/?\s*>/gi,()=>{const key='\u0000BR_TOKEN_'+brTokens.length+'\u0000';brTokens.push('<br>');return key;});
  let out=esc(s);
  out=out.replace(/\\\|/g,'|');
  out=out.replace(/\u0000BR_TOKEN_(\d+)\u0000/g,(m,n)=>brTokens[Number(n)]);
  out=out.replace(/\x60([^\x60]+)\x60/g,(m,c)=>hold('<code>'+esc(c)+'</code>'));
  out=out.replace(/!\[([^\]]*)\]\(([^ )]+)(?:\s +"([^"]*)")?\)/g,(m,a,u,t)=>hold('<img alt="'+esc(a)+'" src="'+esc(safeMarkdownUrl(u,true))+'" crossorigin="use-credentials" title="'+esc(t||'')+'">'));
  out=out.replace(/\[([^\]]+)\]\(([^ )]+)(?:\s +"([^"]*)")?\)/g,(m,a,u,t)=>hold('<a href="'+esc(safeMarkdownUrl(u))+'" title="'+esc(t||'')+'" target="_blank" rel="noopener">'+esc(a)+'</a>'));
  out=out.replace(/\*\*(.+?)\*\*|__(.+?)__/g,'<strong>$1$2</strong>');
  out=out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g,'<em>$1</em>');
  // Underscore emphasis is restricted to delimiter boundaries, not identifier underscores.
  out=out.replace(/(?<![\p{L}\p{N}])_([^_]+)_(?![\p{L}\p{N}])/gu,'<em>$1</em>');
  out=out.replace(/~~(.+?)~~/g,'<del>$1</del>');
  out=out.replace(/\u0000INLINE_TOKEN_(\d+)\u0000/g,(m,n)=>tokens[Number(n)]);
  return out;
}
function splitTableRow(line){
 // Split only on unescaped pipes. Odd backslash count means the pipe is cell content.
 const cells=[];let cell='';
 for(let i=0;i<line.length;i++){
  const ch=line[i];
  if(ch==='|'){
   let slashCount=0;
   for(let j=cell.length-1;j>=0&&cell[j]==='\\';j--)slashCount++;
   if(slashCount%2===1){cell+=ch;continue;}
   cells.push(cell.trim());cell='';
  }else cell+=ch;
 }
 cells.push(cell.trim());
 if(line.trimStart().startsWith('|')&&cells.length)cells.shift();
 if(line.trimEnd().endsWith('|')&&cells.length)cells.pop();
 return cells;
}
function fixedTableInfo(line){
 const re=/-{3,}/g, ranges=[];let m;
 while((m=re.exec(line))!==null) ranges.push([m.index,m.index+m[0].length]);
 if(ranges.length<2)return null;
 // Require spacing between separator runs to recognize a fixed-width table.
 for(let n=1;n<ranges.length;n++) if(ranges[n][0]-ranges[n-1][1]<1)return null;
 return ranges;
}
function fixedCells(line,ranges){
 // Column positions are measured in display cells because Korean characters occupy two monospace cells.
 const boundaries=[];
 for(let i=1;i<ranges.length;i++)boundaries.push(ranges[i-1][1]);
 const cells=Array(ranges.length).fill('');
 let column=0,cellIndex=0;
 for(const character of line){
  while(cellIndex<boundaries.length&&column>=boundaries[cellIndex])cellIndex++;
  cells[cellIndex]+=character;
  const code=character.codePointAt(0);
  const wide=(code>=0x1100&&code<=0x11ff)||(code>=0x2e80&&code<=0xa4cf)||(code>=0xac00&&code<=0xd7a3)||(code>=0xf900&&code<=0xfaff)||(code>=0xfe10&&code<=0xfe6f)||(code>=0xff01&&code<=0xff60)||(code>=0xffe0&&code<=0xffe6);
  column+=wide?2:1;
 }
 return cells.map(value=>value.trim());
}
function simpleTableStart(lines,start){
 // Pandoc simple-table format: top border, one or more header lines,
 // followed by a header separator containing multiple column dividers.
 if(start>=lines.length || !/^\s*-{5,}\s*$/.test(lines[start]))return null;
 const limit=Math.min(lines.length-1,start+4);
 for(let n=start+1;n<=limit;n++){
  const ranges=fixedTableInfo(lines[n]);
  if(ranges && lines[n].trim().split(/\s+/).length>=2)return {separatorIndex:n,ranges};
  if(/^\s*-{5,}\s*$/.test(lines[n]))break;
 }
 return null;
}
function mergeTableLine(target,cells){
 cells.forEach((value,index)=>{
  if(value)target[index]=(target[index]+' '+value).trim();
 });
}
function isGridColumnSeparator(line,columnCount){
 const ranges=fixedTableInfo(line);
 if(!ranges || ranges.length!==columnCount)return false;
 return fixedCells(line,ranges).every(cell=>/^-+$/.test(cell));
}
function parseColumnWidths(line,ranges){
 const values=fixedCells(line,ranges);
 if(values.length!==ranges.length)return null;
 const parsed=values.map(value=>{
  const v=value.trim().toLowerCase();
  if(v==='auto')return null;
  if(/^\d+(?:\.\d+)?$/.test(v))return v+'px';
  if(/^\d+(?:\.\d+)?(?:px|%|rem)$/.test(v))return v;
  return undefined;
 });
 return parsed.every(v=>v!==undefined)?parsed:null;
}
function buildTableHtml(headers,rows,widths=null){
 const colgroup=widths?'<colgroup>'+widths.map(w=>'<col'+(w?` style="width:${w};min-width:${w}"`:'')+'>').join('')+'</colgroup>':'';
 const head='<thead><tr>'+headers.map(x=>'<th>'+inline(x)+'</th>').join('')+'</tr></thead>';
 const body='<tbody>'+rows.map(r=>'<tr>'+headers.map((_,j)=>'<td>'+inline(r[j]||'')+'</td>').join('')+'</tr>').join('')+'</tbody>';
 return '<div class="md-table-wrap"><table'+(widths?' class="md-table-sized"':'')+'>'+colgroup+head+body+'</table></div>';
}
function renderSimpleTable(lines,start,separatorIndex,ranges){
 const headers=Array(ranges.length).fill('');
 for(let n=start+1;n<separatorIndex;n++)mergeTableLine(headers,fixedCells(lines[n],ranges));
 let rows=[],i=separatorIndex+1,widths=null;
 if(i<lines.length){
  const candidate=parseColumnWidths(lines[i],ranges);
  if(candidate){widths=candidate;i++;if(i<lines.length&&( /^\s*-{5,}\s*$/.test(lines[i]) || isGridColumnSeparator(lines[i],ranges.length)))i++;}
 }
 while(i<lines.length){
  const line=lines[i];
  if(/^\s*-{5,}\s*$/.test(line))break;
  if(isGridColumnSeparator(line,ranges.length)){i++;continue}
  if(!line.trim()){i++;continue}
  if(!/^\s{2,}/.test(line) || /^(#{1,6})\s|^```|^~~~|^\s*>/.test(line))break;
  const cells=fixedCells(line,ranges);
  if(cells.some(Boolean)){
   if(rows.length && !cells[0])mergeTableLine(rows[rows.length-1],cells);
   else rows.push(cells);
  }
  i++;
 }
 return {html:buildTableHtml(headers,rows,widths),next:i};
}
function renderFixedTable(lines,start,headerIndex,separatorIndex,ranges){
 const headers=fixedCells(lines[headerIndex],ranges);
 let rows=[],i=separatorIndex+1,widths=null;
 if(i<lines.length){
  const candidate=parseColumnWidths(lines[i],ranges);
  if(candidate){widths=candidate;i++;if(i<lines.length&&( /^\s*-{5,}\s*$/.test(lines[i]) || isGridColumnSeparator(lines[i],ranges.length)))i++;}
 }
 while(i<lines.length){
  const line=lines[i];
  if(/^\s*-{5,}\s*$/.test(line))break;
  if(isGridColumnSeparator(line,ranges.length)){i++;continue}
  if(!line.trim()){i++;continue}
  if(!/^\s{2,}/.test(line) || /^(#{1,6})\s|^```|^~~~|^\s*>/.test(line))break;
  const cells=fixedCells(line,ranges);
  if(cells.some(Boolean)){
   const previous=rows[rows.length-1];
   if(previous && cells.filter(Boolean).length===1){
    const col=cells.findIndex(Boolean);
    if(col>=0)previous[col]=(previous[col]+' '+cells[col]).trim();
   }else rows.push(cells);
  }
  i++;
 }
 return {html:buildTableHtml(headers,rows,widths),next:i};
}

function renderMarkdown(src){
 const lines=src.split(/\r\n|\n|\r/);let html='',i=0,slugCounts={};
 const lineOffsets=[];let offset=0;
 for(let n=0;n<lines.length;n++){lineOffsets.push(offset);offset+=lines[n].length+(n<lines.length-1?(src.slice(offset+lines[n].length,offset+lines[n].length+2)==='\r\n'?2:1):0);}
 const sourceEnd=(line)=>lineOffsets[line]+(lines[line]||'').length;
 const add=(content,first,last)=>{const a=lineOffsets[first]??0,b=sourceEnd(last);html+=`<div class="md-block" data-start="${a}" data-end="${b}" data-first="${first+1}" data-last="${last+1}">${content}<button class="md-edit-trigger" type="button" title="Edit this Markdown section">Edit</button></div>`;};
 const slug=s=>{let base=s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu,'').replace(/\s+/g,'-')||'section';slugCounts[base]=(slugCounts[base]||0)+1;return slugCounts[base]>1?base+'-'+slugCounts[base]:base};
 const isTable=(n)=>n+1<lines.length&&/^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(lines[n+1]);
 while(i<lines.length){
  let l=lines[i],first=i;
  if(!l.trim()){i++;continue}
  const admonitionMatch=l.match(/^(\s*)!!!\s+([\w-]+)(?:\s+"([^"]+)")?\s*$/);
  if(admonitionMatch){
   const indent=admonitionMatch[1].length,type=admonitionMatch[2].toLowerCase(),title=admonitionMatch[3]||admonitionMatch[2];
   i++;const body=[];
   while(i<lines.length){
    const current=lines[i],leading=(current.match(/^\s*/)||[''])[0].replace(/\t/g,'    ').length;
    if(!current.trim()){body.push('');i++;continue}
    if(leading<=indent)break;
    body.push(current.replace(/^\s{1,4}/,'').replace(/^\t/,''));
    i++;
   }
   const styles={tip:['🔥','teal'],note:['🧭','blue'],info:['ℹ','blue'],warning:['⚠','amber'],danger:['!','red'],success:['✓','green'],example:['◇','blue'],abstract:['▤','blue']};
   const [symbol,tone]=styles[type]||['ℹ','blue'];
   const bodyHtml=renderMarkdown(body.join('\n').replace(/\n+$/,''));
   add('<section class="md-admonition admonition-'+esc(type)+' admonition-'+tone+'"><div class="md-admonition-title"><span class="md-admonition-icon" aria-hidden="true">'+symbol+'</span><strong>'+inline(title)+'</strong></div><div class="md-admonition-body">'+bodyHtml+'</div></section>',first,Math.max(first,i-1));continue;
  }
  if(/^```|^~~~/.test(l)){let fence=l.slice(0,3),lang=l.slice(3).trim().toLowerCase();i++;let code=[];while(i<lines.length&&!lines[i].startsWith(fence)){code.push(lines[i++])}if(i<lines.length)i++;const codeText=code.join('\n');const looksLikeMermaid=/^\s*(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|quadrantChart|xychart-beta|block-beta|gitGraph|sankey-beta|architecture-beta)\b/m.test(codeText);if(lang==='mermaid'||looksLikeMermaid){add('<pre class="mermaid">'+esc(codeText)+'</pre>',first,Math.max(first,i-1));}else{add(`<pre><code class="language-${esc(lang)}">${esc(codeText)}</code></pre>`,first,Math.max(first,i-1));}continue}
  let hm=l.match(/^(#{1,6})\s+(.+?)\s*#*$/);
  if(hm){let level=hm[1].length,txt=hm[2];add(`<h${level} id="${slug(txt)}">${inline(txt)}</h${level}>`,first,first);i++;continue}
  if(isTable(i)){
   const cells=splitTableRow;
   let heads=cells(l);i+=2;let rows=[];while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){rows.push(cells(lines[i++]));}
   add('<table><thead><tr>'+heads.map(x=>'<th>'+inline(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+heads.map((_,j)=>'<td>'+inline(r[j]||'')+'</td>').join('')+'</tr>').join('')+'</tbody></table>',first,Math.max(first,i-1));continue
  }
  const simpleStart=simpleTableStart(lines,i);
  if(simpleStart){
   const info=renderSimpleTable(lines,i,simpleStart.separatorIndex,simpleStart.ranges);
   const hasBottomBorder=info.next<lines.length && /^\s*-{5,}\s*$/.test(lines[info.next]);
   const lastLine=hasBottomBorder?info.next:info.next-1;
   html+=`<div class="md-block" data-start="${lineOffsets[first]}" data-end="${sourceEnd(lastLine)}" data-first="${first+1}" data-last="${lastLine+1}">${info.html}<button class="md-edit-trigger" type="button">Edit</button></div>`;
   i=hasBottomBorder?info.next+1:info.next;continue;
  }
  if(/^\s*-{5,}\s*$/.test(l) && i+2<lines.length && fixedTableInfo(lines[i+2])){
   const info=renderFixedTable(lines,i,i+1,i+2,fixedTableInfo(lines[i+2]));
   html+=`<div class="md-block" data-start="${lineOffsets[first]}" data-end="${sourceEnd(info.next-1)}" data-first="${first+1}" data-last="${info.next}">${info.html}<button class="md-edit-trigger" type="button">Edit</button></div>`;
   i=info.next;while(i<lines.length&&/^\s*-{5,}\s*$/.test(lines[i]))i++;continue
  }
  if(i+1<lines.length && fixedTableInfo(lines[i+1])){
   const info=renderFixedTable(lines,i,i,i+1,fixedTableInfo(lines[i+1]));
   html+=`<div class="md-block" data-start="${lineOffsets[first]}" data-end="${sourceEnd(info.next-1)}" data-first="${first+1}" data-last="${info.next}">${info.html}<button class="md-edit-trigger" type="button">Edit</button></div>`;
   i=info.next;while(i<lines.length&&/^\s*-{5,}\s*$/.test(lines[i]))i++;continue
  }
  if(/^(\*\s?){3,}$|^(-\s?){3,}$|^(_\s?){3,}$/.test(l.trim())){add('<hr>',first,first);i++;continue}
  if(/^\s*>/.test(l)){let q=[];while(i<lines.length&&/^\s*>/.test(lines[i]))q.push(lines[i++].replace(/^\s*>\s?/,''));add('<blockquote>'+renderMarkdown(q.join('\n'))+'</blockquote>',first,i-1);continue}
  if(/^\s*([-*+]|\d+\.)\s+/.test(l)){
   let ordered=/^\s*\d+\./.test(l),tag=ordered?'ol':'ul',items=[];
   while(i<lines.length&&/^\s*([-*+]|\d+\.)\s+/.test(lines[i])){let item=lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/,'');items.push('<li>'+inline(item)+'</li>')}
   add(`<${tag}>${items.join('')}</${tag}>`,first,i-1);continue
  }
  if(/^    /.test(l)){let code=[];while(i<lines.length&&(/^    /.test(lines[i])||!lines[i].trim()))code.push(lines[i++].replace(/^    /,''));add('<pre><code>'+esc(code.join('\n'))+'</code></pre>',first,i-1);continue}
  let para=[l];i++;while(i<lines.length&&lines[i].trim()&&!/^(#{1,6})\s|^```|^~~~|^\s*>|^\s*([-*+]|\d+\.)\s+/.test(lines[i])&&!isTable(i)&&!fixedTableInfo(lines[i])){para.push(lines[i++])}
  add('<p>'+inline(para.join('\n').replace(/\n/g,'<br>'))+'</p>',first,i-1);
 }
 return html;
}
function fileLabel(f){return f.githubPath||f.webkitRelativePath||f.name;}
function entryHandle(entry){return entry?.handle||window.fileHandles?.get(entry)||null;}
function savedLocation(){return activeFile?(activeFile.githubPath||activeFile.webkitRelativePath||activeFile.name):'';}
function renderDocumentView(text){
 const location=savedLocation();
 const saved=activeFile?.githubPath?'Saved in the selected GitHub repository':'Saved to the selected local folder';
 const readonly=activeFile?.githubPath?'Use Edit on a section to update this document in GitHub.':'Original file is read-only; use Save As to create an editable copy';
 const copy='Copy location',saveAs='Save As';
 return '<div class="document-location"><div class="document-location-info"><strong>'+esc(activeFile?.name||'Document')+'</strong><span>'+esc(location)+'</span><small>'+(activeHandle?saved:readonly)+'</small></div><div class="document-location-actions"><button class="btn" id="copyLocation" type="button">'+copy+'</button><button class="btn" id="documentSaveAs" type="button">'+saveAs+'</button></div></div><article class="doc">'+renderMarkdown(text)+'</article>';
}
function wireLocationActions(){
 const copy=$('copyLocation'),save=$('documentSaveAs');
 if(copy)copy.onclick=async()=>{try{await navigator.clipboard.writeText(savedLocation());$('status').textContent='Location copied · '+savedLocation();}catch(err){$('status').textContent='Could not copy location. Copy the displayed location manually.';}};
 if(save)save.onclick=saveDocumentAs;
 $('saveAs').disabled=!activeFile;
}
function sortDocs(){docs.sort((a,b)=>sortMode==='date'?(b.lastModified-a.lastModified)||fileLabel(a).localeCompare(fileLabel(b)):fileLabel(a).localeCompare(fileLabel(b),undefined,{numeric:true,sensitivity:'base'}));}
function loadFiles(fileList,{topLevelOnly=false}={}){searchSequence++;directoryLoadSequence++;documentLoadSequence++;docs=[...fileList].filter(f=>/\.(md|markdown|txt)$/i.test(f.name)&&(!topLevelOnly||!f.webkitRelativePath||!f.webkitRelativePath.includes('/'))).slice(0,500);window.fileHandles=new WeakMap();sortDocs();activeFile=docs.length?docs[0]:null;drawList();if(activeFile)showDoc(activeFile);else{$('viewer').innerHTML='<div class="empty">No Markdown files were found directly inside the selected folder.</div>'}$('count').textContent=docs.length+'';}
function drawList(){$('files').innerHTML=docs.map((f)=>`<div class="file ${f===activeFile?'active':''}" data-name="${esc(fileLabel(f))}" title="${esc(fileLabel(f))}">${esc(fileLabel(f))}</div>`).join('')||'<div class="empty">No files found.</div>';document.querySelectorAll('.file').forEach((el,i)=>el.onclick=()=>showDoc(docs[i],entryHandle(docs[i])));}
let activeHandle=null,editState=null,documentLoadSequence=0;
async function readHandle(handle){return await (await handle.getFile()).text();}
async function showDoc(file,handle=null){
 const loadId=++documentLoadSequence;
 closeSearchDropdown();
 handle=handle||entryHandle(file);
 if(handle&&!file?.text){
  try{const fresh=await handle.getFile();if(loadId!==documentLoadSequence)return;const relativePath=file.webkitRelativePath||file.name;if(relativePath)Object.defineProperty(fresh,'webkitRelativePath',{value:relativePath,configurable:true});const index=docs.indexOf(file);if(index>=0)docs[index]=fresh;window.fileHandles ||= new WeakMap();window.fileHandles.set(fresh,handle);file=fresh;}
  catch(err){if(loadId!==documentLoadSequence)return;$('status').textContent='Could not access '+fileLabel(file)+' · '+err.name;return;}
 }
 activeFile=file;activeHandle=handle;drawList();
 let read,readWarning='';
 try{
  if(file?.githubPath){
   const remote=await window.UWGitHub.readDocument(file.githubPath);
   if(loadId!==documentLoadSequence)return;
   read=remote.content||'';
   file.githubSha=remote.sha||file.githubSha||'';
  }else read=handle?await readHandle(handle):await file.text();
 }
 catch(err){
  if(loadId!==documentLoadSequence)return;
  if(handle){try{read=await file.text();if(loadId!==documentLoadSequence)return;readWarning=' · Could not refresh the file handle; showing the last readable copy';activeHandle=null;}
   catch(fallbackErr){readWarning='';$('viewer').innerHTML='<div class="empty"><div><strong>Unable to read the document.</strong>'+esc(fileLabel(file))+'<br>'+esc(err.name+': '+err.message)+'<br>The file may have been moved or deleted, or access permission may have expired. Please reopen the folder.</div></div>';$('status').textContent='Document read failed · '+err.name;return;}}
  else{$('viewer').innerHTML='<div class="empty"><div><strong>Unable to read the document.</strong>'+esc(fileLabel(file))+'<br>'+esc(err.name+': '+err.message)+'</div></div>';$('status').textContent='Document read failed · '+err.name;return;}
 }
 if(loadId!==documentLoadSequence)return;
 lastText=String(read);$('viewer').innerHTML=renderDocumentView(lastText);wireLocationActions();
 $('status').textContent=fileLabel(file)+(file?.githubPath?' · GitHub document':(activeHandle?' · Editable':' · Read-only (Save downloads a copy)'))+readWarning;
 $('search').disabled=false;$('searchButton').disabled=false;$('searchClear').disabled=!$('search').value;buildToc();wireEditButtons();
}

async function saveDocumentAs(){
 if(!activeFile)return;
 try{
  if(window.showSaveFilePicker){
   const handle=await window.showSaveFilePicker({suggestedName:activeFile.name||'document.md',types:[{description:'Markdown document',accept:{'text/markdown':['.md','.markdown'],'text/plain':['.txt']}}]});
   const writable=await handle.createWritable();await writable.write(lastText);await writable.close();
   const fresh=await handle.getFile();
   docs.push(fresh);
   window.fileHandles ||= new WeakMap();window.fileHandles.set(fresh,handle);
   activeFile=fresh;activeHandle=handle;sortDocs();drawList();
   $('viewer').innerHTML=renderDocumentView(lastText);buildToc();wireEditButtons();wireLocationActions();
   $('status').textContent=fileLabel(fresh)+' · Saved as a new local file';
  }else{
   const blob=new Blob([lastText],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download=activeFile.name||'document.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   $('status').textContent='Download started · The browser manages the download location';
  }
 }catch(err){if(err.name!=='AbortError')$('status').textContent='Save As failed: '+err.message;}
}
function renderMermaid(){
 const nodes=[...document.querySelectorAll('.doc pre.mermaid:not([data-processed])')];
 if(!nodes.length)return;
 if(!window.mermaid){nodes.forEach(node=>{node.classList.add('mermaid-unavailable');node.title='Diagram renderer could not be loaded; source remains visible.';});return;}
 try{
  if(!window.__workspaceMermaidReady){
   window.mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'base',fontFamily:'Segoe UI, Arial, sans-serif',themeVariables:{primaryColor:'#e5f7f8',primaryTextColor:'#344054',primaryBorderColor:'#62aaa8',lineColor:'#475467',secondaryColor:'#f2f7fb',tertiaryColor:'#f8fafc',background:'#ffffff',mainBkg:'#e5f7f8',nodeBorder:'#62aaa8',clusterBkg:'#f8fafc',clusterBorder:'#d0d5dd',edgeLabelBackground:'#ffffff',fontSize:'16px'}});
   window.__workspaceMermaidReady=true;
  }
  window.mermaid.run({nodes}).catch(error=>nodes.forEach(node=>{node.classList.add('mermaid-error');node.title='Mermaid diagram could not be rendered: '+(error?.message||'Invalid syntax');}));
 }catch(error){nodes.forEach(node=>node.classList.add('mermaid-error'));}
}
function wireEditButtons(){
 renderMermaid();
 $('viewer').querySelectorAll('.md-edit-trigger').forEach(btn=>btn.addEventListener('click',e=>{
  e.stopPropagation();const block=btn.closest('.md-block');if(block)openBlockEditor(block);
 }));
}
function openBlockEditor(target){
 const blocks=[...$('viewer').querySelectorAll('.md-block')],index=blocks.indexOf(target);let first=index;
 // Include nearby preceding content when it is visually close.
 // A table is one block, so selecting any cell selects the entire table.
 while(first>0){
  const current=blocks[first],previous=blocks[first-1];
  const gap=current.getBoundingClientRect().top-previous.getBoundingClientRect().bottom;
  if(gap>58)break;
  first--;
 }
 const selected=blocks.slice(first,index+1),start=Number(selected[0].dataset.start),end=Number(selected[selected.length-1].dataset.end);
 editState={start,end,original:lastText.slice(start,end),file:activeFile,handle:activeHandle};
 selected.forEach(b=>b.classList.add('md-editing-target'));
 $('editTitle').textContent='Edit Markdown section';
 $('editRange').textContent=`Source lines ${selected[0].dataset.first}–${selected[selected.length-1].dataset.last}`;
 $('editHint').textContent=activeFile?.githubPath?'Save to GitHub updates only the selected section.':(activeHandle?'Save replaces only the selected section in the original file.':'No file handle is available. Save downloads the edited copy.');
 $('editSave').textContent=activeFile?.githubPath?'Save to GitHub':'Save';
 $('editSource').value=editState.original;$('editOverlay').classList.remove('hidden');$('editSource').focus();
}
function closeEditor(force=false){ if(editorSaveInProgress&&!force)return; $('editOverlay').classList.add('hidden');$('viewer').querySelectorAll('.md-editing-target').forEach(b=>b.classList.remove('md-editing-target'));$('editSave').textContent='Save';editState=null;}
let editorSaveInProgress=false;
async function saveEditor(){
 if(!editState||editorSaveInProgress)return;
 editorSaveInProgress=true;
 const saveButton=$('editSave');
 if(saveButton)saveButton.disabled=true;
 const stateAtStart=editState;
 const baseText=lastText;
 const replacement=$('editSource').value;
 const updated=baseText.slice(0,stateAtStart.start)+replacement+baseText.slice(stateAtStart.end);
 const editorSource=$('editSource');
 if(editorSource)editorSource.disabled=true;
 try{
  if(stateAtStart.file?.githubPath){
   const result=await window.UWGitHub.saveDocument(stateAtStart.file.githubPath,updated,'Update '+stateAtStart.file.githubPath);
   stateAtStart.file.githubSha=result.sha||stateAtStart.file.githubSha;
   if(activeFile===stateAtStart.file&&lastText===baseText&&editState===stateAtStart){
    activeFile=stateAtStart.file;activeHandle=null;lastText=updated;
    $('viewer').innerHTML=renderDocumentView(lastText);buildToc();wireEditButtons();wireLocationActions();
    $('status').textContent=fileLabel(activeFile)+' · Saved to GitHub';
    closeEditor(true);
   }else $('status').textContent='The edited section was saved to GitHub. The current document view has changed; reopen the saved document to refresh it.';
  }else if(stateAtStart.handle){
   const writable=await stateAtStart.handle.createWritable();await writable.write(updated);await writable.close();
   const fresh=await stateAtStart.handle.getFile();
   const previousFile=stateAtStart.file;
   const previousIndex=docs.indexOf(previousFile);
   if(previousIndex>=0){
    const relativePath=previousFile.webkitRelativePath;
    if(relativePath)Object.defineProperty(fresh,'webkitRelativePath',{value:relativePath,configurable:true});
    docs[previousIndex]=fresh;
   }
   window.fileHandles ||= new WeakMap();
   window.fileHandles.set(fresh,stateAtStart.handle);
   if(activeFile===previousFile&&editState===stateAtStart){
    activeFile=fresh;activeHandle=stateAtStart.handle;
    sortDocs();drawList();
    lastText=updated;$('viewer').innerHTML=renderDocumentView(lastText);buildToc();wireEditButtons();wireLocationActions();
    $('status').textContent=fileLabel(activeFile)+' · Saved successfully';
   }else $('status').textContent=fileLabel(fresh)+' · Saved successfully. The current view has changed.';
  }else{
   const blob=new Blob([updated],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download=stateAtStart.file?.name||'document.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   lastText=updated;$('viewer').innerHTML=renderDocumentView(lastText);buildToc();wireEditButtons();wireLocationActions();
   $('status').textContent='Edited copy downloaded · Original file unchanged';
  }
  if(!stateAtStart.file?.githubPath){closeEditor(true);}
 }catch(err){$('editHint').textContent='Could not save: '+err.message;}
 finally{editorSaveInProgress=false;if(saveButton)saveButton.disabled=false;if(editorSource)editorSource.disabled=false;}
}

function highlightText(text,query){
 const q=query.toLowerCase(),out=[];let from=0,at;
 while((at=text.toLowerCase().indexOf(q,from))!==-1){
  out.push(esc(text.slice(from,at)),'<mark>',esc(text.slice(at,at+query.length)),'</mark>');
  from=at+query.length;
 }
 out.push(esc(text.slice(from)));return out.join('');
}
let searchSequence=0,searchResultSequence=0;
window.addEventListener('resize',()=>{if(!$('searchDropdown').classList.contains('hidden'))positionSearchDropdown();});
function positionSearchDropdown(){
 const header=document.querySelector('.uw-editor-header');
 if(!header)return;
 let bottom=header.getBoundingClientRect().bottom;
 for(const selector of ['.uw-editor-header .toolbar','#githubConnectionRow','#folderBar.visible','.workspace-help']){
  const el=document.querySelector(selector);
  if(el)bottom=Math.max(bottom,el.getBoundingClientRect().bottom);
 }
 $('searchDropdown').style.setProperty('--uw-search-dropdown-top',Math.ceil(bottom)+'px');
}
function closeSearchDropdown(){
 $('searchDropdown').classList.add('hidden');
 $('searchDropdown').innerHTML='';
}
async function runSearch(){
 const requestId=++searchSequence;
 searchResultSequence++;
 const query=$('search').value.trim();
 const sourceDocs=[...docs];
 const repository=window.UWGitHub?.state?.selectedRepository||null;
 if(!query||!sourceDocs.length){closeSearchDropdown();return;}
 $('searchButton').disabled=true;
 $('status').textContent='Searching documents...';
 const q=query.toLocaleLowerCase(), grouped=[],unreadable=[];
 try{for(const file of sourceDocs){
  if(requestId!==searchSequence)return;
  let content;
  try{
   const handle=entryHandle(file);
   if(file.githubPath){
    const remote=await window.UWGitHub.readDocument(file.githubPath);
    if(requestId!==searchSequence||repository!==(window.UWGitHub?.state?.selectedRepository||null))return;
    content=remote.content||'';
    file.githubSha=remote.sha||file.githubSha||'';
   }else{
    content=handle?await readHandle(handle):await file.text();
    if(requestId!==searchSequence)return;
   }
  }catch(err){if(requestId!==searchSequence)return;unreadable.push({file,error:err});continue;}
  const lines=content.replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n');
  const matches=[];
  for(let i=0;i<lines.length;i++){
   if(lines[i].toLocaleLowerCase().includes(q)){
    const context=[];
    if(i>0&&lines[i-1].trim())context.push({line:i,text:lines[i-1].trim(),match:false});
    context.push({line:i+1,text:lines[i].trim(),match:true});
    if(i+1<lines.length&&lines[i+1].trim())context.push({line:i+2,text:lines[i+1].trim(),match:false});
    matches.push({line:i+1,context});
   }
  }
  if(matches.length)grouped.push({file,matches});
 }}finally{if(requestId===searchSequence)$('searchButton').disabled=!docs.length;}
 if(requestId!==searchSequence||repository!==(window.UWGitHub?.state?.selectedRepository||null))return;
 const total=grouped.length;
 $('searchDropdown').innerHTML=`<div class="search-summary">${total} matching document${total===1?'':'s'}</div>
 <section class="search-results">
 ${total?grouped.map((group,index)=>`<div class="search-result" data-result="${index}" role="button" tabindex="0">
  <div class="search-result-title"><span class="file-icon">▧</span>${esc(group.file.name)}</div>
  ${group.file.webkitRelativePath?`<div class="search-result-path">${esc(group.file.webkitRelativePath)}</div>`:''}
  <div class="search-result-excerpt">${group.matches.map(m=>m.context.map(c=>`<span class="excerpt-line">${highlightText(c.text,query)}</span>`).join('')).join('<span class="excerpt-line" aria-hidden="true">&hellip;</span>')}</div>
 </div>`).join(''):'<div class="search-empty">No documents matched your search.</div>'}
 </section>`;
 positionSearchDropdown();
 $('searchDropdown').classList.remove('hidden');
 $('status').textContent=`${total} document(s) matched your search.`+(unreadable.length?` · ${unreadable.length} unreadable document(s) skipped`:'');
 document.querySelectorAll('.search-result').forEach(el=>{
  const open=()=>openSearchResult(grouped[Number(el.dataset.result)],query);
  el.addEventListener('click',open);
  el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
 });
}
async function openSearchResult(group,query){
 if(!group)return;
 closeSearchDropdown();
 const requestId=++searchResultSequence;
 const file=group.file;
 await showDoc(file,entryHandle(file));
 const sameDocument=activeFile===file||(file.githubPath&&activeFile?.githubPath===file.githubPath)||(file.webkitRelativePath&&activeFile?.webkitRelativePath===file.webkitRelativePath);
 if(requestId!==searchResultSequence||!sameDocument)return;
 const firstMatch=group.matches[0];
 const blocks=[...$('viewer').querySelectorAll('.md-block')];
 let targetBlock=blocks.find(b=>{
  const first=Number(b.dataset.first),last=Number(b.dataset.last);
  return firstMatch.line>=first&&firstMatch.line<=last;
 });
 const root=targetBlock||$('viewer').querySelector('.doc');
 if(!root)return;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 let node,found=null;
 while(node=walker.nextNode()){
  if(['CODE','PRE','SCRIPT','STYLE'].includes(node.parentElement?.tagName))continue;
  const at=node.nodeValue.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if(at>=0){found={node,at};break;}
 }
 if(found){
  const range=document.createRange();
  range.setStart(found.node,found.at);range.setEnd(found.node,found.at+query.length);
  const mark=document.createElement('mark');range.surroundContents(mark);
  mark.scrollIntoView({behavior:'smooth',block:'center'});
 }else if(targetBlock){
  targetBlock.scrollIntoView({behavior:'smooth',block:'center'});
 }
}
function buildToc(){const hs=[...$('viewer').querySelectorAll('h1,h2,h3,h4,h5,h6')];$('toc').innerHTML=hs.length?hs.map(h=>`<a class="level-${h.tagName[1]}" href="#${h.id}">${h.textContent}</a>`).join(''):'<div class="status">No headings found.</div>';}
let directoryReadIssues=[];
let directoryScanTruncated=false;
function renderFolderNavigation(){
 const host=$('folderNavigation');if(!host)return;
 if(!directoryStack.length){host.innerHTML='';host.classList.remove('active');return;}
 host.classList.add('active');
 const crumbs=directoryStack.map((entry,index)=>'<button type="button" class="folder-crumb" data-folder-index="'+index+'">'+esc(entry.name)+'</button>').join('<span class="folder-separator">/</span>');
 const children=directoryFolders.map((entry,index)=>'<button type="button" class="folder-child" data-child-index="'+index+'"><span>📁</span><span>'+esc(entry.name)+'</span></button>').join('');
 host.innerHTML='<div class="folder-breadcrumbs">'+crumbs+'</div>'+(children?'<div class="folder-children">'+children+'</div>':'');
 host.querySelectorAll('[data-folder-index]').forEach(button=>button.addEventListener('click',()=>navigateToFolder(Number(button.dataset.folderIndex))));
 host.querySelectorAll('[data-child-index]').forEach(button=>button.addEventListener('click',()=>navigateIntoFolder(Number(button.dataset.childIndex))));
}
let directoryLoadSequence=0;
async function loadCurrentDirectory(){
 searchSequence++;
 const requestId=++directoryLoadSequence;
 const current=directoryStack[directoryStack.length-1];if(!current)return;
 const root=current.handle;
 activeDirectoryHandle=root;setSelectedFolder(directoryStack.map(x=>x.name).join('\\'));
 // The folder chosen in the native picker is the actual working folder,
 // even when the user navigated several levels before selecting it.
 const items=await walkDirectory(root);
 if(requestId!==directoryLoadSequence||directoryStack[directoryStack.length-1]?.handle!==root)return;
 docs=items;
 directoryFolders=items.directoryFolders||[];
 directoryReadIssues=items.directoryReadIssues||[];
 directoryScanTruncated=Boolean(items.directoryScanTruncated);
 renderFolderNavigation();sortDocs();activeFile=null;activeHandle=null;lastText='';
 drawList();
 $('viewer').innerHTML='<div class="empty"><div><strong>Folder opened.</strong><br>Select a Markdown file from the current folder to display it.</div></div>';
 $('search').disabled=docs.length===0;$('searchButton').disabled=docs.length===0;$('searchClear').disabled=docs.length===0;$('count').textContent=docs.length+'';
 const notes=[];if(directoryScanTruncated)notes.push('Scan limit reached · showing up to 100 files in this folder');if(directoryReadIssues.length)notes.push(directoryReadIssues.length+' inaccessible item(s) skipped');
 $('status').textContent='Folder list loaded · '+docs.length+' Markdown files in this folder'+(notes.length?' · '+notes.join(' · '):'');
}
async function navigateIntoFolder(index){
 const child=directoryFolders[index];if(!child)return;
 directoryStack.push({name:child.name,handle:child.handle});
 try{await loadCurrentDirectory();}catch(err){if(directoryStack[directoryStack.length-1]?.handle===child.handle)directoryStack.pop();$('status').textContent='Could not open subfolder: '+err.message;}
}
async function navigateToFolder(index){
 if(index<0||index>=directoryStack.length)return;
 directoryStack=directoryStack.slice(0,index+1);
 try{await loadCurrentDirectory();}catch(err){$('status').textContent='Could not open folder: '+err.message;}
}
async function walkDirectory(root,options={}){
 const found=[],folders=[],readIssues=[];
 let visited=0,scanTruncated=false;
 const maxVisitedEntries=5000;
 const maxMarkdownFiles=100;
 let iterator;
 try{iterator=root.entries();}
 catch(err){readIssues.push({path:'Selected folder',error:err});found.directoryFolders=folders;found.directoryReadIssues=readIssues;found.directoryScanTruncated=scanTruncated;return found;}
 try{
  for await(const [name,handle] of iterator){
   visited++;
   if(visited>maxVisitedEntries){scanTruncated=true;break;}
   if(visited%50===0){
    if(root===activeDirectoryHandle)$('status').textContent='Scanning selected folder · '+found.length+' Markdown files found';
    await new Promise(resolve=>setTimeout(resolve,0));
   }
   // Show immediate subfolders for navigation; do not recurse into them.
   if(handle.kind==='directory'){folders.push({name,handle});continue;}
   if(options.foldersOnly)continue;
   if(handle.kind!=='file'||!(/\.(md|markdown|txt)$/i.test(name)))continue;
   // Keep only lightweight metadata and the FileSystemFileHandle.
   // Read the actual file only after the user selects it.
   found.push({name,handle,kind:'file',webkitRelativePath:name});
   if(found.length>=maxMarkdownFiles){scanTruncated=true;break;}
  }
 }catch(err){if(readIssues.length<50)readIssues.push({path:'Selected folder',error:err});}
 found.directoryFolders=folders;
 found.directoryReadIssues=readIssues;
 found.directoryScanTruncated=scanTruncated;
 return found;
}
let githubLoadInProgress=false,githubLoadSequence=0;
function setSearchState(mode){
 const input=$('search'),button=$('searchButton'),clear=$('searchClear');
 if(mode==='loading'){
  input.disabled=true;button.disabled=true;clear.disabled=true;
  input.placeholder='Loading documents from GitHub...';
 }else if(mode==='ready'){
  input.disabled=false;button.disabled=false;clear.disabled=!input.value;
  input.placeholder='Search all documents...';
 }else if(mode==='empty'){
  input.disabled=true;button.disabled=true;clear.disabled=true;
  input.placeholder='No Markdown documents in this repository';
 }else{
  input.disabled=true;button.disabled=true;clear.disabled=true;
  input.placeholder='Connect GitHub to search documents...';
 }
}
async function loadGitHubDocuments(){
 searchSequence++;
 const requestId=++githubLoadSequence;
 const repository=window.UWGitHub?.state?.selectedRepository||null;
 const button=$('loadGitHubDocs');
 if(!window.UWGitHub?.state?.ready){
  setSearchState('disconnected');
  $('status').textContent='Connect GitHub and select a repository to search its Markdown documents.';
  $('viewer').innerHTML='<div class="empty"><div><strong>Connect GitHub to search documents.</strong><br>After connecting and selecting a repository, its Markdown documents will load automatically.</div></div>';
  return;
 }
 githubLoadInProgress=true;
 button.disabled=true;setSearchState('loading');$('status').textContent='Loading documents from the selected GitHub repository...';
 try{
  const result=await window.UWGitHub.listDocuments();
  if(requestId!==githubLoadSequence||repository!==(window.UWGitHub?.state?.selectedRepository||null))return;
  const entries=(result.entries||[]).filter(item=>item.type==='file'&&/\.(md|markdown|txt)$/i.test(item.name||item.path||''));
  docs=entries.map(item=>{
   const path=item.path;
   const name=item.name||path.split('/').pop();
   const file=new File([''],name,{type:'text/markdown',lastModified:Date.now()});
   Object.defineProperties(file,{
    githubPath:{value:path,configurable:true},
    githubSha:{value:item.sha||'',writable:true,configurable:true}
   });
   return file;
  });
  window.fileHandles=new WeakMap();activeDirectoryHandle=null;directoryStack=[];directoryFolders=[];
  const docsRoot=result.docsRoot||result.path||'docs';
  setSelectedFolder('');sortDocs();activeFile=null;activeHandle=null;lastText='';
  drawList();$('count').textContent=docs.length+'';
  setSearchState(docs.length?'ready':'empty');
  $('viewer').innerHTML=docs.length
   ?'<div class="empty"><div><strong>GitHub documents loaded.</strong><br>Select a document from the list to read it, or search its contents above.</div></div>'
   :'<div class="empty"><div><strong>No Markdown documents found.</strong><br>'+(result.folderExists===false?'No document folder exists yet. The docs/ folder will be created when you save your first document.':'The '+esc(docsRoot)+'/ folder exists, but no Markdown documents have been added yet.')+'</div></div>';
  $('status').textContent=docs.length
   ?'Loaded '+docs.length+' document(s) from '+(result.docsRoot||result.path||'docs')+' · '+window.UWGitHub.state.selectedRepository
    :'No Markdown documents found in '+docsRoot+' · '+window.UWGitHub.state.selectedRepository;
 }catch(error){
  if(requestId!==githubLoadSequence)return;
  setSearchState('disconnected');
  $('status').textContent='Could not load GitHub documents: '+error.message;
  $('viewer').innerHTML='<div class="empty"><div><strong>Could not load GitHub documents.</strong><br>'+esc(error.message)+'</div></div>';
 }finally{if(requestId===githubLoadSequence){githubLoadInProgress=false;button.disabled=false;}}
}
$('loadGitHubDocs').onclick=loadGitHubDocuments;
setSearchState('disconnected');
document.addEventListener('uw:github-state-changed',event=>{
 const state=event.detail||window.UWGitHub?.state;
 if(state?.ready)loadGitHubDocuments();
 else{
  searchSequence++;
  directoryLoadSequence++;
  githubLoadSequence++;
  githubLoadInProgress=false;
  documentLoadSequence++;
  docs=[];activeFile=null;activeHandle=null;lastText='';drawList();$('count').textContent='0';
  setSearchState('disconnected');
  $('status').textContent='Connect GitHub and select a repository to enable document search.';
  $('viewer').innerHTML='<div class="empty"><div><strong>Connect GitHub to search documents.</strong><br>Once connected and a repository is selected, documents will load automatically.</div></div>';
 }
});
document.addEventListener('uw:repository-changed',()=>{searchSequence++;directoryLoadSequence++;githubLoadSequence++;githubLoadInProgress=false;documentLoadSequence++;docs=[];activeFile=null;activeHandle=null;lastText='';directoryStack=[];directoryFolders=[];setSelectedFolder('');drawList();$('count').textContent='0';setSearchState('loading');$('viewer').innerHTML='<div class="empty">Loading documents from the newly selected repository...</div>';loadGitHubDocuments();});
$('editCancel').onclick=closeEditor;$('editSave').onclick=saveEditor;$('saveAs').onclick=saveDocumentAs;$('editOverlay').addEventListener('click',e=>{if(e.target===$('editOverlay'))closeEditor();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('editOverlay').classList.contains('hidden'))closeEditor();if((e.ctrlKey||e.metaKey)&&e.key==='s'&&!$('editOverlay').classList.contains('hidden')){e.preventDefault();saveEditor();}});
$('openFiles').onclick=async()=>{
 searchSequence++;directoryLoadSequence++;
 activeDirectoryHandle=null;directoryStack=[];directoryFolders=[];setSelectedFolder('');
 if(window.showOpenFilePicker){
  try{const handles=await window.showOpenFilePicker({multiple:true,types:[{description:'Markdown files',accept:{'text/markdown':['.md','.markdown'],'text/plain':['.txt']}}]});
   directoryLoadSequence++;
   docs=[];const pairs=[];for(const h of handles){const f=await h.getFile();docs.push(f);pairs.push([f,h]);}window.fileHandles=new WeakMap(pairs);sortDocs();activeFile=docs[0]||null;drawList();if(activeFile)showDoc(activeFile,window.fileHandles.get(activeFile));$('count').textContent=docs.length+'';
  }catch(e){if(e.name!=='AbortError')alert('Could not open file: '+e.message);}
 }else $('fileInput').click();
};
$('openFolder').onclick=async()=>{
 directoryLoadSequence++;
 if(window.showDirectoryPicker){
  const button=$('openFolder');button.disabled=true;
  try{
   const dir=await window.showDirectoryPicker({mode:'readwrite'});
   directoryStack=[{name:dir.name,handle:dir}];
   activeDirectoryHandle=dir;window.fileHandles=new WeakMap();
   $('status').textContent='Drive or starting folder selected · Loading first-level folders';
   await loadCurrentDirectory();
  }catch(e){if(e.name!=='AbortError')alert('Could not open the selected folder: '+e.message);}
  finally{button.disabled=false;}
 }else $('folderInput').click();
};
$('fileInput').onchange=e=>{activeDirectoryHandle=null;setSelectedFolder('');loadFiles(e.target.files);};$('folderInput').onchange=e=>{activeDirectoryHandle=null;const first=e.target.files?.[0];setSelectedFolder(first?.webkitRelativePath?.split('/')[0]||'');loadFiles(e.target.files,{topLevelOnly:true});};
$('refreshPage').onclick=async()=>{
 if(!activeFile){$('status').textContent='There is no document to refresh.';return;}
 const handle=activeHandle||window.fileHandles?.get(activeFile)||null;
 if(!handle){$('status').textContent='A file opened in read-only mode cannot be refreshed from its source. Reopen it using Open Folder or a file handle.';return;}
 try{const fresh=await handle.getFile();const old=activeFile,index=docs.indexOf(old);if(index>=0)docs[index]=fresh;window.fileHandles ||= new WeakMap();window.fileHandles.set(fresh,handle);activeFile=fresh;activeHandle=handle;await showDoc(fresh,handle);$('status').textContent=fileLabel(fresh)+' · Refresh complete';}
 catch(err){$('status').textContent='Page refresh failed: '+err.message;}
};
$('refreshFolder').onclick=async()=>{
 searchSequence++;
 if(!activeDirectoryHandle){$('status').textContent='No folder handle is available. Please select the folder again using Open Folder.';return;}
 try{
  const requestId=++directoryLoadSequence;
  const root=activeDirectoryHandle;
  const oldLabel=activeFile?fileLabel(activeFile):null;
  const items=await walkDirectory(root);
  if(requestId!==directoryLoadSequence||root!==activeDirectoryHandle)return;
  directoryFolders=items.directoryFolders||[];
  directoryReadIssues=items.directoryReadIssues||[];
  directoryScanTruncated=Boolean(items.directoryScanTruncated);
  renderFolderNavigation();
  const freshDocs=items,freshHandles=new WeakMap();
  docs=freshDocs;window.fileHandles=freshHandles;sortDocs();
  activeFile=docs.find(f=>fileLabel(f)===oldLabel)||docs[0]||null;drawList();
  if(activeFile)await showDoc(activeFile,entryHandle(activeFile));else $('viewer').innerHTML='<div class="empty">No Markdown files were found in the selected folder.</div>';
  if(requestId!==directoryLoadSequence||root!==activeDirectoryHandle)return;
  $('count').textContent=docs.length+'';
  $('status').textContent='Folder list refreshed · '+docs.length+(directoryScanTruncated?' · Scan limit reached (100 files)':'')+(directoryReadIssues.length?` · inaccessible item(s) ${directoryReadIssues.length} skipped`:'');
 }catch(err){$('status').textContent='Folder refresh failed: '+err.message;}
};
$('sortMode').onchange=e=>{sortMode=e.target.value;sortDocs();drawList();};
$('searchButton').onclick=runSearch;
$('search').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();runSearch();}});
$('searchClear').onclick=()=>{searchSequence++;searchResultSequence++;$('search').value='';closeSearchDropdown();$('search').focus();if(activeFile)showDoc(activeFile,activeHandle);};
$('search').oninput=()=>{searchSequence++;searchResultSequence++;closeSearchDropdown();$('searchButton').disabled=!docs.length;$('searchClear').disabled=!$('search').value;};
document.addEventListener('keydown',e=>{if(e.altKey&&e.key==='ArrowLeft'&&activeFile){const i=docs.indexOf(activeFile);if(i>0)showDoc(docs[i-1]);}if(e.altKey&&e.key==='ArrowRight'&&activeFile){const i=docs.indexOf(activeFile);if(i>=0&&i<docs.length-1)showDoc(docs[i+1]);}});
