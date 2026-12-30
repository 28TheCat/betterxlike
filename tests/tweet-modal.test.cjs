const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {JSDOM}=require('jsdom');
function setup(popup=true){
 const dom=new JSDOM(`<body><main data-bxl-grid><article data-testid="tweet" role="button"><a id="time" href="/writer/status/123"><time>Today</time></a><p id="body">Body</p><button id="like">Like</button><a id="profile" href="/writer">Writer</a><a id="photo" href="/writer/status/123/photo/1">Photo</a></article></main></body>`,{url:'https://x.com/i/history/likes',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;const root=w.document.documentElement;root.setAttribute('data-bxl-active','');root.setAttribute('data-bxl-path','/i/history/likes');
 const messages=[];const receive=[];const change=[];let disconnects=0;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.scrollTo=options=>messages.push({scroll:options});
 w.document.addEventListener('bxl-reader-request',e=>{
  const m=JSON.parse(e.detail);messages.push(m);if(m.type==='close')disconnects++;
  if(m.type==='open')receive.push(payload=>w.document.dispatchEvent(new w.CustomEvent('bxl-reader-response',{detail:JSON.stringify({token:m.token,...payload})})));
 });
 w.chrome={i18n:{getMessage:(key,sub)=>key+(sub||'')},runtime:{id:'test-extension'},storage:{local:{get:(_,cb)=>cb({enabled:true,tweetPopup:popup})},onChanged:{addListener:f=>change.push(f)}}};
 w.eval(fs.readFileSync('tweet-modal.js','utf8'));
 return {w,doc:w.document,messages,receive,change,disconnects:()=>disconnects,close:()=>w.close()};
}
test('popup preserves existing timeline, renders long content safely, omits replies and restores focus',t=>{
 const p=setup();t.after(p.close);const article=p.doc.querySelector('article');
 p.doc.querySelector('#body').click();assert.ok(p.doc.querySelector('dialog'));assert.ok(p.messages.some(m=>m.type==='open'));
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'<img src=x onerror=alert(1)>'.repeat(100),media:[{type:'photo',url:'javascript:alert(1)'}]},{id:'2',handle:'reader',text:'reply',replyTo:'123'},{id:'3',handle:'reader',text:'nested',replyTo:'2'},{id:'4',handle:'other',text:'recommendation'}]});
 assert.equal(p.doc.querySelectorAll('.bxl-reader-post').length,1);assert.equal(p.doc.querySelectorAll('.bxl-reader-post img').length,0);
 assert.ok(p.doc.querySelector('.bxl-reader-text').textContent.length>2000);
 assert.equal(p.doc.querySelector('main article'),article);
 p.doc.querySelector('dialog').dispatchEvent(new p.w.Event('cancel',{cancelable:true}));
 assert.equal(p.doc.querySelector('dialog'),null);assert.equal(p.disconnects(),1);assert.equal(p.doc.activeElement.id,'time');assert.ok(p.messages.some(m=>m.scroll));
});
test('option off, modified clicks, controls and media/profile links stay native',t=>{
 const p=setup();t.after(p.close);
 for(const id of ['like','profile','photo']){const ev=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});p.doc.querySelector('#'+id).dispatchEvent(ev);assert.equal(ev.defaultPrevented,false);}
 const modified=new p.w.MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true});p.doc.querySelector('#time').dispatchEvent(modified);assert.equal(modified.defaultPrevented,false);assert.equal(p.messages.length,0);
 p.change[0]({tweetPopup:{newValue:false}},'local');p.doc.querySelector('#body').click();assert.equal(p.doc.querySelector('dialog'),null);
});
test('settings off and navigation close modal and cancel the in-page request',async t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();p.change[0]({enabled:{newValue:false}},'local');assert.equal(p.doc.querySelector('dialog'),null);
 p.change[0]({enabled:{newValue:true}},'local');p.doc.querySelector('#body').click();p.doc.documentElement.removeAttribute('data-bxl-active');await new Promise(resolve=>p.w.queueMicrotask(resolve));assert.equal(p.doc.querySelector('dialog'),null);assert.equal(p.disconnects(),2);
});

test('video thumbnails and overlays stay native through playback and after closing a popup',t=>{
 for(const testid of ['videoPlayer','videoComponent']){
  const p=setup();t.after(p.close);
  const player=p.doc.createElement('div');player.dataset.testid=testid;
  player.innerHTML='<img alt="Thumbnail"><button>Play</button><div class="overlay"><span>Video overlay</span></div>';
  p.doc.querySelector('article').append(player);
  let playing=false;let toggles=0;
  player.addEventListener('click',()=>{playing=!playing;toggles++;});
  const click=target=>{
   const event=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});target.dispatchEvent(event);
   assert.equal(event.defaultPrevented,false);assert.equal(p.doc.querySelector('dialog'),null);
  };
  click(player.querySelector('button'));assert.equal(playing,true);
  // X can mount the video lazily and put non-interactive overlay elements above it.
  player.prepend(p.doc.createElement('video'));
  click(player.querySelector('.overlay span'));assert.equal(playing,false);
  click(player.querySelector('img'));assert.equal(playing,true);
  click(player);assert.equal(playing,false);
  assert.equal(p.messages.filter(m=>m.type==='open').length,0);
  p.doc.querySelector('#body').click();assert.ok(p.doc.querySelector('dialog'));
  p.doc.querySelector('.bxl-reader-close').click();
  click(player.querySelector('.overlay span'));assert.equal(playing,true);
  click(player.querySelector('.overlay span'));assert.equal(playing,false);
  assert.equal(toggles,6);assert.equal(p.messages.filter(m=>m.type==='open').length,1);
 }
});

test('later full text replaces an early preview without losing the conversation',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'preview'}]});
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'complete body',long:true}]});
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'preview'}]});
 assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'complete body');
 assert.equal(p.doc.querySelectorAll('.bxl-reader-post').length,1);
});

test('translation is requested on click, toggles without refetching, and failures leave original intact',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Original body',lang:'ar'},{id:'456',handle:'reader',text:'Reply',replyTo:'123'}]});
 assert.equal(p.doc.querySelector('dialog h2'),null);assert.equal(p.doc.querySelector('dialog h3'),null);assert.equal(p.doc.querySelector('.bxl-reader-more'),null);
 assert.equal(p.doc.querySelectorAll('.bxl-reader-post').length,1);
 const button=p.doc.querySelector('.bxl-reader-translate');button.click();assert.equal(button.disabled,true);
 assert.equal(p.messages.filter(m=>m.type==='translate').length,1);
 p.receive[0]({type:'translation',error:true});assert.equal(button.disabled,false);assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Original body');
 button.click();p.receive[0]({type:'translation',text:'Translated <img src=x>'});
 assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Translated <img src=x>');assert.equal(p.doc.querySelector('.bxl-reader-text img'),null);
 button.click();assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Original body');
 button.click();assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Translated <img src=x>');assert.equal(p.messages.filter(m=>m.type==='translate').length,2);
});
test('popup follows X page colors, independent of operating system theme',async t=>{
 const p=setup();t.after(p.close);p.doc.body.style.backgroundColor='rgb(0, 0, 0)';p.doc.querySelector('#body').click();
 assert.equal(p.doc.querySelector('dialog').dataset.theme,'dark');
 p.doc.body.style.backgroundColor='rgb(255, 255, 255)';await new Promise(setImmediate);assert.equal(p.doc.querySelector('dialog').dataset.theme,'light');
 p.doc.body.style.backgroundColor='rgb(21, 32, 43)';await new Promise(setImmediate);assert.equal(p.doc.querySelector('dialog').dataset.theme,'dim');
});

test('extension reload retires old popup callbacks and restores the page without API errors',t=>{
 const p=setup();t.after(p.close);const errors=[];p.w.addEventListener('error',e=>errors.push(e.error));
 p.doc.querySelector('#body').click();p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'original',lang:'ar'}]});
 p.doc.querySelector('.bxl-reader-translate').click();
 p.w.chrome.i18n.getMessage=()=>{throw Error('Extension context invalidated.');};
 Object.defineProperty(p.w.chrome.runtime,'id',{get(){throw Error('Extension context invalidated.');}});
 // A late response after reload used to touch the invalid extension context.
 p.receive[0]({type:'translation',text:'translated'});
 assert.equal(p.doc.querySelector('dialog'),null);assert.equal(p.doc.documentElement.hasAttribute('data-bxl-popup-open'),false);
 const click=new p.w.MouseEvent('click',{bubbles:true,cancelable:true});p.doc.querySelector('#body').dispatchEvent(click);
 assert.equal(click.defaultPrevented,false);assert.equal(p.doc.querySelector('dialog'),null);assert.deepEqual(errors,[]);
});
test('closing still unlocks scrolling and focus when an old bridge throws',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 const dispatch=p.doc.dispatchEvent.bind(p.doc);p.doc.dispatchEvent=e=>{if(e.type==='bxl-reader-request')throw Error('Extension context invalidated.');return dispatch(e);};
 p.doc.querySelector('.bxl-reader-close').click();assert.equal(p.doc.querySelector('dialog'),null);
 assert.equal(p.doc.documentElement.hasAttribute('data-bxl-popup-open'),false);assert.equal(p.doc.activeElement.id,'time');
});

test('full post refreshes media, quote and links, including after switching back from translation',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 const send=post=>p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',...post}]});
 send({text:'preview'});
 send({long:true,text:'@writer #话题 https://t.co/link https://t.co/media https://t.co/quote',lang:'ja',
   links:[{url:'https://t.co/link',href:'https://example.com/article',label:'example.com'}],
   mediaLinks:['https://t.co/media'],media:[{url:'https://pbs.twimg.com/photo',alt:'Photo'}],
   quoteLink:'https://t.co/quote',quote:{id:'456',handle:'other',text:'quoted'},createdAt:'bad date'});
 const card=p.doc.querySelector('.bxl-reader-post'),body=card.querySelector('.bxl-reader-text');
 assert.equal(body.textContent,'@writer #话题 example.com');
 assert.equal(card.querySelector('.bxl-reader-author').pathname,'/writer');
 assert.equal(card.querySelector('.bxl-reader-media img').alt,'Photo');
 assert.equal(card.querySelector('.bxl-reader-quote .bxl-reader-text').textContent,'quoted');
 assert.equal(card.querySelector('time'),null);
 const button=card.querySelector('button');button.click();
 p.receive[0]({type:'translation',text:'Translated https://t.co/media'});
 assert.equal(body.textContent,'Translated');
 button.click();
 assert.equal(body.querySelectorAll('a').length,3);
 assert.equal(body.lastElementChild.href,'https://example.com/article');
});

test('photo-only posts have no translation prompt and unsafe targets are ignored',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'https://t.co/media',mediaLinks:['https://t.co/media'],media:[{url:'https://pbs.twimg.com/photo'}],
 quote:{id:'321',handle:'other',text:'https://t.co/code',links:[{url:'https://t.co/code',href:'javascript:alert(1)'}]}}]});
 assert.equal(p.doc.querySelector('.bxl-reader-translate'),null);
 assert.equal(p.doc.querySelector('.bxl-reader-quote .bxl-reader-text a').href,'https://t.co/code');
});

test('a translated timeline post opens translated and toggles locally',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.innerHTML='已经翻译<img alt="🌙"><br>第二行';
 body.insertAdjacentHTML('beforebegin','<button><span>显示原文</span></button>');
 body.click();
 body.textContent='recycled';
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Original',lang:'en'}]});
 const text=p.doc.querySelector('.bxl-reader-text'),button=p.doc.querySelector('.bxl-reader-translate');
 assert.equal(text.textContent,'已经翻译🌙\n第二行');
 assert.equal(button.textContent,'readerShowOriginal');
 button.click();assert.equal(text.textContent,'Original');
 button.click();assert.equal(text.textContent,'已经翻译🌙\n第二行');
 assert.equal(p.messages.some(m=>m.type==='translate'),false);
});

test('a truncated translation stays visible until the complete translation arrives',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.insertAdjacentHTML('beforebegin','<button>Show original</button>');
 body.insertAdjacentHTML('afterend','<button data-testid="tweet-text-show-more-link">Show more</button>');
 p.doc.querySelector('#time').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Full original',long:true,lang:'ja'}]});
 const text=p.doc.querySelector('.bxl-reader-text');
 assert.equal(text.textContent,'Body');
 assert.equal(p.messages.filter(m=>m.type==='translate').length,1);
 p.receive[0]({type:'translation',text:'Complete translation'});
 assert.equal(text.textContent,'Complete translation');
 p.doc.querySelector('.bxl-reader-translate').click();
 assert.equal(text.textContent,'Full original');
});

test('translation controls inside a quote do not change the main post',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.insertAdjacentHTML('afterend','<div role="link"><button>显示原文</button><span data-testid="tweetText">译文</span></div>');
 body.click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Original',lang:'ja'}]});
 assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Original');
 assert.equal(p.messages.some(m=>m.type==='translate'),false);
});

test('native formatting and independent translation captions survive toggles',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.innerHTML='<strong>译文</strong><br><br><a href="https://example.com" style="color:rgb(1, 2, 3)">链接</a><img src="https://abs.twimg.com/emoji.svg" alt="🌙">';
 body.insertAdjacentHTML('beforebegin','<span>翻译自 日语</span><button>显示原文</button>');
 body.insertAdjacentHTML('afterend','<div role="link"><span>翻译自 英语</span><div data-testid="tweetText"><i>引用译文</i></div></div>');
 body.click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'原文',lang:'ja',quote:{id:'456',handle:'other',text:'Quote',lang:'en'}}]});
 const main=p.doc.querySelector('.bxl-reader-post'),quote=main.querySelector('.bxl-reader-quote');
 assert.equal(main.querySelector('.bxl-reader-language span').textContent,'翻译自 日语');
 assert.equal(quote.querySelector('.bxl-reader-language span').textContent,'翻译自 英语');
 const text=main.querySelector('.bxl-reader-text');
 assert.equal(text.textContent,'译文\n\n链接');
 assert.equal(text.querySelector('a').style.color,'rgb(1, 2, 3)');
 assert.equal(text.querySelector('img').alt,'🌙');
 assert.equal(quote.querySelector('.bxl-reader-text').textContent,'引用译文');
 quote.querySelector('button').click();
 assert.equal(quote.querySelector('.bxl-reader-text').textContent,'Quote');
 assert.equal(quote.querySelector('.bxl-reader-language span').hidden,true);
 assert.equal(text.textContent,'译文\n\n链接');
 quote.querySelector('button').click();
 assert.equal(quote.querySelector('.bxl-reader-text').textContent,'引用译文');
 assert.equal(p.messages.filter(m=>m.type==='translate').length,0);
});

test('long notes apply overlapping bold and italic ranges to original text',t=>{
 const p=setup();t.after(p.close);p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'abcde',rich:[
 {from_index:0,to_index:3,richtext_types:['Bold']},{from_index:2,to_index:5,richtext_types:['Italic']}]}]});
 assert.equal(p.doc.querySelector('.bxl-reader-text em strong').textContent,'c');
});

test('video progress and audio are isolated by post and survive a detail refresh',t=>{
 const p=setup();t.after(p.close);
 p.doc.querySelector('#body').insertAdjacentHTML('afterend','<video></video><div role="link"><video></video></div>');
 const [main,quote]=p.doc.querySelectorAll('video');
 Object.assign(main,{currentTime:12,volume:.33,muted:true});
 Object.assign(quote,{currentTime:5,volume:.7,muted:false});
 const media=id=>[{type:'video',url:'https://pbs.twimg.com/'+id,video:'https://video.twimg.com/'+id+'.mp4'}];
 p.doc.querySelector('#body').click();
 const send=()=>p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'post',media:media(1),quote:{id:'456',handle:'other',text:'quote',media:media(2)}}]});
 send();
 const players=()=>[...p.doc.querySelectorAll('dialog video')];
 const loaded=video=>{Object.defineProperty(video,'readyState',{value:1});video.dispatchEvent(new p.w.Event('loadedmetadata'));};
 players().forEach(loaded);
 const read=()=>players().map(v=>[v.currentTime,v.volume,v.muted,v.paused]);
 assert.deepEqual(read(),[[12,.33,true,true],[5,.7,false,true]]);
 Object.assign(players()[0],{currentTime:24,volume:.2,muted:false});
 send();players().forEach(loaded);
 assert.deepEqual(read(),[[24,.2,false,true],[5,.7,false,true]]);
});

test('closing before metadata cannot restart playback',t=>{
 const p=setup();t.after(p.close);
 const source=p.doc.createElement('video');p.doc.querySelector('article').append(source);
 let paused=false,plays=0;
 Object.defineProperty(source,'paused',{get:()=>paused});
 source.pause=()=>{paused=true;};
 p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'video',media:[{type:'video',url:'https://pbs.twimg.com/img',video:'https://video.twimg.com/1.mp4'}]}]});
 const player=p.doc.querySelector('dialog video');
 player.play=async()=>{plays++;};
 assert.equal(paused,true);
 p.doc.querySelector('.bxl-reader-close').click();
 player.dispatchEvent(new p.w.Event('loadedmetadata'));
 assert.equal(plays,0);
});

test('media placeholders and URL labels do not remove native formatting',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.innerHTML='<strong>Bold</strong> <a href="https://t.co/site">example.org</a>';
 body.querySelector('strong').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Bold https://t.co/site https://t.co/photo',
 links:[{url:'https://t.co/site',label:'example.org'}],mediaLinks:['https://t.co/photo'],media:[{url:'https://pbs.twimg.com/media/example.jpg'}]}]});
 assert.equal(p.doc.querySelector('.bxl-reader-text strong').textContent,'Bold');
 assert.equal(p.doc.querySelector('.bxl-reader-text').textContent,'Bold example.org');
});

test('nested quote navigation restores each post, translation, focus and scroll even after errors',t=>{
 const p=setup();t.after(p.close);
 const a={id:'123',handle:'writer',text:'A',lang:'ja'},b={id:'456',handle:'other',text:'B'},c={id:'789',handle:'third',text:'C'};
 p.doc.querySelector('#body').click();
 const dialog=p.doc.querySelector('dialog'),find=s=>dialog.querySelector('.bxl-reader-'+s);
 p.receive[0]({type:'data',posts:[{...a,quote:b}]});
 find('translate').click();p.receive[0]({type:'translation',text:'Translated A'});
 const trigger=find('quote');
 dialog.scrollTop=110;
 trigger.querySelector('.bxl-reader-text').click();
 assert.equal(find('original').pathname,'/other/status/456');
 assert.equal(find('back').hidden,false);
 p.receive[1]({type:'data',posts:[{...b,quote:c}]});
 find('quote').dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 p.receive[2]({type:'error'});
 assert.equal(find('status').hidden,false);
 find('back').click();
 assert.equal(find('text').textContent,'B');
 p.receive[2]({type:'data',posts:[c]});
 assert.equal(find('text').textContent,'B');
 find('back').click();
 assert.equal(find('text').textContent,'Translated A');
 assert.equal(dialog.scrollTop,110);assert.equal(p.doc.activeElement,trigger);
 assert.equal(find('back').hidden,true);assert.equal(find('original').pathname,'/writer/status/123');
 assert.equal(p.doc.querySelector('dialog'),dialog);
});

test('reader honors native timestamp title, page locale and live accent colors',async t=>{
 const p=setup();t.after(p.close);
 p.doc.documentElement.lang='zh-CN';
 const body=p.doc.querySelector('#body');body.dataset.testid='tweetText';
 body.innerHTML='Post <a href="/test" style="color:rgb(90, 40, 160)">@test</a>';
 p.doc.querySelector('article').style.borderBottom='1px solid rgb(52, 60, 75)';
 p.doc.querySelector('#time').title='下午3:02 · 2026年12月30日';
 body.click();
 const createdAt='2026-12-30T07:02:00Z';
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Post @test',createdAt,quote:{id:'456',handle:'reader',text:'Quote',createdAt}}]});
 const dialog=p.doc.querySelector('dialog');
 assert.equal(dialog.querySelector('.bxl-reader-post > a time').textContent,p.doc.querySelector('#time').title);
 assert.match(dialog.querySelector('.bxl-reader-quote time').textContent,/ · 2026年12月30日/);
 assert.equal(dialog.style.getPropertyValue('--bxl-line'),'rgb(52, 60, 75)');
 assert.equal(dialog.style.getPropertyValue('--bxl-link'),'rgb(90, 40, 160)');
 body.querySelector('a').style.color='rgb(200, 45, 80)';
 await new Promise(setImmediate);
 assert.equal(dialog.style.getPropertyValue('--bxl-accent'),'rgb(200, 45, 80)');
});

test('reader actions follow replacement buttons and refuse recycled tweet cells',async t=>{
 const p=setup();t.after(p.close);
 let clicks=0;
 const like=p.doc.querySelector('#like');
 like.dataset.testid='like';
 like.onclick=()=>clicks++;
 p.doc.querySelector('#body').click();
 p.receive[0]({type:'data',posts:[{id:'123',handle:'writer',text:'Full post'}]});
 const proxy=p.doc.querySelector('.bxl-reader-actions [data-action=like]');
 const replacement=like.cloneNode(true);
 replacement.onclick=()=>clicks+=10;
 replacement.dataset.testid='unlike';
 replacement.disabled=true;
 like.replaceWith(replacement);
 await new Promise(setImmediate);
 assert.equal(proxy.disabled,true);
 assert.equal(proxy.getAttribute('aria-pressed'),'true');
 replacement.disabled=false;
 await new Promise(setImmediate);
 proxy.click();
 assert.equal(clicks,10);
 p.doc.querySelector('#time').href='/other/status/456';
 proxy.click();
 assert.equal(clicks,10);
 assert.equal(proxy.hidden,true);
});

test('closing a loading reader preserves the saved offset and returning to the top clears it',t=>{
 const p=setup();t.after(p.close);
 const open=()=>p.doc.querySelector('#body').click();
 const load=()=>p.receive.at(-1)({type:'data',posts:[{id:'123',handle:'writer',text:'Body',long:true}]});
 const dismiss=()=>p.doc.querySelector('.bxl-reader-close').click();
 open();load();p.doc.querySelector('dialog').scrollTop=300;dismiss();
 open();dismiss();
 open();load();assert.equal(p.doc.querySelector('dialog').scrollTop,300);
 p.doc.querySelector('dialog').scrollTop=0;dismiss();
 open();load();assert.equal(p.doc.querySelector('dialog').scrollTop,0);
});

test('failed detail request leaves the translated preview and photo available',t=>{
 const p=setup();t.after(p.close);
 const body=p.doc.querySelector('#body');
 body.dataset.testid='tweetText';
 body.innerHTML='<strong>Translated preview</strong>';
 body.insertAdjacentHTML('beforebegin','<button>Show original</button>');
 body.insertAdjacentHTML('afterend','<button data-testid="tweet-text-show-more-link">More</button><img src="https://pbs.twimg.com/media/preview">');
 body.click();
 const dialog=p.doc.querySelector('dialog');
 assert.equal(dialog.querySelector('.bxl-reader-text strong').textContent,'Translated preview');
 assert.equal(p.messages.some(m=>m.type==='translate'),false);
 p.receive[0]({type:'error'});
 assert.equal(dialog.querySelector('.bxl-reader-status').hidden,false);
 assert.equal(dialog.querySelector('.bxl-reader-media img').src,'https://pbs.twimg.com/media/preview');
 assert.equal(dialog.querySelector('.bxl-reader-text').textContent,'Translated preview');
});
