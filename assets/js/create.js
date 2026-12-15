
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
 // 열 구분선 사이에 최소 두 칸의 공백이 있어야 고정폭 표로 판단한다.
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
 // Pandoc simple-table 형태: 상단 경계선, 한 줄 이상의 헤더,
 // 여러 열 구분선이 있는 헤더 하단 경계선 순서로 구성된다.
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

function renderMermaid(root){
 const nodes=[...root.querySelectorAll('.mermaid')].filter(node=>!node.dataset.rendered);
 if(!nodes.length||!window.mermaid)return;
 nodes.forEach(node=>node.dataset.rendered='pending');
 window.mermaid.run({nodes}).then(()=>nodes.forEach(node=>node.dataset.rendered='true')).catch(error=>{
  nodes.forEach(node=>{node.dataset.rendered='error';node.classList.add('mermaid-error');});
  console.error('Mermaid rendering failed:',error);
 });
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
  if(/^```|^~~~/.test(l)){let fence=l.slice(0,3),lang=l.slice(3).trim().toLowerCase();i++;let code=[];while(i<lines.length&&!lines[i].startsWith(fence)){code.push(lines[i++])}if(i<lines.length)i++;const source=code.join('\n');const block=lang==='mermaid'?`<div class="mermaid">${esc(source)}</div>`:`<pre><code class="language-${esc(lang)}">${esc(source)}</code></pre>`;add(block,first,Math.max(first,i-1));continue}
  const admonition=l.match(/^!!!\s+([\w-]+)(?:\s+"([^"]*)")?\s*$/);
  if(admonition){
   const type=admonition[1].toLowerCase(),title=admonition[2]||type.replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
   i++;let body=[];
   while(i<lines.length){
    if(!lines[i].trim()){body.push('');i++;continue}
    if(/^\s{4,}|^\t/.test(lines[i])){body.push(lines[i].replace(/^(?: {4}|\t)/,''));i++;continue}
    break;
   }
   while(body.length&&!body[body.length-1].trim())body.pop();
   const content=body.length?renderMarkdown(body.join('\n')):'';
   add(`<section class="admonition ${esc(type)}"><div class="admonition-title">${inline(title)}</div>${content}</section>`,first,Math.max(first,i-1));continue;
  }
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

if(window.mermaid){mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'default'});}
const $=id=>document.getElementById(id);let dirty=false;
const draftStoragePrefix='markdownWorkspace.createDraft.v1';
let activeDraftStorageKey=null;
let draftInitialized=false;
function getDraftStorageKey(owner){
 return draftStoragePrefix+'.'+(owner||'local');
}
function persistDraft(){
 const key=activeDraftStorageKey||getDraftStorageKey('local');
 const draft={filename:$('filename').value,source:$('source').value,updatedAt:new Date().toISOString()};
 try{
  localStorage.setItem(key,JSON.stringify(draft));
 }catch(error){
  try{sessionStorage.setItem(key,JSON.stringify(draft));}catch(ignore){}
 }
}
function restoreDraft(){
 const key=activeDraftStorageKey||getDraftStorageKey('local');
 let raw=null;
 try{raw=localStorage.getItem(key);}catch(error){}
 if(!raw){try{raw=sessionStorage.getItem(key);}catch(error){}}
 if(!raw)return;
 try{
  const draft=JSON.parse(raw);
  if(typeof draft.source!=='string')return;
  $('filename').value=draft.filename||makeUntitledFilename();
  $('source').value=draft.source;
  if(draft.source){
   $('preview').innerHTML=renderMarkdown(draft.source);
   renderMermaid($('preview'));
   dirty=true;
   $('status').textContent='Your previous draft for this GitHub account has been restored. It has not been saved yet.';
  }
 }catch(error){console.warn('Could not restore the current account draft.',error);}
}
function clearDraft(){
 const key=activeDraftStorageKey||getDraftStorageKey('local');
 try{localStorage.removeItem(key);}catch(error){}
 try{sessionStorage.removeItem(key);}catch(error){}
}
function initializeDraftForCurrentAccount(){
 const user=window.UWGitHub?.state?.user||null;
 const owner=user?.login?String(user.login).toLowerCase():'local';
 const nextKey=getDraftStorageKey(owner);
 if(draftInitialized&&nextKey===activeDraftStorageKey)return;
 const accountChanged=draftInitialized&&nextKey!==activeDraftStorageKey;
 if(draftInitialized&&activeDraftStorageKey&&dirty){
  // Preserve unsaved work under the account that created it before switching.
  persistDraft();
 }
 activeDraftStorageKey=nextKey;
 draftInitialized=true;
 if(!accountChanged&&dirty&&$('source').value.trim()){
  // If typing began before authentication finished, keep it under the
  // account that has just been confirmed instead of overwriting it.
  persistDraft();
  return;
 }
 if(accountChanged){
  $('filename').value=makeUntitledFilename();
  $('source').value='';
  $('preview').innerHTML='<div class="empty workspace-ui">Your document preview will appear here.</div>';
  dirty=false;
 }
 restoreDraft();
}
function update(){const value=$('source').value;$('preview').innerHTML=value.trim()?renderMarkdown(value):'<div class="empty workspace-ui">Your document preview will appear here.</div>';renderMermaid($('preview'));dirty=true;persistDraft();$('status').textContent='You have unsaved changes.';}
$('source').addEventListener('input',update);
$('insertImage')?.addEventListener('click',()=>{
 const picker=$('imageFile');
 if(!window.UWGitHub?.state?.ready){$('status').textContent='Connect GitHub and select a repository before uploading images.';return;}
 picker?.click();
});
$('imageFile')?.addEventListener('change',async event=>{
 const file=event.target.files?.[0]; event.target.value=''; if(!file)return;
 if(!['image/png','image/jpeg','image/gif','image/webp'].includes(file.type)){$('status').textContent='Choose a PNG, JPEG, GIF, or WebP image.';return;}
 if(file.size>5*1024*1024){$('status').textContent='Images must be smaller than 5 MB.';return;}
 const button=$('insertImage'); if(button)button.disabled=true; $('status').textContent='Uploading image to GitHub…';
 try{
  const result=await window.UWGitHub.uploadImage(file);
  const alt=(file.name.replace(/\.[^.]+$/,'').replace(/[\[\]\r\n]/g,' ').trim()||'Image');
  const markdown='!['+alt+']('+result.markdownPath+')';
  const editor=$('source'); const start=editor.selectionStart,end=editor.selectionEnd;
  editor.setRangeText(markdown,start,end,'end'); editor.focus(); update();
  $('status').textContent='Image uploaded and Markdown inserted. Save the document to keep the reference.';
 }catch(error){$('status').textContent='Image upload failed: '+error.message;}
 finally{if(button)button.disabled=false;}
});

document.querySelectorAll('.markdown-toolbar button').forEach(button=>button.addEventListener('click',()=>{const e=$('source');let before=button.dataset.before||'',after=button.dataset.after||'';if(before==='\u007f'){before='~~~\n';after='\n~~~';}const start=e.selectionStart,end=e.selectionEnd,selected=e.value.slice(start,end)||'text';e.setRangeText(before+selected+after,start,end,'select');e.focus();e.setSelectionRange(start+before.length,start+before.length+selected.length);update();}));
function makeUntitledFilename(date=new Date()){
 const pad=value=>String(value).padStart(2,'0');
 const stamp=date.getFullYear()+pad(date.getMonth()+1)+pad(date.getDate())+'_'+pad(date.getHours())+pad(date.getMinutes());
 return 'Untitled_'+stamp+'.md';
}
function filename(){let n=$('filename').value.trim()||makeUntitledFilename();if(!/\.(md|markdown|txt)$/i.test(n))n+='.md';return n;}
let selectedGitHubPath=null,selectedGitHubRepository=null,openDocumentSequence=0,documentListSequence=0,documentRoot='docs',selectedFolderPath='docs',documentFolderExists=false,hasMarkdownDocuments=false;
async function refreshExistingDocuments(){
 const requestId=++documentListSequence;
 const repository=window.UWGitHub?.state?.selectedRepository||null;
 const select=$('existingDocument'); if(!select)return;
 select.innerHTML='<option value="">Choose a document from GitHub…</option>';
 $('documentMode').textContent='Loading documents from GitHub…';
 if(!window.UWGitHub?.state?.ready){$('documentMode').textContent='Connect GitHub to open existing documents.';return;}
 try{const result=await window.UWGitHub.listDocuments();
  documentRoot=result.docsRoot||result.path||'docs';
  if(!selectedGitHubPath&&selectedFolderPath==='docs')selectedFolderPath=documentRoot;
  documentFolderExists=result.folderExists!==false;
  hasMarkdownDocuments=result.hasMarkdownDocuments===true;
  if(requestId!==documentListSequence||repository!==(window.UWGitHub?.state?.selectedRepository||null))return;
  (result.entries||[]).filter(x=>x.type==='file'&&/\.(md|markdown|txt)$/i.test(x.name||x.path||'')).forEach(item=>{const option=document.createElement('option');option.value=item.path;option.textContent=item.path;select.appendChild(option);});
  renderFolderTree(result.folders||[],result.entries||[]);
  const documentCount=select.options.length-1;
  $('documentMode').textContent=documentCount
   ?documentCount+' GitHub document(s) available · Select one to edit, or start a new document.'
   :(!documentFolderExists
    ?'No document folder exists yet. The docs/ folder will be created when you save your first document.'
    :'The '+documentRoot+'/ folder exists, but no Markdown documents have been added yet.');
 }catch(error){if(requestId===documentListSequence)$('documentMode').textContent='Could not load GitHub documents: '+error.message;}
}
function renderFolderTree(folders,entries){
 const host=$('folderTree');if(!host)return;host.replaceChildren();
 const root={path:documentRoot,folders:new Map(),documents:[],count:0};
 const nodes=new Map([[documentRoot,root]]);
 (folders||[]).forEach(folder=>{
  const path=String(folder.path||'').replace(/\/$/,'');
  if(!path)return;
  nodes.set(path,{path,folders:new Map(),documents:[],count:0});
 });
 // Build the folder hierarchy using the full repository paths.
 [...nodes.values()].filter(node=>node!==root).sort((a,b)=>a.path.split('/').length-b.path.split('/').length).forEach(node=>{
  const parentPath=node.path.slice(0,node.path.lastIndexOf('/'))||documentRoot;
  const parent=nodes.get(parentPath)||root;
  parent.folders.set(node.path,node);
 });
 const documents=(entries||[]).filter(item=>item.type==='file'&&/\.(md|markdown|txt)$/i.test(item.name||item.path||''));
 documents.forEach(item=>{
  const path=String(item.path||'');
  const parentPath=path.slice(0,path.lastIndexOf('/'))||documentRoot;
  const parent=nodes.get(parentPath)||root;
  parent.documents.push(item);
  // Count documents from the actual returned document paths, not server-side
  // folder counters. Include documents in every ancestor folder.
  let ancestor=parent;
  while(ancestor){
   ancestor.count++;
   if(ancestor.path===documentRoot)break;
   const parentPath=ancestor.path.slice(0,ancestor.path.lastIndexOf('/'))||documentRoot;
   ancestor=nodes.get(parentPath)||null;
  }
 });
 const makeRow=(path,label,depth,type,item=null,isRoot=false,count=0)=>{
  const row=document.createElement('div');
  row.className='create-folder-row'+(isRoot?' create-folder-root':type==='folder'?' create-folder-child':' create-document-child');
  row.dataset.path=path;row.style.paddingLeft=(8+depth*20)+'px';
  const select=document.createElement('button');select.type='button';
  select.className=type==='folder'?'folder-select':'document-select';
  select.setAttribute('aria-pressed',String(type==='folder'&&selectedFolderPath===path||type==='file'&&selectedGitHubPath===path));
  const icon=type==='folder'?'📁':'📄';
  const suffix=type==='folder'?'<span class="folder-count">'+count+' document'+(count===1?'':'s')+'</span>':'';
  select.innerHTML='<span class="'+(type==='folder'?'folder-symbol':'document-symbol')+'" aria-hidden="true">'+icon+'</span><span class="'+(type==='folder'?'folder-path':'document-path')+'">'+escapeFolderText(label)+'</span>'+suffix;
  if(type==='folder')select.addEventListener('click',()=>selectFolder(path));
  else select.addEventListener('click',()=>{if($('existingDocument'))$('existingDocument').value=path;openExistingDocument(path);});
  row.appendChild(select);
  if(type==='folder'){
   const protectedFolder=isRoot||path===documentRoot+'/stylesheets'||path===documentRoot+'/content';
   if(!protectedFolder&&count===0){
    const remove=document.createElement('button');remove.type='button';remove.className='folder-delete';
    remove.textContent='Delete';remove.title='Delete empty folder '+path;remove.setAttribute('aria-label','Delete empty folder '+path);
    remove.addEventListener('click',event=>{event.stopPropagation();deleteFolderFromTree(path,remove);});
    row.appendChild(remove);
   }
  }else if(type==='file'){
   const remove=document.createElement('button');remove.type='button';remove.className='folder-delete document-delete';
   remove.textContent='Delete';remove.title='Delete document '+path;remove.setAttribute('aria-label','Delete document '+path);
   remove.addEventListener('click',event=>{event.stopPropagation();deleteDocumentFromTree(path,remove);});
   row.appendChild(remove);
  }
  host.appendChild(row);
 };
 const renderNode=(node,depth,isRoot=false)=>{
  makeRow(node.path,isRoot?documentRoot+'/':node.path+'/',depth,'folder',null,isRoot,node.count);
  [...node.folders.values()].sort((a,b)=>a.path.localeCompare(b.path)).forEach(child=>renderNode(child,depth+1,false));
  node.documents.sort((a,b)=>String(a.name||a.path).localeCompare(String(b.name||b.path))).forEach(item=>{
   const path=String(item.path||'');
   makeRow(path,item.name||path.split('/').pop(),depth+1,'file',item,false,0);
  });
 };
 renderNode(root,0,true);
}
async function deleteDocumentFromTree(path,button){
 if(!window.UWGitHub?.state?.ready){$('status').textContent='Connect GitHub before deleting a document.';return;}
 const isOpen=selectedGitHubPath===path;
 const message='Permanently delete this Markdown document from GitHub?\\n\\n'+path+(isOpen&&dirty?'\\n\\nUnsaved changes in the editor will also be discarded.':'');
 if(!confirm(message))return;
 button.disabled=true;
 try{
  await window.UWGitHub.deleteDocument(path);
  if(isOpen){
   selectedGitHubPath=null;selectedGitHubRepository=null;
   $('filename').readOnly=false;$('filename').value=makeUntitledFilename();
   $('source').value='';$('preview').innerHTML='<div class="empty workspace-ui">Your document preview will appear here.</div>';
   dirty=false;clearDraft();
   if($('existingDocument'))$('existingDocument').value='';
   $('documentMode').textContent='New document · Save location: '+selectedFolderPath+'/';
  }
  await refreshExistingDocuments();
  $('status').textContent='Document deleted · '+path;
 }catch(error){$('status').textContent='Could not delete document: '+error.message;}
 finally{button.disabled=false;}
}
async function deleteFolderFromTree(path,button){
 if(!window.UWGitHub?.state?.ready){$('status').textContent='Connect GitHub before deleting a folder.';return;}
 if(!confirm('Delete the folder "'+path+'"? Only physically empty folders can be deleted.'))return;
 button.disabled=true;
 try{
  await window.UWGitHub.deleteFolder(path);
  if(selectedFolderPath===path||selectedFolderPath.startsWith(path+'/'))selectedFolderPath=documentRoot;
  await refreshExistingDocuments();
  $('status').textContent='Folder deleted · '+path;
 }catch(error){$('status').textContent='Could not delete folder: '+error.message;}
 finally{button.disabled=false;}
}
function escapeFolderText(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function selectFolder(path){
 if(selectedGitHubPath){$('status').textContent='Choose New document before changing the save folder.';return;}
 selectedFolderPath=path||documentRoot;
 $('documentMode').textContent='New document · Save location: '+selectedFolderPath+'/';
 $('status').textContent='New documents will be saved in '+selectedFolderPath+'/';
 $('folderTree')?.querySelectorAll('.create-folder-row').forEach(row=>row.setAttribute('aria-pressed',String(row.dataset.path===selectedFolderPath)));
}
async function createFolderFromPrompt(){
 if(!window.UWGitHub?.state?.ready){$('status').textContent='Connect GitHub and select a repository first.';return;}
 const name=prompt('New folder name inside '+selectedFolderPath+'/');
 if(name===null)return;const clean=name.trim();
 if(!clean||/[\\/]/.test(clean)||clean==='.'||clean==='..'||clean.startsWith('.')){$('status').textContent='Enter a valid folder name without slashes.';return;}
 const button=$('newFolder');if(button)button.disabled=true;
 try{const result=await window.UWGitHub.createFolder(selectedFolderPath+'/'+clean);selectedFolderPath=result.path;await refreshExistingDocuments();$('status').textContent='Folder created · '+result.path;$('documentMode').textContent='New document · Save location: '+selectedFolderPath+'/';}
 catch(error){$('status').textContent='Could not create folder: '+error.message;}
 finally{if(button)button.disabled=false;}
}
async function openExistingDocument(path){
 const requestId=++openDocumentSequence;
 const repository=window.UWGitHub?.state?.selectedRepository||null;
 if(!path){
  if(dirty&&!confirm('You have unsaved changes. Leave this document and start a new one?')){
   if($('existingDocument'))$('existingDocument').value=selectedGitHubPath||'';
   return;
  }
  selectedGitHubPath=null;selectedGitHubRepository=null;$('filename').readOnly=false;$('documentMode').textContent='New document · Save location: '+selectedFolderPath+'/';return;
 }
 if(dirty&&path!==selectedGitHubPath&&!confirm('You have unsaved changes. Discard them and open the selected document?')){
  if($('existingDocument'))$('existingDocument').value=selectedGitHubPath||'';
  return;
 }
 try{$('status').textContent='Loading document from GitHub…';const data=await window.UWGitHub.readDocument(path);
  if(requestId!==openDocumentSequence||repository!==(window.UWGitHub?.state?.selectedRepository||null))return;
  selectedGitHubPath=data.path;selectedGitHubRepository=window.UWGitHub.state.selectedRepository;$('filename').value=data.name||path.split('/').pop();selectedFolderPath=path.slice(0,path.lastIndexOf('/'))||documentRoot;$('filename').readOnly=true;$('source').value=data.content||'';
  $('preview').innerHTML=renderMarkdown($('source').value);renderMermaid($('preview'));dirty=false;clearDraft();
  $('documentMode').textContent='Editing existing GitHub document · '+data.path;
  $('status').textContent='Loaded from GitHub. Changes will update this document when you press Save.';
 }catch(error){if(requestId===openDocumentSequence)$('status').textContent='Could not open document: '+error.message;}
}
let saveInProgress=false;
function normalizeMarkdownSpacing(markdown){
 const lines=String(markdown).replace(/\r\n?/g,'\n').split('\n');
 const output=[];
 let fence=null;
 let blankPending=false;
 for(const line of lines){
  const fenceMatch=line.match(/^ {0,3}(`{3,}|~{3,})/);
  if(fence){
   output.push(line);
   if(fenceMatch&&fenceMatch[1][0]===fence.char&&fenceMatch[1].length>=fence.length&&fenceMatch[1].slice(fenceMatch[1].length).trim()==='')fence=null;
   continue;
  }
  if(fenceMatch){
   if(blankPending&&output.length)output.push('');
   blankPending=false;
   output.push(line);
   fence={char:fenceMatch[1][0],length:fenceMatch[1].length};
   continue;
  }
  if(line.trim()===''){
   blankPending=true;
   continue;
  }
  if(blankPending&&output.length)output.push('');
  blankPending=false;
  output.push(line);
 }
 while(output.length&&output[0]==='')output.shift();
 while(output.length&&output[output.length-1]==='')output.pop();
 return output.join('\n');
}
async function save(){
 if(saveInProgress)return;
 saveInProgress=true;
 const saveButton=$('save'),saveAsButton=$('saveAs');
 if(saveButton)saveButton.disabled=true;
 if(saveAsButton)saveAsButton.disabled=true;
 const name=filename();let content=$('source').value;$('filename').value=name;
 try{
  if(!content.trim()){
   const status=$('status');
   status.textContent='Please enter some content before saving the document.';
   status.classList.add('create-status-error');
   if(status._errorColorTimer)clearTimeout(status._errorColorTimer);
   status._errorColorTimer=setTimeout(()=>status.classList.remove('create-status-error'),4000);
   $('source').focus();
   return false;
  }
  // Normalize repeated blank lines only when Save is pressed.
  content=normalizeMarkdownSpacing(content);
  $('source').value=content;
  $('preview').innerHTML=content?renderMarkdown(content):'<div class="empty workspace-ui">Your document preview will appear here.</div>';
  renderMermaid($('preview'));
  if(window.UWGitHub?.state?.ready){
   if(/[\\/\\\\]/.test(name))throw new Error('Enter a file name only; choose its destination in Document folders.');
   const path=selectedGitHubPath||(selectedFolderPath+'/'+name);
   if(selectedGitHubPath&&name!==selectedGitHubPath.split('/').pop())throw new Error('The selected document name was changed. Restore its original name; rename is not available yet.');
   if(!selectedGitHubPath&&$('existingDocument')&&Array.from($('existingDocument').options).some(option=>option.value===path))throw new Error('A document with this name already exists. Select it from the document list to update it, or choose a different name.');
   $('status').textContent='Saving to GitHub…';
   await window.UWGitHub.saveDocument(path,content,(selectedGitHubPath?'Update ':'Create ')+path);
   selectedGitHubPath=path;selectedGitHubRepository=window.UWGitHub.state.selectedRepository;
   const contentUnchanged=$('source').value===content;
   dirty=!contentUnchanged;
   if(contentUnchanged)clearDraft();else persistDraft();
   $('documentMode').textContent='Editing GitHub document · '+path;
   $('status').textContent=contentUnchanged?'Saved to GitHub · '+path:'Saved the submitted version · Newer edits remain unsaved.';
   if($('existingDocument')){let option=Array.from($('existingDocument').options).find(o=>o.value===path);if(!option){option=document.createElement('option');option.value=path;option.textContent=path;$('existingDocument').appendChild(option);} $('existingDocument').value=path;}
   // Refresh folder counts and the document list immediately after a successful GitHub save.
   await refreshExistingDocuments();
   if($('existingDocument'))$('existingDocument').value=path;
   return true;
  }
  if(window.showSaveFilePicker){const handle=await window.showSaveFilePicker({suggestedName:name,types:[{description:'Markdown document',accept:{'text/markdown':['.md','.markdown'],'text/plain':['.txt']}}]});const w=await handle.createWritable();await w.write(content);await w.close();}
  else{const blob=new Blob([content],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  dirty=false;clearDraft();$('status').textContent='Saved locally.';
  return true;
 }catch(err){if(err.name!=='AbortError')$('status').textContent='Could not save: '+err.message;return false;}
 finally{saveInProgress=false;if(saveButton)saveButton.disabled=false;if(saveAsButton)saveAsButton.disabled=false;}
}
$('filename').value=makeUntitledFilename();
$('filename').addEventListener('input',persistDraft);
document.querySelectorAll('.workspace-nav a').forEach(link=>link.addEventListener('click',persistDraft));
window.addEventListener('beforeunload',()=>{if(dirty)persistDraft();});
$('save').onclick=save;$('clear').onclick=()=>{openDocumentSequence++;if(dirty&&!confirm('You have unsaved changes. Start a new document anyway?'))return;selectedGitHubPath=null;selectedGitHubRepository=null;$('filename').readOnly=false;if($('existingDocument'))$('existingDocument').value='';clearDraft();$('filename').value=makeUntitledFilename();$('source').value='';$('preview').innerHTML='<div class="empty workspace-ui">Your document preview will appear here.</div>';$('documentMode').textContent='New document · Save location: '+selectedFolderPath+'/';$('status').textContent='Start writing a new document in '+selectedFolderPath+'/.';dirty=false;};
$('existingDocument')?.addEventListener('change',()=>openExistingDocument($('existingDocument').value));
$('saveAs')?.addEventListener('click',async()=>{
 const current=$('filename').value.trim();
 const proposed=prompt('Save a separate copy as a new filename:',current);
 if(proposed===null)return;
 const next=proposed.trim();
 if(!next||next===current){$('status').textContent='Enter a different filename for Save As.';return;}
 const previous={path:selectedGitHubPath,repository:selectedGitHubRepository,filename:$('filename').value,readOnly:$('filename').readOnly,documentValue:$('existingDocument')?.value||''};
 selectedGitHubPath=null;
 selectedGitHubRepository=null;
 $('filename').readOnly=false;
 $('existingDocument').value='';
 $('filename').value=next;
 const saved=await save();
 if(!saved){
  selectedGitHubPath=previous.path;
  selectedGitHubRepository=previous.repository;
  $('filename').value=previous.filename;
  $('filename').readOnly=previous.readOnly;
  $('existingDocument').value=previous.documentValue;
 }
});
$('refreshDocuments')?.addEventListener('click',refreshExistingDocuments);
$('refreshFolders')?.addEventListener('click',async()=>{
 const button=$('refreshFolders');if(button)button.disabled=true;
 try{await refreshExistingDocuments();$('status').textContent='Document folders refreshed.';}
 finally{if(button)button.disabled=false;}
});
$('newFolder')?.addEventListener('click',createFolderFromPrompt);
function detachDocumentFromPreviousRepository(){
 if(!selectedGitHubPath)return;
 selectedGitHubPath=null;
 selectedGitHubRepository=null;
 $('filename').readOnly=false;
 if($('existingDocument'))$('existingDocument').value='';
 dirty=true;
 persistDraft();
 $('documentMode').textContent='Repository changed · Current content is no longer linked to the previous document.';
 $('status').textContent='Your current content is preserved. Save will create a new document in the selected repository.';
}
document.addEventListener('uw:github-state-changed',()=>{
 initializeDraftForCurrentAccount();
 openDocumentSequence++;
 const activeRepository=window.UWGitHub?.state?.selectedRepository||null;
 if(selectedGitHubPath&&(!window.UWGitHub?.state?.ready||activeRepository!==selectedGitHubRepository))detachDocumentFromPreviousRepository();
 refreshExistingDocuments();
});
document.addEventListener('uw:repository-changed',()=>{
 openDocumentSequence++;
 detachDocumentFromPreviousRepository();
 refreshExistingDocuments();
});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refreshExistingDocuments);else refreshExistingDocuments();document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save();}});
