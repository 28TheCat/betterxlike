/* Post modal; the original X timeline stays mounted. */
(() => {
  'use strict';
  // Extension APIs from an old content script stop working after reload/update.
  // Cache UI strings while the context is valid; late callbacks never call i18n.
  const strings=new Map();
  try {
    for(const key of ['readerBack','readerQuote'])strings.set(key,chrome.i18n.getMessage(key) || key);
    for(const key of ['readerActionreply','readerActionretweet','readerActionlike','readerActionbookmark','readerFrom','readerPrev','readerNext','readerFull','readerZoom','readerPhoto','readerTitle','readerOriginal','readerClose','readerLoading','readerError','readerTranslate','readerShowOriginal','readerTranslating','readerTranslationError'])strings.set(key,chrome.i18n.getMessage(key) || key);
  }catch{return;}
  const message=key=>strings.get(key) || key;
  const lifetime=new AbortController();
  let retired=false;let routeObserver=null;let themeObserver=null;
  const contextAlive=()=>{try{return Boolean(chrome.runtime?.id);}catch{return false;}};
  function activeContext() {
    if(retired)return false;
    if(contextAlive())return true;
    retired=true;enabled=false;popup=false;
    lifetime.abort();routeObserver?.disconnect();themeObserver?.disconnect();
    close();
    return false;
  }
  let enabled=false;let popup=false;let current=null;
  const useGrid=()=>activeContext() && enabled && popup && document.documentElement.hasAttribute('data-bxl-active') &&
    document.documentElement.getAttribute('data-bxl-path')===location.pathname+location.search;
  const element=(tag,text,className)=>{const el=document.createElement(tag);if(text)el.textContent=text;if(className)el.className=className;return el;};
  const mediaUrl=value=>{
    try {const url=new URL(value);return url.protocol==='https:' && /(^|\.)twimg\.com$/.test(url.hostname) ? url.href : null;} catch {return null;}
  };
  function close(restore=true) {
    const state=current;if(!state)return;current=null;
    rememberPosition(state);
    stopRestoring(state);
    state.actionObserver?.disconnect();
    state.colorObserver?.disconnect();
    state.gridObserver?.disconnect();
    state.menu?.observer.disconnect();
    clearTimeout(state.menu?.timer);
    for(const video of state.content.querySelectorAll('video'))if(!video.paused)video.pause();
    clearTimeout(state.timeout);clearTimeout(state.main?.timeout);clearTimeout(state.quoted?.timeout);document.removeEventListener('bxl-reader-response',state.receive);
    // Cleanup must finish even if a bridge belonging to the old context throws.
    try {
      if(contextAlive())document.dispatchEvent(new CustomEvent('bxl-reader-request',{detail:JSON.stringify({type:'close',token:state.token})}));
    }catch{ /* The page and focus still need restoring after an extension reload. */ }
    state.dialog.close();state.dialog.remove();document.documentElement.removeAttribute('data-bxl-popup-open');
    if(restore && state.route===location.pathname+location.search){
      window.scrollTo({left:state.x,top:state.y,behavior:'instant'});
      if(state.focus?.isConnected)state.focus.focus({preventScroll:true});
    }
  }
  const entities={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"};
  const decode=text=>text.replace(/&(?:amp|lt|gt|quot|#39);/g,entity=>entities[entity]);
  function theme(dialog,article) {
    const colors=[document.body,document.documentElement].map(el=>getComputedStyle(el).backgroundColor);
    const color=colors.find(value=>value && value!=='rgba(0, 0, 0, 0)' && value!=='transparent') || 'rgb(255, 255, 255)';
    const rgb=color.match(/[\d.]+/g)?.map(Number) || [255,255,255];
    dialog.dataset.theme=Math.max(...rgb.slice(0,3))>200?'light':Math.max(...rgb.slice(0,3))>15?'dim':'dark';
    const paint=(key,value)=>{
      if(value && !['transparent','rgba(0, 0, 0, 0)','canvastext'].includes(value.toLowerCase()))dialog.style.setProperty('--bxl-'+key,value);
      else dialog.style.removeProperty('--bxl-'+key);
    };
    const body=article?.querySelector('[data-testid="tweetText"]');
    const link=body?.querySelector('a') || document.querySelector('[data-testid="tweetText"] a');
    const compose=document.querySelector('[data-testid="SideNav_NewTweet_Button"],[data-testid="tweetButtonInline"]');
    const cell=article?.closest('[data-testid="cellInnerDiv"]');
    const border=[article,article?.parentElement,cell,article?.querySelector('div[role="link"]')].filter(Boolean)
      .map(node=>getComputedStyle(node)).find(style=>parseFloat(style.borderBottomWidth)>0 && style.borderBottomStyle!=='none');
    const time=article?.querySelector('time');
    const linkColor=link && getComputedStyle(link).color;
    const accent=compose && getComputedStyle(compose).backgroundColor;
    const channels=accent?.match(/\d+/g)?.slice(0,3).map(Number);
    paint('bg',color);
    paint('fg',body && getComputedStyle(body).color);
    paint('muted',time && getComputedStyle(time).color);
    paint('line',border?.borderBottomColor);
    paint('button-line',border?.borderBottomColor);
    paint('link',linkColor);
    paint('accent',channels && Math.max(...channels)-Math.min(...channels)>35 ? accent : linkColor);
  }
  function postTime(date,native) {
    if(native?.title)return native.title;
    let locale=document.documentElement.lang || navigator.language;
    try{locale=Intl.getCanonicalLocales(locale.replace('_','-'))[0];}catch{locale=navigator.language;}
    const clock=date.toLocaleTimeString(locale,{hour:'numeric',minute:'2-digit'});
    const day=date.toLocaleDateString(locale,{year:'numeric',month:'short',day:'numeric'});
    return clock+' · '+day;
  }
  // Capture computed values before X can recycle the clicked timeline cell.
  function typography(node) {
    if(!node)return null;
    const style=getComputedStyle(node);
    const keys=['fontFamily','fontSize','lineHeight','fontWeight','fontStyle','letterSpacing','wordSpacing','fontFeatureSettings'];
    return Object.fromEntries(keys.filter(key=>style[key]).map(key=>[key,style[key]]));
  }
  function verificationIcon(user) {
    const source=user?.querySelector('svg[data-testid*="verified"],[data-testid*="verified"] svg');
    return copyIcon(source);
  }
  function copyIcon(source){
    if(!source)return null;
    // Copy only vector geometry and paint, never page handlers or duplicate IDs.
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox',source.getAttribute('viewBox') || '0 0 24 24');
    icon.setAttribute('class','bxl-reader-verified');
    icon.setAttribute('role','img');
    const label=source.getAttribute('aria-label') || source.parentElement?.getAttribute('aria-label') || source.querySelector('title')?.textContent;
    if(label)icon.setAttribute('aria-label',label);
    const style=getComputedStyle(source);
    icon.style.color=style.color;
    if(parseFloat(style.width)>0)icon.style.width=style.width;
    if(parseFloat(style.height)>0)icon.style.height=style.height;
    for(const path of source.querySelectorAll('path')){
      const shape=document.createElementNS(icon.namespaceURI,'path');
      for(const key of ['d','transform','fill-rule','clip-rule']){
        if(path.hasAttribute(key))shape.setAttribute(key,path.getAttribute(key));
      }
      const fill=getComputedStyle(path).fill;
      if(fill && !fill.includes('url('))shape.style.fill=fill;
      else if(fill){
        const ref=fill.match(/#([^"')]+)/)?.[1];
        const gradient=[...source.querySelectorAll('linearGradient')].find(node=>node.id===ref);
        if(gradient){
          const paint=document.createElementNS(icon.namespaceURI,'linearGradient');
          paint.id='bxl-badge-'+crypto.randomUUID();
          for(const key of ['x1','x2','y1','y2','gradientUnits','gradientTransform']){
            if(gradient.hasAttribute(key))paint.setAttribute(key,gradient.getAttribute(key));
          }
          for(const stop of gradient.querySelectorAll('stop')){
            const copy=document.createElementNS(icon.namespaceURI,'stop');
            copy.setAttribute('offset',stop.getAttribute('offset') || '0');
            const computed=getComputedStyle(stop);
            copy.style.stopColor=computed.stopColor;
            copy.style.stopOpacity=computed.stopOpacity;
            paint.append(copy);
          }
          icon.append(paint);
          shape.style.fill='url(#'+paint.id+')';
        }
      }
      icon.append(shape);
    }
    return icon.childElementCount ? icon : null;
  }
  function postTypography(article,quoted=false) {
    const find=selector=>[...article.querySelectorAll(selector)].find(node=>
      node.closest('article')===article && Boolean(node.closest('[role="link"]:not(a)'))===quoted);
    const user=find('[data-testid="User-Name"]');
    const spans=[...(user?.querySelectorAll('span') || [])].filter(span=>!span.childElementCount && span.textContent.trim());
    const handle=spans.find(span=>/^@[\w]{1,15}$/.test(span.textContent.trim()));
    const name=spans.find(span=>span!==handle && !span.closest('time') && span.textContent.trim()!=='·');
    const avatar=find('[data-testid^="UserAvatar-Container-"] img,[data-testid="Tweet-User-Avatar"] img,img[src*="twimg.com/profile_images/"]');
    const size=avatar?.getBoundingClientRect().width;
    let radius;
    for(let node=avatar;node && node!==article;node=node.parentElement){
      const style=getComputedStyle(node);
      if(parseFloat(style.borderRadius)>0){radius=style.borderRadius;break;}
      if(node.matches('[data-testid^="UserAvatar-Container-"]'))break;
    }
    const stacked=user && (getComputedStyle(user).flexDirection==='column' ||
      (name && handle && handle.getBoundingClientRect().top>=name.getBoundingClientRect().bottom && name.getBoundingClientRect().height>0));
    const stamp=find('time');
    return {
      body:typography(find('[data-testid="tweetText"]')),
      stamp:{title:stamp?.title || stamp?.closest('a')?.title,date:stamp?.dateTime},
      name:typography(name),handle:typography(handle),
      identity:{handle:handle?.textContent.trim().slice(1),name:name?.textContent.trim(),badge:verificationIcon(user),stacked,
        avatar:mediaUrl(avatar?.currentSrc || avatar?.src),size,radius},
      time:typography(stamp)
    };
  }
  function externalLink(href,label,className) {
    const link=element('a',label,className);
    link.href=href;link.target='_blank';link.rel='noopener noreferrer';
    return link;
  }
  function renderText(text,post,body,native,translated=false) {
    const snapshot=native.snapshot;
    // Match tokens instead of offsets, which change in translations and after emoji.
    const links=new Map((Array.isArray(post.links)?post.links:[]).map(link=>[link?.url,link]));
    const hidden=new Set();
    if(Array.isArray(post.media) && post.media.some(item=>mediaUrl(item?.url)) && Array.isArray(post.mediaLinks)){
      for(const url of post.mediaLinks)hidden.add(url);
    }
    if(post.quote)hidden.add(post.quoteLink);
    const value=decode(body).replace(/https:\/\/t\.co\/[a-z0-9]+/gi,url=>hidden.has(url)?'':url).trim();
    if(snapshot?.plain && !native.truncated && translated===native.translated){
      // The timeline replaces external short URLs with labels and omits media URLs.
      const visible=value.replace(/https:\/\/t\.co\/[a-z0-9]+/gi,url=>links.get(url)?.label || url);
      const normalize=str=>str.replace(/[\u200b\u200e\u200f]/g,'').replace(/\s+/g,' ').trim();
      if(translated || normalize(snapshot.plain)===normalize(visible)){
        text.replaceChildren(snapshot.fragment.cloneNode(true));
        text.hidden=false;return;
      }
    }
    text.replaceChildren();
    const tokens=/https?:\/\/[^\s<>"。，！？、]+|(?<![\p{L}\p{N}_])(?:@[\w]{1,15}(?!\w)|#[\p{L}\p{N}_]+)/giu;
    // Long notes carry bold/italic ranges in the original text only.
    const tags=!translated && Array.isArray(post.rich) ? post.rich.filter(t=>
      Number.isInteger(t?.from_index) && Number.isInteger(t.to_index) && Array.isArray(t.richtext_types)).slice(0,500) : [];
    function appendRange(start,end){
      const points=new Set([start,end]);
      for(const tag of tags){
        for(const n of [tag.from_index,tag.to_index])if(n>start && n<end)points.add(n);
      }
      let pos=start;
      for(const n of [...points].sort((a,b)=>a-b)){
        if(n<=pos)continue;
        let part=document.createTextNode(value.slice(pos,n));
        for(const type of ['Bold','Italic']){
          if(tags.some(t=>t.from_index<=pos && t.to_index>=n && t.richtext_types.includes(type))){
            const wrapper=element(type==='Bold'?'strong':'em');wrapper.append(part);part=wrapper;
          }
        }
        text.append(part);pos=n;
      }
    }
    let offset=0;
    for(const match of value.matchAll(tokens)){
      const token=match[0].replace(/[.,!?;:）]+$/u,'');
      appendRange(offset,match.index);
      const meta=links.get(token);
      let href=token;
      if(token.startsWith('@'))href=location.origin+'/'+token.slice(1);
      else if(token.startsWith('#'))href=location.origin+'/hashtag/'+encodeURIComponent(token.slice(1));
      else if(typeof meta?.href==='string' && /^https?:\/\//i.test(meta.href))href=meta.href;
      const label=typeof meta?.label==='string' && meta.label ? meta.label : token;
      text.append(externalLink(href,label));
      offset=match.index+token.length;
    }
    appendRange(offset,value.length);
    text.hidden=!value;
  }
  // Rebuild inline content from text and a small set of safe formatting properties.
  function captureBody(body) {
    if(!body)return null;
    const fragment=document.createDocumentFragment();
    let plain='';
    function visit(node,parent) {
      if(node.nodeType===Node.TEXT_NODE){plain+=node.data;parent.append(node.data);return;}
      if(node.nodeType!==Node.ELEMENT_NODE || node.matches('script,style,button,[hidden],[aria-hidden=true],[data-testid="tweet-text-show-more-link"]'))return;
      if(node.tagName==='BR'){plain+='\n';parent.append('\n');return;}
      if(node.tagName==='IMG'){
        const src=mediaUrl(node.currentSrc || node.src);
        plain+=node.alt;
        if(!src){parent.append(node.alt);return;}
        const emoji=element('img',null,'bxl-reader-emoji');
        emoji.alt=node.alt;emoji.src=src;parent.append(emoji);return;
      }
      const style=getComputedStyle(node);
      const link=node.tagName==='A' && /^https?:\/\//i.test(node.href);
      const span=link ? externalLink(node.href) : element(node.matches('strong,b,em,i,code,s,u') ? node.localName : 'span');
      if(link)span.style.color=style.color;
      for(const key of ['fontWeight','fontStyle','textDecorationLine'])span.style[key]=style[key];
      if(node.matches('p,div') && style.display==='block'){
        span.style.display='block';
        span.style.marginBlock=style.marginBlock;
        if(plain && !plain.endsWith('\n'))plain+='\n';
      }
      parent.append(span);
      for(const child of node.childNodes)visit(child,span);
    }
    for(const child of body.childNodes)visit(child,fragment);
    return {plain:plain.trim(),fragment};
  }
  function timelineContent(article,quoted=false) {
    const bodies=[...article.querySelectorAll('[data-testid="tweetText"]')];
    const body=bodies.find(el=>Boolean(el.closest('[role="link"]'))===quoted);
    const scope=quoted ? body?.closest('[role="link"]') : article;
    if(!scope)return {};
    const within=el=>!el.contains(body) && el.closest('[role="link"]')===(quoted?scope:null) &&
      !el.closest('[hidden],[aria-hidden="true"],[data-testid="tweetText"]');
    const original=/^(?:显示原文|顯示原文|查看原文|Show original|View original|原文を表示|原文を見る|원문 보기)$/i;
    const source=/^(?:翻译自|翻譯自|Translated from |.+から翻訳|.+에서 번역|.+에서 번역됨|.+の翻訳)/i;
    const nodes=[...scope.querySelectorAll('button,[role="button"],span,div[dir]')].filter(within);
    const toggle=nodes.some(el=>el.matches('button,[role="button"]') && original.test(el.textContent.trim() || el.getAttribute('aria-label') || ''));
    const caption=nodes.map(el=>el.textContent.trim()).find(label=>label.length<70 && source.test(label) && !/显示原文|Show original|原文を表示|원문 보기/i.test(label));
    const truncated=[...scope.querySelectorAll('[data-testid="tweet-text-show-more-link"]')].some(el=>el.closest('[role="link"]')===(quoted?scope:null));
    const snapshot=captureBody(body);
    return {snapshot,caption,truncated,translated:toggle || Boolean(caption)};
  }
  function sourceLabel(native,lang) {
    if(native.caption)return native.caption;
    if(!lang || lang==='und' || lang==='zxx')return '';
    try{
      const locale=chrome.i18n.getUILanguage?.() || document.documentElement.lang || navigator.language;
      const name=new Intl.DisplayNames([locale.replace('_','-')],{type:'language',fallback:'none'}).of(lang);
      return name ? message('readerFrom').replace('{lang}',name) : '';
    }catch{return '';}
  }
  function translationControls(state,post,card,text,native,quoted) {
    const key=quoted?'quoted':'main';
    const targetLanguage=(document.documentElement.lang || navigator.language).split('-')[0];
    if(!native.translated && (quoted || text.hidden || post.lang===targetLanguage || post.lang==='zxx'))return;
    const model=state[key] ??= {show:native.translated,translation:native.translated && !native.truncated && native.snapshot?.plain};
    const bar=element('div',null,'bxl-reader-language');
    const caption=element('span',sourceLabel(native,post.lang));
    const toggle=element('button',null,'bxl-reader-translate');toggle.type='button';
    const notice=element('p',message('readerTranslationError'),'bxl-reader-translation-status');
    notice.setAttribute('role','status');notice.hidden=true;
    bar.append(caption,toggle);card.insertBefore(bar,text);card.insertBefore(notice,text);
    function display(){
      const value=model.show && (model.translation || native.snapshot?.plain);
      renderText(text,post,value || post.text,native,Boolean(value));
      caption.hidden=!model.show || !caption.textContent;
      toggle.disabled=Boolean(model.timeout);
      toggle.textContent=message(model.timeout?'readerTranslating':model.show?'readerShowOriginal':'readerTranslate');
    }
    model.receive=payload=>{
      if(!model.timeout || !activeContext() || current!==state)return;
      clearTimeout(model.timeout);model.timeout=null;
      model.show=!payload.error && typeof payload.text==='string' && Boolean(payload.text.trim()) && payload.text.length<=50000;
      if(model.show)model.translation=payload.text;
      notice.hidden=model.show;display();
    };
    function request(){
      model.timeout=setTimeout(()=>model.receive({error:true}),25000);
      display();
      state.send({type:'translate',...(quoted?{quoted:true}:{})});
    }
    toggle.addEventListener('click',()=>{
      if(!activeContext() || current!==state)return;
      notice.hidden=true;
      if(!model.show && !model.translation){request();return;}
      model.show=!model.show;display();
    });
    if(model.show && !model.translation && !model.timeout)request();
    else display();
  }
  function originalPhoto(src){
    const url=new URL(src);
    if(url.hostname==='pbs.twimg.com' && url.pathname.startsWith('/media/')){
      url.pathname=url.pathname.replace(/:(small|medium|large|thumb|orig)$/,'');
      url.searchParams.set('name','orig');
    }
    return url.href;
  }
  function showPhotos(gallery,trigger){
    const photos=[...gallery.querySelectorAll('a > img')];
    let index=photos.indexOf(trigger.firstElementChild);
    const viewer=element('dialog',null,'bxl-photo-viewer');
    viewer.setAttribute('aria-label',message('readerPhoto'));
    const stage=element('div',null,'bxl-photo-stage');
    const picture=element('img');
    const count=element('span');count.setAttribute('aria-live','polite');
    const original=externalLink(trigger.href,message('readerFull'));
    function control(key,symbol,action){
      const button=element('button',symbol);
      button.type='button';button.setAttribute('aria-label',message(key));
      button.addEventListener('click',action);return button;
    }
    function closeViewer(){
      viewer.close();viewer.remove();
      if(trigger.isConnected)trigger.focus({preventScroll:true});
    }
    const dismiss=control('readerClose','×',closeViewer);
    const previous=control('readerPrev','‹',()=>show(index-1));
    const next=control('readerNext','›',()=>show(index+1));
    const zoom=control('readerZoom','+',()=>setZoom(!stage.classList.contains('zoomed')));
    function setZoom(on){
      stage.classList.toggle('zoomed',on);zoom.textContent=on?'−':'+';
      zoom.setAttribute('aria-pressed',String(on));
      stage.scrollLeft=(stage.scrollWidth-stage.clientWidth)/2;
      stage.scrollTop=(stage.scrollHeight-stage.clientHeight)/2;
    }
    function show(n){
      index=(n+photos.length)%photos.length;
      const photo=photos[index];
      original.href=originalPhoto(photo.src);
      picture.onerror=()=>{picture.onerror=null;picture.src=photo.src;};
      picture.src=original.href;picture.alt=photo.alt;
      count.textContent=(index+1)+' / '+photos.length;
      setZoom(false);
    }
    previous.hidden=next.hidden=photos.length===1;
    picture.addEventListener('click',()=>zoom.click());
    stage.addEventListener('click',event=>{if(event.target===stage)closeViewer();});
    viewer.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();closeViewer();});
    viewer.addEventListener('keydown',event=>{
      if(event.key==='ArrowLeft' || event.key==='ArrowRight'){
        event.preventDefault();event.stopPropagation();show(index+(event.key==='ArrowRight'?1:-1));
      }
    });
    const toolbar=element('div',null,'bxl-photo-toolbar');
    toolbar.append(dismiss,count,zoom,original);
    previous.className='bxl-photo-prev';next.className='bxl-photo-next';
    stage.append(picture);viewer.append(toolbar,stage,previous,next);
    current.dialog.append(viewer);viewer.showModal();show(index);dismiss.focus();
  }
  function previewMedia(article,quoted=false){
    const media=[];
    for(const node of article.querySelectorAll('[data-testid="tweetPhoto"] img, img[src*="twimg.com/media/"], video[poster]')){
      if(node.closest('article')!==article || Boolean(node.closest('[role="link"]:not(a)'))!==quoted)continue;
      const url=mediaUrl(node.poster || node.currentSrc || node.src);
      if(!url || media.some(item=>item.url===url))continue;
      const rect=node.getBoundingClientRect();
      media.push({url,alt:node.alt,width:node.naturalWidth || node.videoWidth || rect.width,
        height:node.naturalHeight || node.videoHeight || rect.height});
      if(media.length===4)break;
    }
    return media;
  }
  function showPreview(state,post){
    if(!post.text && !post.media?.length && !post.quote)return;
    state.status.hidden=true;
    state.content.setAttribute('aria-busy','true');
    state.content.replaceChildren(renderPost(post,state.fonts,false,true));
    if(state.resume)state.dialog.scrollTop=state.resume;
  }
  function renderPost(post, fonts, isQuote=false, preview=false) {
    const card=element('article',null,isQuote?'bxl-reader-quote':'bxl-reader-post');
    if(post.id)card.dataset.postId=post.id;
    if(isQuote && !preview){
      card.tabIndex=0;card.setAttribute('role','link');card.setAttribute('aria-label',message('readerQuote')+' @'+post.handle);
      const enter=event=>{
        if(event.type==='keydown' && (event.target!==card || event.key!=='Enter'))return;
        if(event.target.closest('button,a,video,input') || event.defaultPrevented || getSelection()?.toString())return;
        if(!activeContext() || !current?.content.contains(card))return;
        event.preventDefault();
        visitQuote(current,card,post);
      };
      card.addEventListener('click',enter);card.addEventListener('keydown',enter);
    }
    const byline=externalLink(location.origin+'/'+post.handle,null,'bxl-reader-author');
    const native=fonts.identity;
    const identity=native.handle && native.handle.toLowerCase()!==post.handle.toLowerCase() ? {} : native;
    const avatar=identity.avatar || mediaUrl(post.avatar);
    if(avatar){
      const img=element('img',null,'bxl-reader-avatar');img.src=avatar;img.alt='';
      if(identity.size>0)img.style.width=img.style.height=identity.size+'px';
      if(identity.radius)img.style.borderRadius=identity.radius;
      byline.append(img);
    }
    const author=element('span',null,'bxl-reader-identity');
    if(identity.stacked)author.classList.add('bxl-reader-stacked');
    const label=element('span',null,'bxl-reader-name');
    const displayName=post.name && post.name!==post.handle ? post.name : identity.name || post.handle;
    const name=element('strong',displayName);name.dir='auto';
    const handle=element('span','@'+post.handle,'bxl-reader-handle');handle.dir='ltr';
    Object.assign(name.style,fonts.name);
    Object.assign(handle.style,fonts.handle);
    label.append(name);
    if(identity.badge)label.append(identity.badge.cloneNode(true));
    author.append(label,handle);byline.append(author);card.append(byline);
    if(isQuote)Object.assign(card.style,fonts.body);
    const timeline=isQuote ? current.quoteTimeline : current.timeline;
    const text=element('div',null,'bxl-reader-text');text.dir='auto';card.append(text);
    if(preview && timeline.snapshot?.plain)text.append(timeline.snapshot.fragment.cloneNode(true));
    else renderText(text,post,post.text,timeline);
    if(!preview)translationControls(current,post,card,text,timeline,isQuote);
    const gallery=element('div',null,'bxl-reader-media');
    for(const item of Array.isArray(post.media)?post.media.slice(0,4):[]) {
      const image=mediaUrl(item?.url);if(!image)continue;
      const video=mediaUrl(item.video);
      if(preview){
        const img=element('img');img.src=image;img.alt=item.alt || '';
        const frame=element('span');frame.append(img);gallery.append(frame);
      }else if((item.type==='video' || item.type==='animated_gif') && video){
        const player=element('video');player.controls=true;player.preload='none';player.playsInline=true;player.poster=image;player.src=video;gallery.append(player);
      }else{const img=element('img');img.alt=item.alt || '';img.loading='lazy';
        const thumb=timeline.media?.find(item=>new URL(item.url).pathname===new URL(image).pathname);
        if(thumb && thumb.url!==image){
          img.style.backgroundImage='url("'+thumb.url+'")';
          img.addEventListener('load',()=>img.style.removeProperty('background-image'),{once:true});
          img.addEventListener('error',()=>{img.src=thumb.url;},{once:true});
        }
        img.src=image;
        const link=externalLink(originalPhoto(image));
        if(!img.alt)link.setAttribute('aria-label',message('readerPhoto'));
        link.addEventListener('click',event=>{
          if(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return;
          event.preventDefault();showPhotos(gallery,link);
        });
        link.append(img);gallery.append(link);}
      if(gallery.childElementCount===1){
        const fallback=timeline.media?.[0];
        const ratio=item.width/item.height || fallback?.width/fallback?.height;
        if(Number.isFinite(ratio) && ratio>0)gallery.style.setProperty('--media-ratio',String(ratio));
      }
    }
    if(gallery.childElementCount){
      gallery.dataset.count=gallery.childElementCount;
      card.append(gallery);
    }
    const quote=post.quote;
    if(!isQuote && quote && (preview || /^\d+$/.test(quote.id)) && /^[\w]{1,15}$/.test(quote.handle) && typeof quote.text==='string')card.append(renderPost(quote,fonts.quote,true,preview));
    const date=new Date(post.createdAt || fonts.stamp?.date);
    if(post.id && Number.isFinite(date.getTime())){
      const time=element('time',postTime(date,fonts.stamp));
      time.dateTime=date.toISOString();
      Object.assign(time.style,fonts.time);
      const permalink=externalLink(location.origin+'/'+post.handle+'/status/'+post.id);
      permalink.append(time);card.append(permalink);
    }
    return card;
  }
  function playback(video) {
    return {time:video.currentTime,volume:video.volume,muted:video.muted,playing:!video.paused && !video.ended};
  }
  function timelineVideos(article) {
    const sources={main:[],quote:[]};
    for(const video of article.querySelectorAll('video')){
      if(video.closest('article')!==article)continue;
      const group=video.closest('[role="link"]:not(a)') ? sources.quote : sources.main;
      group.push({video,poster:video.poster,src:video.currentSrc || video.src,...playback(video)});
    }
    return sources;
  }
  function inheritVideos(state,card,group,selector) {
    const players=[...card.querySelectorAll(selector)];
    const sources=state.videos[group];
    const previous=[...(state.content.firstElementChild?.querySelectorAll(selector) || [])];
    const used=new Set();
    const key=url=>url.split('?')[0];
    for(const [index,player] of players.entries()){
      const old=previous.find(video=>video.src===player.src);
      const match=sources.find(source=>!used.has(source) &&
        (source.src===player.src || key(source.poster)===key(player.poster)));
      const source=match || (players.length===sources.length ? sources[index] : null);
      let settings;
      if(old){
        settings=old.readyState ? playback(old) : state.pending.get(old) || playback(old);
        if(!old.paused)old.pause();
      }else if(source && !used.has(source)){
        used.add(source);
        const video=source.video;
        const same=video.isConnected && video.poster===source.poster && (video.currentSrc || video.src)===source.src &&
          video.closest('article')===state.focus.closest('article');
        settings=same && !video.paused ? playback(video) : source;
        if(same && !video.paused)video.pause();
      }
      if(!settings)continue;
      player.volume=settings.volume;
      player.muted=settings.muted;
      if(!settings.time && !settings.playing)continue;
      state.pending.set(player,settings);
      const resume=()=>{
        if(current!==state || !state.content.contains(player))return;
        state.pending.delete(player);
        if(Number.isFinite(settings.time) && settings.time>0){
          player.currentTime=Number.isFinite(player.duration) ? Math.min(settings.time,player.duration) : settings.time;
        }
        if(settings.playing)player.play().catch(()=>{}); // Native controls remain usable if autoplay is blocked.
      };
      player.preload='metadata';
      if(player.readyState)queueMicrotask(resume);
      else player.addEventListener('loadedmetadata',resume,{once:true});
    }
  }
  // Keep only offsets in this page, never post bodies or persistent history.
  const positions=new Map();
  function rememberPosition(state){
    if(!state.post)return;
    const top=state.menu?.top ?? state.resume ?? state.dialog.scrollTop;
    positions.delete(state.id);
    if(top>0)positions.set(state.id,top);
    if(positions.size>100)positions.delete(positions.keys().next().value);
  }
  function restorePosition(state){
    if(!state.resume || !state.post || !state.dialog.open)return;
    const dialog=state.dialog;
    dialog.scrollTop=state.resume;
    if(Math.abs(dialog.scrollTop-state.resume)<1)stopRestoring(state);
  }
  function stopRestoring(state){
    state.resume=0;
    state.resize?.disconnect();state.restoreEvents?.abort();
  }
  function watchPosition(state){
    state.resume=positions.get(state.id);
    if(!state.resume)return;
    state.restoreEvents=new AbortController();
    const stop=()=>stopRestoring(state);
    for(const type of ['wheel','touchstart','pointerdown','keydown']){
      state.dialog.addEventListener(type,stop,{once:true,passive:true,signal:state.restoreEvents.signal});
    }
    if(typeof ResizeObserver==='function'){
      state.resize=new ResizeObserver(()=>restorePosition(state));
      state.resize.observe(state.content);
    }
  }

  const actions=[
    ['reply','reply'],
    ['retweet','retweet','unretweet'],
    ['like','like','unlike'],
    ['bookmark','bookmark','removeBookmark']
  ];
  function sourceArticle(state){
    const matches=article=>{
      const anchor=article.querySelector('a[href*="/status/"] time')?.closest('a');
      return anchor?.origin===location.origin && anchor.pathname.endsWith('/status/'+state.id);
    };
    if(!state.grid.isConnected)return null;
    if(state.grid.contains(state.article) && matches(state.article))return state.article;
    return [...state.grid.querySelectorAll('article[data-testid="tweet"]')].find(matches);
  }
  function nativeButton(article,ids){
    if(!article)return;
    const selector=ids.map(id=>'[data-testid="'+id+'"]').join(',');
    return [...article.querySelectorAll(selector)].find(el=>
      el.closest('article')===article && !el.closest('[role="link"]:not(a)') &&
      el.matches('button,[role="button"]'));
  }
  const unavailable=el=>!el || el.disabled || el.getAttribute('aria-disabled')==='true';
  function refreshActions(state){
    if(current!==state)return;
    const article=state.post && sourceArticle(state);
    if(article && article!==state.article){
      state.article=article;
      watchActions(state);
      return;
    }
    let visible=false;
    for(const [kind,...ids] of actions){
      const source=nativeButton(article,ids);
      const button=state.buttons.get(kind);
      button.disabled=unavailable(source);
      if(!source){button.hidden=true;continue;}
      visible=true;button.hidden=false;
      const active=source.dataset.testid===ids[1] || source.getAttribute('aria-pressed')==='true';
      const label=source.getAttribute('aria-label') || source.title || message('readerAction'+kind);
      button.setAttribute('aria-label',label);button.title=label;
      if(ids.length>1)button.setAttribute('aria-pressed',String(active));
      const svg=source.querySelector('svg');
      const icon=copyIcon(svg);
      if(icon){
        icon.setAttribute('class','bxl-action-icon');icon.setAttribute('aria-hidden','true');
        icon.style.removeProperty('width');icon.style.removeProperty('height');
        icon.style.removeProperty('color');
        for(const path of icon.querySelectorAll('path'))path.style.fill='currentColor';
      }
      const count=source.querySelector('[data-testid="app-text-transition-container"]')?.textContent.trim()
        || source.textContent.trim();
      button.replaceChildren(icon || element('span',message('readerAction'+kind)));
      if(count && /\d/.test(count))button.append(element('span',count));
    }
    state.bar.hidden=!visible;
  }
  function watchActions(state){
    state.actionObserver?.disconnect();
    state.actionObserver=new MutationObserver(records=>{
      if(records.some(r=>{
        const node=r.target.parentElement || r.target;
        return !node.closest('[data-testid="videoPlayer"],[data-testid="videoComponent"]');
      }))refreshActions(state);
    });
    state.actionObserver.observe(state.article,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['aria-label','aria-pressed','aria-disabled','disabled','data-testid','href','d']});
    refreshActions(state);
  }
  // A native modal makes X's portal inert. Yield to X for the repost menu,
  // keeping confirmation, undo and quote composition under X's control.
  function openRepostMenu(state,source,trigger){
    const dialog=state.dialog;
    const selector='[role="menu"],[data-testid="Dropdown"],[data-testid="retweetConfirm"],[data-testid="unretweetConfirm"]';
    const existing=new Set(document.querySelectorAll(selector));
    const menu={top:dialog.scrollTop};
    state.menu=menu;
    dialog.close();
    function resume(){
      if(current!==state || state.menu!==menu)return;
      clearTimeout(menu.timer);menu.observer.disconnect();
      if(!useGrid() || state.route!==location.pathname+location.search){close(false);return;}
      state.menu=null;
      dialog.showModal();dialog.scrollTop=menu.top;
      refreshActions(state);
      trigger.focus({preventScroll:true});
      window.scrollTo({left:state.x,top:state.y,behavior:'instant'});
    }
    function inspect(){
      if(current!==state)return;
      if(document.querySelector('[role="dialog"]:not(#bxl-tweet-dialog),[data-testid="tweetTextarea_0"]') &&
         location.pathname.startsWith('/compose/')){close(false);return;}
      const popup=[...document.querySelectorAll(selector)].some(node=>!existing.has(node) && !node.closest('[hidden],[aria-hidden="true"]'));
      if(popup){menu.seen=true;clearTimeout(menu.timer);}
      else if(menu.seen)resume();
    }
    menu.observer=new MutationObserver(inspect);
    menu.observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','aria-hidden']});
    menu.timer=setTimeout(resume,1500);
    source.click();inspect();
  }
  function installActions(state){
    state.buttons=new Map();
    state.bar=element('div',null,'bxl-reader-actions');
    state.bar.setAttribute('role','group');
    for(const [kind,...ids] of actions){
      const button=element('button');
      button.type='button';button.dataset.action=kind;
      button.addEventListener('click',()=>{
        if(!activeContext() || current!==state || !state.post || !useGrid() || state.menu)return;
        const source=nativeButton(sourceArticle(state),ids);
        if(unavailable(source)){refreshActions(state);return;}
        if(kind==='retweet'){openRepostMenu(state,source,button);return;}
        if(kind==='reply')close();
        source.click();
        refreshActions(state);
      });
      state.buttons.set(kind,button);
      state.bar.append(button);
    }
    state.dialog.append(state.bar);
    state.gridObserver=new MutationObserver(()=>{
      if(!state.article.isConnected || state.bar.hidden)refreshActions(state);
    });
    state.gridObserver.observe(state.grid,{childList:true,subtree:true});
    watchActions(state);
  }
  function update(state,post) {
    if(!activeContext() || current!==state)return;
    if(state.post?.long && !post.long)return;
    clearTimeout(state.timeout);state.status.hidden=true;
    delete state.dialog.dataset.readerError;
    const top=state.dialog.scrollTop;
    const anchor=top>0 && state.content.querySelector('.bxl-reader-post > .bxl-reader-text');
    const offset=anchor && anchor.getBoundingClientRect().top;
    state.post=post;
    const card=renderPost(post,state.fonts);
    inheritVideos(state,card,'main',':scope > .bxl-reader-media > video');
    inheritVideos(state,card,'quote','.bxl-reader-quote > .bxl-reader-media > video');
    state.content.replaceChildren(card);
    state.content.removeAttribute('aria-busy');
    if(!state.bar)installActions(state);
    else refreshActions(state);
    if(anchor && !state.resume){
      state.dialog.scrollTop+=card.querySelector('.bxl-reader-text').getBoundingClientRect().top-offset;
    }
    restorePosition(state);
  }
  function stopReading(state){
    clearTimeout(state.timeout);
    for(const model of [state.main,state.quoted]){
      if(model?.timeout)model.receive({error:true});
    }
    for(const player of state.content.querySelectorAll('video'))if(!player.paused)player.pause();
  }
  function visitQuote(state,trigger,quote){
    const {dialog,content,post,fonts,main,quoted,timeline,quoteTimeline,videos,token,id}=state;
    const nextVideos=timelineVideos(trigger);
    rememberPosition(state);stopRestoring(state);
    stopReading(state);
    state.history.push({post,fonts,main,quoted,timeline,quoteTimeline,videos,token,id,
      card:content.firstElementChild,trigger,scroll:dialog.scrollTop,href:state.original.href});
    const blank={identity:{}};
    Object.assign(state,{id:quote.id,token:crypto.randomUUID(),post:null,main:null,quoted:null,
      timeline:quoteTimeline,quoteTimeline:{},fonts:{...fonts.quote,quote:blank},
      videos:{main:nextVideos.main,quote:[]}});
    if(quoted)state.main={show:quoted.show,translation:quoted.translation};
    refreshActions(state);watchPosition(state);
    state.original.href=location.origin+'/'+quote.handle+'/status/'+quote.id;
    state.back.hidden=false;
    state.status.textContent=message('readerLoading');state.status.hidden=false;
    content.replaceChildren();dialog.scrollTop=0;state.back.focus({preventScroll:true});
    showPreview(state,quote);
    state.timeout=setTimeout(state.fail,35000);
    state.send({type:'open',id:quote.id,parentToken:token});
  }
  function previousPost(state){
    const entry=state.history.pop();if(!entry)return;
    rememberPosition(state);stopRestoring(state);
    stopReading(state);
    state.send({type:'back'});
    const {card,trigger,scroll,href,...saved}=entry;
    Object.assign(state,saved);
    state.original.href=href;state.back.hidden=!state.history.length;
    state.status.hidden=true;delete state.dialog.dataset.readerError;
    state.content.replaceChildren(card);
    state.content.removeAttribute('aria-busy');
    refreshActions(state);
    state.dialog.scrollTop=scroll;trigger.focus({preventScroll:true});
  }
  function open(id,handle,focus) {
    close();
    const dialog=element('dialog');dialog.id='bxl-tweet-dialog';dialog.setAttribute('aria-label',message('readerTitle'));
    const header=element('header');
    const original=element('a',message('readerOriginal'),'bxl-reader-original');original.href=`${location.origin}/${handle}/status/${id}`;original.target='_blank';original.rel='noopener noreferrer';
    const dismiss=element('button','×','bxl-reader-close');dismiss.type='button';dismiss.setAttribute('aria-label',message('readerClose'));dismiss.addEventListener('click',()=>close());header.append(dismiss,original);
    const status=element('p',message('readerLoading'),'bxl-reader-status');status.setAttribute('role','status');
    const content=element('section',null,'bxl-reader-content');
    dialog.append(header,status,content);
    const state={id,token:crypto.randomUUID(),dialog,status,content,focus,x:window.scrollX,y:window.scrollY,route:location.pathname+location.search};current=state;
    const back=element('button','←','bxl-reader-close bxl-reader-back');
    back.type='button';back.hidden=true;back.setAttribute('aria-label',message('readerBack'));back.title=message('readerBack');
    back.addEventListener('click',()=>previousPost(state));header.insertBefore(back,original);
    Object.assign(state,{original,back,history:[]});
    const article=focus.closest('article');
    state.article=article;state.grid=article.closest('[data-bxl-grid]');
    watchPosition(state);
    state.videos=timelineVideos(article);
    state.pending=new WeakMap();
    theme(dialog,article);
    state.colorObserver=new MutationObserver(()=>{if(current===state)theme(dialog,article);});
    state.colorObserver.observe(article,{subtree:true,attributes:true,attributeFilter:['style','class']});
    const accentSource=document.querySelector('[data-testid="SideNav_NewTweet_Button"],[data-testid="tweetButtonInline"]');
    if(accentSource)state.colorObserver.observe(accentSource,{attributes:true,attributeFilter:['style','class']});
    state.timeline=timelineContent(article);
    state.quoteTimeline=timelineContent(article,true);
    state.timeline.media=previewMedia(article);
    state.quoteTimeline.media=previewMedia(article,true);
    state.fonts=postTypography(article);
    state.fonts.quote=postTypography(article,true);
    Object.assign(dialog.style,state.fonts.body || state.fonts.handle || state.fonts.time);
    document.documentElement.setAttribute('data-bxl-popup-open','');document.body.append(dialog);dialog.showModal();dismiss.focus({preventScroll:true});window.scrollTo({left:state.x,top:state.y,behavior:'instant'});
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    let outside=false;
    const isOutside=event=>{const r=dialog.getBoundingClientRect();return event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom;};
    dialog.addEventListener('pointerdown',event=>{outside=event.target===dialog && isOutside(event);});
    dialog.addEventListener('click',event=>{if(outside&&event.target===dialog&&isOutside(event))close();outside=false;});
    const quoted=state.fonts.quote.identity;
    const quote=quoted.handle && {handle:quoted.handle,text:state.quoteTimeline.snapshot?.plain || '',media:state.quoteTimeline.media};
    showPreview(state,{id,handle,text:state.timeline.snapshot?.plain || '',media:state.timeline.media,quote});
    const fail=(code='connection')=>{if(activeContext() && current===state && !state.post){state.dialog.dataset.readerError=code;clearTimeout(state.timeout);content.removeAttribute('aria-busy');status.hidden=false;status.textContent=message('readerError');}};
    try {
      state.fail=fail;
      state.send=payload=>document.dispatchEvent(new CustomEvent('bxl-reader-request',{detail:JSON.stringify({token:state.token,...payload})}));
      state.receive=event=>{
        if(!activeContext() || current!==state || typeof event.detail!=='string' || event.detail.length>2000000)return;
        let payload;try{payload=JSON.parse(event.detail);}catch{return;}
        if(!payload || payload.token!==state.token)return;
        if(payload.type==='data'){
          if(!Array.isArray(payload.posts) || payload.posts.length>500)return;
          for(const post of payload.posts){
            if(!post || post.id!==state.id || !/^[\w]{1,15}$/.test(post.handle) || typeof post.text!=='string' || post.text.length>50000)continue;
            update(state,post);
          }
        }else if(payload.type==='translation')(payload.quoted ? state.quoted : state.main)?.receive(payload);
        else if(payload.type==='error')fail(payload.code);
      };
      document.addEventListener('bxl-reader-response',state.receive);
      state.timeout=setTimeout(fail,35000);
      state.send({type:'open',id});
    }catch{fail();}
  }
  document.addEventListener('click',event=>{
    if(!useGrid() || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || getSelection()?.toString())return;
    if(!(event.target instanceof Element))return;
    const article=event.target.closest('[data-bxl-grid] article[data-testid="tweet"]');if(!article)return;
    // X handles thumbnail/overlay clicks on the player wrapper, not just the
    // video or play button. Leave the whole player to its native controls.
    if(event.target.closest('[data-testid="videoPlayer"],[data-testid="videoComponent"]'))return;
    const control=event.target.closest('button,[role="button"],input,textarea,video,[contenteditable="true"]');
    if(control && control!==article)return;
    const timestamp=article.querySelector('a[href*="/status/"] time')?.closest('a');
    const link=event.target.closest('a,[role="link"]');
    // Keep profiles, hashtags, media viewers, quotes and action links native.
    if(link && link!==timestamp)return;
    let url;try{url=new URL(timestamp?.href);}catch{return;}
    const match=url.pathname.match(/^\/([\w]{1,15})\/status\/(\d+)$/);
    if(!match || url.origin!==location.origin)return;
    event.preventDefault();event.stopImmediatePropagation();open(match[2],match[1],timestamp);
  },{capture:true,signal:lifetime.signal});
  try {
  chrome.storage.local.get({enabled:true,tweetPopup:false},settings=>{
    if(!activeContext() || chrome.runtime.lastError)return;enabled=settings.enabled!==false;popup=settings.tweetPopup===true;
  });
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(!activeContext() || area!=='local')return;
    if(changes.enabled)enabled=changes.enabled.newValue!==false;
    if(changes.tweetPopup)popup=changes.tweetPopup.newValue===true;
    if(!enabled || !popup)close();
  });
  }catch{activeContext();return;}
  routeObserver=new MutationObserver(()=>{if(current&&!useGrid())close(false);});
  routeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-bxl-active','data-bxl-path']});
  themeObserver=new MutationObserver(()=>{if(activeContext() && current)theme(current.dialog,current.focus.closest('article'));});
  themeObserver.observe(document.body,{attributes:true,attributeFilter:['style','class']});
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['style','class']});
  addEventListener('popstate',()=>close(false),{signal:lifetime.signal});addEventListener('pagehide',()=>close(false),{signal:lifetime.signal});
})();
