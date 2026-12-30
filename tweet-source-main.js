/* Read X posts in the current page. Session headers remain inside this
 * MAIN-world closure; only normalized post data crosses into the popup. */
(() => {
  'use strict';
  const nativeFetch=window.fetch;
  const requests=new WeakMap();
  let sessionHeaders=null;
  const features=Object.create(null);
  let definitions=null;
  let current=null;
  const allowedHeaders=new Set(['authorization','x-csrf-token','x-twitter-auth-type','x-twitter-active-user','x-twitter-client-language']);
  function endpoint(value) {
    try {
      const url=new URL(value,location.href);
      return url.origin===location.origin && /^\/i\/api\/graphql\/[\w-]+\/[\w]+$/.test(url.pathname) ? url : null;
    }catch{return null;}
  }
  function remember(request) {
    const headers=request.headers.filter(([name])=>allowedHeaders.has(name.toLowerCase()));
    if(headers.some(([name])=>name.toLowerCase()==='authorization') && headers.some(([name])=>name.toLowerCase()==='x-csrf-token'))sessionHeaders=headers;
    try {
      const values=JSON.parse(request.url.searchParams.get('features'));
      for(const [key,value] of Object.entries(values || {}))if(typeof value==='boolean')features[key]=value;
    }catch{}
  }
  // The grid starts at document_idle, after the first timeline may have arrived.
  // Pass only reply/parent IDs, never response bodies or session headers.
  let gridReady=false;
  const earlyPairs=new Map();
  function publishPairs(pairs) {
    if(pairs.length)document.dispatchEvent(new CustomEvent('bxl-replies',{detail:JSON.stringify(pairs)}));
  }
  document.addEventListener('bxl-grid-ready',()=>{
    gridReady=true;
    publishPairs([...earlyPairs]);
    earlyPairs.clear();
  },{once:true});
  const timeline=url=>/\/(?:HomeTimeline|HomeLatestTimeline|SearchTimeline|UserTweets|UserTweetsAndReplies|UserMedia|Likes|Bookmarks|BookmarkFolderTimeline|ListLatestTweetsTimeline)$/.test(url.pathname);
  function readReplies(data) {
    const stack=[data],pairs=[];
    let visited=0;
    while(stack.length && visited++<50000){
      const item=stack.pop();
      if(!item || typeof item!=='object')continue;
      const parent=item.legacy?.in_reply_to_status_id_str;
      if(parent && /^\d+$/.test(parent) && /^\d+$/.test(item.rest_id))pairs.push([item.rest_id,parent]);
      for(const child of Object.values(item))if(child && typeof child==='object')stack.push(child);
    }
    if(gridReady)publishPairs(pairs);
    else for(const [id,parent] of pairs)earlyPairs.set(id,parent);
  }
  const originalOpen=XMLHttpRequest.prototype.open;
  const originalHeader=XMLHttpRequest.prototype.setRequestHeader;
  const originalSend=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(method,url,...args){
    requests.delete(this);
    const target=endpoint(url);
    if(target && String(method).toUpperCase()==='GET')requests.set(this,{url:target,headers:[]});
    return Reflect.apply(originalOpen,this,[method,url,...args]);
  };
  XMLHttpRequest.prototype.setRequestHeader=function(name,value){
    requests.get(this)?.headers.push([name,value]);
    return Reflect.apply(originalHeader,this,[name,value]);
  };
  XMLHttpRequest.prototype.send=function(...args){
    const request=requests.get(this);if(request)remember(request);
    if(request && timeline(request.url))this.addEventListener?.('loadend',()=>{
      if(requests.get(this)!==request || this.status!==200)return;
      try { readReplies(this.responseType==='json'?this.response:JSON.parse(this.responseText)); } catch {}
    },{once:true});
    return Reflect.apply(originalSend,this,args);
  };
  window.fetch=function(input,...args){
    let inspect=false;
    try {
      const url=endpoint(typeof input==='string' || input instanceof URL ? String(input) : input?.url);
      if(url){
        const method=(args[0]?.method||(input instanceof Request?input.method:'GET')).toUpperCase();
        if(method==='GET'){
          const headersSource=args[0]?.headers??(input instanceof Request?input.headers:null);
          remember({url,headers:headersSource?[...new Headers(headersSource)]:[]});
          inspect=timeline(url);
        }
      }
    }catch{}
    const response=Reflect.apply(nativeFetch,this,[input,...args]);
    if(inspect)response.then(r=>r.ok && r.clone().json()).then(readReplies).catch(()=>{});
    return response;
  };
  const emit=(job,payload)=>{
    if(current===job)document.dispatchEvent(new CustomEvent('bxl-reader-response',{detail:JSON.stringify({token:job.token,...payload})}));
  };
  function parseStringArray(raw) {
    return raw ? Array.from(raw.matchAll(/(['"])([^'"]*)\1/g), m => m[2]) : [];
  }
  function extractOperation(source, name) {
    const opMatch = source.match(new RegExp(`operationName\\s*:\\s*(['"])${name}\\1`));
    if (!opMatch) return null;
    let start = opMatch.index, depth = 0;
    while (start >= 0) {
      const ch = source[start];
      if (ch === '}') depth++;
      else if (ch === '{') { if (depth === 0) break; depth--; }
      start--;
    }
    if (start < 0) return null;
    let end = start; depth = 0;
    while (end < source.length) {
      const ch = source[end];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end++; break; } }
      end++;
    }
    const block = source.slice(start, end);
    const idMatch = block.match(/queryId\s*:\s*(['"])([\w-]+)\1/);
    if (!idMatch) return null;
    const featuresMatch = block.match(/featureSwitches\s*:\s*\[([^\]]*)\]/);
    const fieldsMatch = block.match(/fieldToggles\s*:\s*\[([^\]]*)\]/);
    return {
      id: idMatch[2],
      features: parseStringArray(featuresMatch?.[1]),
      fields: parseStringArray(fieldsMatch?.[1])
    };
  }
  // Query IDs change with X releases. Read just the metadata of the public main
  // bundle already linked by this page, without evaluating downloaded code.
  async function loadDefinitions(signal) {
    if(definitions)return definitions;
    const src=[...document.scripts].map(script=>script.src).find(src=>/^https:\/\/abs\.twimg\.com\/responsive-web\/client-web(?:-legacy)?\/main\.[\w]+\.js$/.test(src));
    if(!src)throw new Error('No query metadata');
    const response=await nativeFetch(src,{credentials:'omit',signal,redirect:'error'});
    if(!response.ok)throw new Error('No query metadata');
    const source=await response.text();
    const result={};
    for(const name of ['TweetResultByRestId']){
      const op=extractOperation(source,name);
      if(!op)throw new Error('No query metadata');
      result[name]=op;
    }
    definitions=result;return result;
  }
  async function query(job,name) {
    const config=job.definitions[name];
    const url=new URL(`/i/api/graphql/${config.id}/${name}`,location.origin);
    const variables={tweetId:job.id,withCommunity:true,includePromotedContent:true,withVoice:true};
    const flags=Object.fromEntries(config.features.map(key=>[key,features[key] ?? false]));
    for(const key of ['longform_notetweets_consumption_enabled','longform_notetweets_rich_text_read_enabled','longform_notetweets_inline_media_enabled'])if(key in flags)flags[key]=true;
    url.searchParams.set('variables',JSON.stringify(variables));
    url.searchParams.set('features',JSON.stringify(flags));
    url.searchParams.set('fieldToggles',JSON.stringify(Object.fromEntries(config.fields.map(key=>[key,key==='withArticlePlainText']))));
    const response=await nativeFetch(url.href,{method:'GET',headers:sessionHeaders,credentials:'same-origin',signal:job.abort.signal,redirect:'error'});
    if(!response.ok)throw new Error('Read failed');
    const data=await response.json();
    if(data.errors?.length && !data.data)throw new Error('Read failed');
    const direct=BxlTweetData.normalize(data?.data?.tweetResult?.result);
    const posts=(direct && direct.id===job.id)?[direct]:BxlTweetData.collect(data).filter(post=>post.id===job.id);
    if(!posts.length)throw new Error('Post unavailable');
    job.quote=posts[0].quote ? {id:posts[0].quote.id} : null;
    for(let i=0;i<posts.length;i+=500)emit(job,{type:'data',posts:posts.slice(i,i+500)});
    return data;
  }
  async function load(job) {
    try {
      // X normally sends its timeline request before the grid can be clicked.
      for(let i=0;!sessionHeaders && i<50;i++){
        await new Promise(resolve=>setTimeout(resolve,100));
        if(current!==job)return;
      }
      if(!sessionHeaders)throw new Error('No session');
      const cached=Boolean(definitions);
      try {
        job.definitions=await loadDefinitions(job.abort.signal);
        await query(job,'TweetResultByRestId');
      } catch (err) {
        if(!cached || job.abort.signal.aborted)throw err;
        definitions=null;
        job.definitions=await loadDefinitions(job.abort.signal);
        await query(job,'TweetResultByRestId');
      }
    }catch{emit(job,{type:'error'});}
  }
  async function translate(job,quoted) {
    const target=quoted ? job.quote : job;
    if(!target)return;
    const respond=data=>emit(job,{type:'translation',...(quoted?{quoted:true}:{}),...data});
    if(target.translating)return;
    if(target.translation){respond({text:target.translation});return;}
    target.translating=true;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    job.abort.signal.addEventListener('abort',abort,{once:true});
    const timeout=setTimeout(abort,20000);
    try {
      // Same read endpoint used by X's translation button. X chooses the target
      // language from its own x-twitter-client-language session header.
      const path=`/i/api/1.1/strato/column/None/tweetId=${target.id},destinationLanguage=None,translationSource=Some(X),feature=None,timeout=None,onlyCached=None/translation/service/translateTweet`;
      const response=await nativeFetch(new URL(path,location.origin).href,{method:'GET',headers:sessionHeaders,credentials:'same-origin',signal:controller.signal,redirect:'error'});
      if(!response.ok)throw new Error('Translation failed');
      const data=await response.json();
      if(typeof data.translation!=='string' || !data.translation.trim() || data.translation.length>50000)throw new Error('Translation unavailable');
      target.translation=data.translation;
      respond({text:target.translation});
    }catch{respond({error:true});}
    finally{clearTimeout(timeout);job.abort.signal.removeEventListener('abort',abort);target.translating=false;}
  }
  document.addEventListener('bxl-reader-request',event=>{
    if(typeof event.detail!=='string' || event.detail.length>1000)return;
    let message;try{message=JSON.parse(event.detail);}catch{return;}
    if(!message || typeof message!=='object')return;
    if(message.type==='close' && current?.token===message.token){current.abort.abort();current=null;return;}
    if(message.type==='translate' && current?.token===message.token){void translate(current,message.quoted===true);return;}
    if(message.type==='back' && current?.token===message.token && current.parent){
      const parent=current.parent;
      current.abort.abort();
      current={...parent,abort:new AbortController(),translating:false};
      return;
    }
    if(message.type!=='open' || !/^\d{1,25}$/.test(message.id) || !/^[\w-]{1,80}$/.test(message.token))return;
    // Requests are only available while the extension's grid popup is mounted.
    if(!document.documentElement.hasAttribute('data-bxl-popup-open') || !document.getElementById('bxl-tweet-dialog'))return;
    const parent=current && message.parentToken===current.token && current.quote?.id===message.id
      ? {id:current.id,token:current.token,quote:{id:message.id},parent:current.parent} : null;
    current?.abort.abort();
    const job={id:message.id,token:message.token,abort:new AbortController(),translating:false,translation:null,parent};current=job;
    void load(job);
  });
  addEventListener('pagehide',()=>{current?.abort.abort();current=null;sessionHeaders=null;});
})();
