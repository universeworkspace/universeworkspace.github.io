(function(){
 const params=new URLSearchParams(location.search);
 const locale=(params.get('lang')==='ko'||location.pathname==='/ko/'||location.pathname==='/ko/index.html')?'ko':'en';
 const dictionaryUrl='/assets/i18n/'+locale+'.json';
 const excluded='.doc,.edit-source,.search-result-excerpt';
 function translateText(value,map){
  const trimmed=value.trim();
  if(!trimmed)return value;
  if(Object.prototype.hasOwnProperty.call(map,trimmed))return value.replace(trimmed,map[trimmed]);
  const prefixes=Object.keys(map).filter(k=>k.endsWith(' · ')||k.endsWith(': ')).sort((a,b)=>b.length-a.length);
  for(const prefix of prefixes)if(trimmed.startsWith(prefix))return value.replace(trimmed,map[prefix]+trimmed.slice(prefix.length));
  return value;
 }
 function apply(root,map){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
  for(const node of nodes){
   if(node.parentElement?.closest(excluded))continue;
   node.nodeValue=translateText(node.nodeValue,map);
  }
  if(root.nodeType===1){
   const elements=[root,...root.querySelectorAll('*')];
   for(const el of elements){
    if(el.closest(excluded))continue;
    for(const attr of ['title','placeholder','aria-label','aria-roledescription']){
     if(el.hasAttribute(attr))el.setAttribute(attr,translateText(el.getAttribute(attr),map));
    }
   }
  }
 }
 fetch(dictionaryUrl,{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('Translation file unavailable');return r.json();}).then(data=>{
  const map=data.translations||{};
  document.documentElement.lang=locale;
  document.title='Markdown Workspace v1.10';
  apply(document.body,map);
  const languageLink=document.querySelector('.language-link');
  if(languageLink){languageLink.href=locale==='ko'?'/':'/?lang=ko';languageLink.textContent=locale==='ko'?'English':'Korean';}
  if(locale==='ko'&&location.pathname!=='/ko/'){
   history.replaceState(null,'','/ko/');
  }
  const observer=new MutationObserver(records=>{
   for(const record of records){
    if(record.type==='characterData'){
     if(!record.target.parentElement?.closest(excluded))record.target.nodeValue=translateText(record.target.nodeValue,map);
    }else for(const node of record.addedNodes)if(node.nodeType===Node.ELEMENT_NODE||node.nodeType===Node.TEXT_NODE){
     if(node.nodeType===Node.TEXT_NODE){if(!node.parentElement?.closest(excluded))node.nodeValue=translateText(node.nodeValue,map);}
     else apply(node,map);
    }
   }
  });
  observer.observe(document.body,{subtree:true,childList:true,characterData:true});
 }).catch(error=>console.error('Workspace localization failed:',error));
})();