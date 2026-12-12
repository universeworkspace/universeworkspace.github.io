(function(){
 const params=new URLSearchParams(location.search);
 const locale=(params.get('lang')==='ko'||location.pathname==='/ko'||location.pathname.startsWith('/ko/'))?'ko':'en';
 const dictionaryUrl='/assets/i18n/'+locale+'.json';
 const excluded='.edit-source,.search-result-excerpt';
 function isExcluded(node){const el=node.nodeType===1?node:node.parentElement;if(!el)return false;if(el.closest('.edit-source,.search-result-excerpt'))return true;const doc=el.closest('.doc');return !!doc&&!el.closest('.md-edit-trigger');}
 function translateText(value,map){
  const trimmed=value.trim();
  if(!trimmed)return value;
  if(Object.prototype.hasOwnProperty.call(map,trimmed))return value.replace(trimmed,map[trimmed]);
  const prefixes=Object.keys(map).filter(k=>k.endsWith(' · ')||k.endsWith(': ')).sort((a,b)=>b.length-a.length);
  for(const prefix of prefixes)if(trimmed.startsWith(prefix))return value.replace(trimmed,map[prefix]+trimmed.slice(prefix.length));
  if(/^\d+ matching documents?$/.test(trimmed))return trimmed.replace(/^(\d+) matching documents?$/,(_,n)=>n+'개 문서 일치');
  if(/^\d+ document\(s\) matched your search\\.$/.test(trimmed))return trimmed.replace(/^(\d+) document\(s\) matched your search\\.$/,(_,n)=>n+'개 문서에서 검색어가 발견되었습니다.');
  const suffixes=[[' · Editable',' · 편집 가능'],[' · Read-only (Save downloads a copy)',' · 읽기 전용 (저장하면 사본 다운로드)'],[' · Refresh complete',' · 새로 고침 완료']];
  for(const [from,to] of suffixes)if(trimmed.endsWith(from))return value.replace(trimmed,trimmed.slice(0,-from.length)+to);
  const folder=trimmed.match(/^Folder list refreshed · (\d+)$/);
  if(folder)return '폴더 목록 새로 고침 완료 · '+folder[1];
  return value;
 }
 function apply(root,map){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
  for(const node of nodes){
   if(isExcluded(node))continue;
   const translated=translateText(node.nodeValue,map);
   if(translated!==node.nodeValue)node.nodeValue=translated;
  }
  if(root.nodeType===1){
   const elements=[root,...root.querySelectorAll('*')];
   for(const el of elements){
    if(isExcluded(el))continue;
    for(const attr of ['title','placeholder','aria-label','aria-roledescription']){
     if(el.hasAttribute(attr))el.setAttribute(attr,translateText(el.getAttribute(attr),map));
    }
   }
  }
 }
 fetch(dictionaryUrl,{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('Translation file unavailable');return r.json();}).then(data=>{
  const map=data.translations||{};
  document.documentElement.lang=locale;
  document.title=locale==='ko'?'Markdown Workspace v1.10':'Markdown Workspace v1.10';
  apply(document.body,map);
  const languageLink=document.querySelector('.language-link');
  if(languageLink){
   const target=new URL(location.href);
   if(locale==='ko')target.searchParams.delete('lang');else target.searchParams.set('lang','ko');
   languageLink.href=target.pathname+target.search+target.hash;
   languageLink.textContent=locale==='ko'?'English':'Korean';
  }
  const introductionLink=document.querySelector('.introduction-link');
  if(introductionLink)introductionLink.href=locale==='ko'?'/ko/introduction/':'/introduction/';
  document.querySelectorAll('a[href]').forEach(link=>{
   if(link.classList.contains('language-link')||link.classList.contains('introduction-link'))return;
   const href=link.getAttribute('href');
   if(!href||href.startsWith('#')||/^(?:[a-z]+:|\\/\\/)/i.test(href))return;
   const target=new URL(href,location.origin);
   if(target.origin!==location.origin)return;
   if(locale==='ko')target.searchParams.set('lang','ko');else target.searchParams.delete('lang');
   link.href=target.pathname+target.search+target.hash;
  });
  if(locale==='ko'&&location.pathname==='/'&&params.get('lang')==='ko')history.replaceState(null,'','/ko/');
  const observer=new MutationObserver(records=>{
   for(const record of records){
    if(record.type==='characterData'){
     if(!isExcluded(record.target)){
      const translated=translateText(record.target.nodeValue,map);
      if(translated!==record.target.nodeValue)record.target.nodeValue=translated;
     }
    }else for(const node of record.addedNodes)if(node.nodeType===Node.ELEMENT_NODE||node.nodeType===Node.TEXT_NODE){
     if(node.nodeType===Node.TEXT_NODE){if(!isExcluded(node)){const translated=translateText(node.nodeValue,map);if(translated!==node.nodeValue)node.nodeValue=translated;}}
     else apply(node,map);
    }
   }
  });
  observer.observe(document.body,{subtree:true,childList:true,characterData:true});
 }).catch(error=>console.error('Workspace localization failed:',error));
})();