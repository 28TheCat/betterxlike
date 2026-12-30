const {test,expect}=require('@playwright/test');
const path=require('node:path');
const fs=require('node:fs');
const root=path.resolve(__dirname,'../..');
test('inline video overlay toggles playback without opening the post popup',async({page})=>{
 await page.route('**/video-modal-test',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html><body><main data-bxl-grid><article data-testid="tweet" role="button"><a href="/writer/status/123"><time>Today</time></a><p id="tweet-body">Open this tweet</p><div data-testid="videoComponent" style="position:relative;width:320px;height:180px"><div data-testid="videoPlayer"><video muted playsinline style="width:320px;height:180px"></video><div id="video-overlay" style="position:absolute;inset:0"></div><button id="play" style="position:absolute;left:140px;top:70px">Play</button></div></div></article></main></body></html>`}));
 await page.goto('/video-modal-test');
 await page.addStyleTag({path:path.join(root,'tweet-modal.css')});
 await page.evaluate(()=>{
  document.documentElement.setAttribute('data-bxl-active','');
  document.documentElement.setAttribute('data-bxl-path',location.pathname);
  window.chrome={runtime:{id:'test-extension'},i18n:{getMessage:key=>key},storage:{local:{get:(_,cb)=>cb({enabled:true,tweetPopup:true})},onChanged:{addListener:()=>{}}}};
 });
 await page.addScriptTag({path:path.join(root,'video-play.js')});
 await page.addScriptTag({path:path.join(root,'video.js')});
 await page.evaluate(()=>{
  window.videoPolicy=new BxlVideoPolicy(()=>true);
  window.videoPolicy.update(document.querySelector('[data-bxl-grid]'));
 });
 await page.addScriptTag({path:path.join(root,'tweet-modal.js')});
 await page.evaluate(()=>{
  const video=document.querySelector('video');
  const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
  const ctx=canvas.getContext('2d');
  const timer=setInterval(()=>{ctx.fillStyle='blue';ctx.fillRect(0,0,320,180);},50);
  video.srcObject=canvas.captureStream(20);
  document.querySelector('[data-testid="videoComponent"]').addEventListener('click',()=>{
   if(video.paused)window.playbackStarted=video.play().catch(error=>{window.playbackError=error.name;});else video.pause();
   document.querySelector('#play').hidden=true;
  });
  addEventListener('pagehide',()=>{clearInterval(timer);video.srcObject?.getTracks().forEach(track=>track.stop());});
 });
 const video=page.locator('video');
 await page.locator('#play').click();
 await expect(video).toHaveJSProperty('paused',false);
 await page.evaluate(()=>window.playbackStarted);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.locator('#video-overlay').click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(video).toHaveJSProperty('paused',true);
 await page.locator('#video-overlay').click();
 await expect(video).toHaveJSProperty('paused',false);
 await page.evaluate(()=>window.playbackStarted);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.locator('#video-overlay').click();
 await expect(video).toHaveJSProperty('paused',true);
 await page.locator('#tweet-body').click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.locator('#video-overlay').click();
 await expect(video).toHaveJSProperty('paused',false);
 await page.evaluate(()=>window.playbackStarted);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.locator('#video-overlay').click();
 await expect(video).toHaveJSProperty('paused',true);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(await page.evaluate(()=>window.playbackError)).toBeUndefined();
 // A silent seekable media fixture exercises Chrome's real metadata and play events.
 const bytes=8*8000*2;
 const wav=Buffer.alloc(44+bytes);
 wav.write('RIFF');wav.writeUInt32LE(36+bytes,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);
 wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(bytes,40);
 await page.route('https://video.twimg.com/test.wav',route=>route.fulfill({contentType:'audio/wav',body:wav}));
 await page.route('https://pbs.twimg.com/test.jpg',route=>route.abort());
 await page.evaluate(async()=>{
   const source=document.querySelector('video');
   source.srcObject.getTracks().forEach(track=>track.stop());
   source.srcObject=null;
   source.volume=.35;source.muted=true;
   source.src='https://video.twimg.com/test.wav';
   await new Promise(resolve=>source.onloadedmetadata=resolve);
   source.currentTime=2;
   document.addEventListener('bxl-reader-request',event=>{
     const {token,type}=JSON.parse(event.detail);
     if(type!=='open')return;
     const media=[{type:'video',url:'https://pbs.twimg.com/test.jpg',video:source.src}];
     document.dispatchEvent(new CustomEvent('bxl-reader-response',{detail:JSON.stringify({token,type:'data',posts:[{id:'123',handle:'writer',text:'Video',media}]})}));
   });
 });
 await page.locator('#video-overlay').click();
 await expect(video).toHaveJSProperty('paused',false);
 await page.evaluate(()=>window.playbackStarted);
 await page.locator('#tweet-body').click();
 const popup=page.locator('dialog video');
 await expect(page.locator('main video')).toHaveJSProperty('paused',true);
 await expect(popup).toHaveJSProperty('muted',true);
 await expect(popup).toHaveJSProperty('volume',.35);
 await expect(popup).toHaveJSProperty('paused',false);
 await expect.poll(()=>popup.evaluate(el=>el.currentTime)).toBeGreaterThan(2);
 await page.keyboard.press('Escape');
 await expect(popup).toHaveCount(0);
});

for(const width of [500,1440])test(`conversation popup keeps native scroll and focus at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.route('**/modal-test',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><html><body style="margin:0;min-height:3000px"><main data-bxl-grid style="padding-top:600px"><article data-testid="tweet" role="button"><a id="timestamp" href="/writer/status/123"><time>Today</time></a><p id="tweet-body">Open this tweet</p><button id="like">Like</button></article></main></body></html>`}));
 await page.goto('/modal-test');
 await page.addStyleTag({path:path.join(root,'tweet-modal.css')});
 await page.evaluate(catalog=>{
  document.documentElement.setAttribute('data-bxl-active','');document.documentElement.setAttribute('data-bxl-path',location.pathname);
  window.readerMessages=[];window.readerClosed=0;
  document.addEventListener('bxl-reader-request',e=>{
   const m=JSON.parse(e.detail);window.readerMessages.push(m);if(m.type==='close')window.readerClosed++;
   if(m.type==='open')window.readerReceive=payload=>document.dispatchEvent(new CustomEvent('bxl-reader-response',{detail:JSON.stringify({token:m.token,...payload})}));
  });
  window.chrome={runtime:{id:'test-extension'},i18n:{getMessage:(key,sub)=>catalog[key]?.message.replace('$1',sub)||key},storage:{local:{get:(_,cb)=>cb({enabled:true,tweetPopup:true})},onChanged:{addListener:fn=>window.readerSetting=fn}}};
 },JSON.parse(fs.readFileSync(path.join(root,'_locales/en/messages.json'),'utf8')));
 await page.addScriptTag({path:path.join(root,'tweet-modal.js')});
 await page.evaluate(()=>scrollTo(0,380));
 const before=await page.locator('#timestamp').boundingBox();
 const pagesBefore=page.context().pages().length;
 await page.mouse.click(before.x+5,before.y+5);
 await expect(page.getByRole('dialog')).toBeVisible();
 expect(await page.evaluate(()=>scrollY)).toBe(380);
 await page.route('https://pbs.twimg.com/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"/>'}));
 await page.evaluate(()=>window.readerReceive({type:'data',posts:[{id:'123',handle:'writer',text:'Photos',
   media:[1,2,3].map(n=>({type:'photo',url:'https://pbs.twimg.com/media/'+n+'.jpg?name=small'}))}]}));
 const photos=page.locator('.bxl-reader-media img');
 await expect(photos).toHaveCount(3);
 await photos.evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
 const [large,top,bottom]=await photos.evaluateAll(images=>images.map(img=>img.getBoundingClientRect().toJSON()));
 expect(large.right).toBeLessThan(top.left);
 expect(top.bottom).toBeLessThan(bottom.top);
 expect(large.bottom).toBeCloseTo(bottom.bottom,0);
 expect(bottom.right).toBeLessThanOrEqual(width);
 await photos.first().click();
 const viewer=page.locator('.bxl-photo-viewer');
 await expect(viewer).toBeVisible();
 await expect(viewer.locator('a')).toHaveAttribute('href','https://pbs.twimg.com/media/1.jpg?name=orig');
 await page.keyboard.press('ArrowRight');
 await expect(viewer.locator('span')).toHaveText('2 / 3');
 await viewer.locator('img').click();
 expect(await viewer.locator('img').evaluate(img=>img.width>innerWidth)).toBe(true);
 await viewer.locator('.bxl-photo-prev').click();
 await expect(viewer.locator('span')).toHaveText('1 / 3');
 await page.keyboard.press('Escape');
 await expect(viewer).toHaveCount(0);
 await expect(page.locator('#bxl-tweet-dialog')).toBeVisible();
 await expect(photos.first().locator('..')).toBeFocused();
 await page.evaluate(()=>window.readerReceive({type:'data',posts:[{id:'123',handle:'writer',name:'Writer',text:'Complete body\n'.repeat(60),lang:'ar'},{id:'456',handle:'reader',text:'Reply',replyTo:'123'},{id:'789',handle:'other',text:'Unrelated recommendation'}]}));
 await expect(page.locator('.bxl-reader-post')).toHaveCount(1);
 expect(page.context().pages().length).toBe(pagesBefore);
 expect(new URL(page.url()).pathname).toBe('/modal-test');
 const box=await page.getByRole('dialog').boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
 await expect(page.locator('dialog h2,dialog h3,.bxl-reader-more')).toHaveCount(0);
 await page.getByRole('button',{name:'Translate post',exact:true}).click();
 expect(await page.evaluate(()=>window.readerMessages.some(m=>m.type==='translate'))).toBe(true);
 await page.evaluate(()=>window.readerReceive({type:'translation',text:'Translated content'}));
 await expect(page.locator('.bxl-reader-text')).toHaveText('Translated content');
 await page.getByRole('button',{name:'Show original',exact:true}).click();
 await expect(page.locator('.bxl-reader-text')).toContainText('Complete body');
 expect(await page.evaluate(()=>scrollY)).toBe(380);
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 expect(await page.evaluate(()=>scrollY)).toBe(380);expect(await page.evaluate(()=>window.readerClosed)).toBe(1);await expect(page.locator('#timestamp')).toBeFocused();
 const after=await page.locator('#timestamp').boundingBox();expect(after.y).toBe(before.y);
 await page.locator('#tweet-body').evaluate(body=>{
   body.dataset.testid='tweetText';
   body.textContent='时间线上的译文';
   body.style.cssText='font:500 17px/23px Georgia;letter-spacing:.3px';
   document.body.insertAdjacentHTML('afterbegin','<div data-testid="tweetText" style="font:11px Arial">Another tweet</div>');
   body.insertAdjacentHTML('beforebegin','<div data-testid="User-Name"><span style="font:600 16px/21px Arial">Writer</span><span style="font:14px/19px Arial">@writer</span></div>');
   const user=document.querySelector('[data-testid="User-Name"]');
   user.style.display='flex';
   user.style.flexDirection=innerWidth<600?'column':'row';
   user.insertAdjacentHTML('beforebegin','<div data-testid="UserAvatar-Container-writer" style="border-radius:7px"><a role="link"><img style="width:36px;height:36px" src="https://pbs.twimg.com/profile_images/writer"></a></div>');
   user.firstChild.insertAdjacentHTML('afterend','<svg data-testid="icon-verified" aria-label="Verified" style="width:18px;height:18px;color:rgb(29,155,240);fill:currentColor"><path d="M0 0h20v20Z"/></svg>');
   body.insertAdjacentHTML('afterend','<div role="link"><div data-testid="User-Name"><span>Other</span><svg data-testid="icon-verified" aria-label="Gold"><linearGradient id="gold"><stop stop-color="gold"/></linearGradient><path fill="url(#gold)" d="M0 0h20v20Z"/></svg><span>@other</span></div><p data-testid="tweetText" style="font:13px/18px monospace">Quote</p></div>');
   body.insertAdjacentHTML('beforebegin','<button><span>显示原文</span></button>');
 });
 await page.locator('#tweet-body').click();
 await page.evaluate(()=>window.readerReceive({type:'data',posts:[{id:'123',handle:'writer',text:'Original',lang:'en',quote:{id:'456',handle:'other',text:'Quote'}}]}));
 const mainText=page.locator('.bxl-reader-post > .bxl-reader-text');
 const font=locator=>locator.evaluate(el=>{
   const s=getComputedStyle(el);
   return [s.fontFamily,s.fontSize,s.lineHeight,s.fontWeight,s.letterSpacing];
 });
 await expect(mainText).toHaveText('时间线上的译文');
 const byline=page.locator('.bxl-reader-post > .bxl-reader-author');
 await expect(byline.locator('strong')).toHaveText('Writer');
 await expect(byline.locator('img')).toHaveCSS('border-radius','7px');
 await expect(byline.locator('img')).toHaveCSS('width','36px');
 await expect(byline.getByRole('img',{name:'Verified'}).locator('path')).toHaveCSS('fill','rgb(29, 155, 240)');
 await expect(byline.locator('.bxl-reader-identity')).toHaveCSS('flex-direction',width<600?'column':'row');
 const quoteBadge=page.locator('.bxl-reader-quote .bxl-reader-verified');
 await expect(quoteBadge).toHaveAttribute('aria-label','Gold');
 await expect(quoteBadge.locator('stop')).toHaveCSS('stop-color','rgb(255, 215, 0)');
 await expect(quoteBadge.locator('path')).toHaveCSS('fill',/bxl-badge-/);
 expect(await font(mainText)).toEqual(await font(page.locator('#tweet-body')));
 expect(await font(page.locator('.bxl-reader-quote .bxl-reader-text'))).toEqual(await font(page.locator('[role="link"] p')));
 expect(await font(page.locator('.bxl-reader-post > a strong'))).toEqual(await font(page.locator('[data-testid="User-Name"] span').first()));
 expect(await font(page.locator('.bxl-reader-post > a .bxl-reader-handle'))).toEqual(await font(page.locator('[data-testid="User-Name"]').first().locator('span').last()));
 await page.locator('.bxl-reader-translate').click();
 await expect(mainText).toHaveText('Original');
 expect(await font(mainText)).toEqual(await font(page.locator('#tweet-body')));
 await page.locator('.bxl-reader-quote .bxl-reader-text').click();
 await expect(page.locator('.bxl-reader-original')).toHaveAttribute('href',/other\/status\/456$/);
 await page.evaluate(()=>window.readerReceive({type:'data',posts:[{id:'456',handle:'other',text:'Full quoted content',lang:'en'}]}));
 await expect(mainText).toHaveText('Full quoted content');
 await page.locator('.bxl-reader-back').click();
 await expect(mainText).toHaveText('Original');
 await expect(page.locator('.bxl-reader-quote')).toBeFocused();
 await expect(page.locator('.bxl-reader-back')).toBeHidden();
 await page.evaluate(()=>window.readerSetting({tweetPopup:{newValue:false}},'local'));
 await expect(page.getByRole('dialog')).toHaveCount(0);expect(await page.evaluate(()=>window.readerClosed)).toBe(2);
});

test('reader restores each post and delegates actions to the current grid card',async({page})=>{
 await page.route('**/reader-actions',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><main data-bxl-grid>
 <article data-testid="tweet"><a href="/writer/status/123"><time>Today</time></a><p id="body1">One</p>
 <div role="group"><button data-testid="reply">Reply</button><button data-testid="retweet">Repost</button>
 <button data-testid="like" aria-label="Like">10</button><button data-testid="bookmark">Bookmark</button></div></article>
 <article data-testid="tweet"><a href="/writer/status/456"><time>Yesterday</time></a><p id="body2">Two</p></article>
 </main>`}));
 await page.goto('/reader-actions');
 await page.addStyleTag({path:path.join(root,'tweet-modal.css')});
 await page.evaluate(()=>{
   document.documentElement.dataset.bxlActive='';
   document.documentElement.dataset.bxlPath=location.pathname;
   window.chrome={runtime:{id:'test'},i18n:{getMessage:k=>k},storage:{local:{get:(_,cb)=>cb({enabled:true,tweetPopup:true})},onChanged:{addListener(){}}}};
   document.addEventListener('bxl-reader-request',e=>{
     const {token,id,type}=JSON.parse(e.detail);
     if(type==='open')document.dispatchEvent(new CustomEvent('bxl-reader-response',{detail:JSON.stringify({token,type:'data',posts:[{id,handle:'writer',text:'Line\n'.repeat(180),long:true}]})}));
   });
   document.querySelector('[data-testid=like]').onclick=e=>{
     const button=e.currentTarget;
     button.dataset.testid='unlike';button.textContent='11';button.setAttribute('aria-label','Unlike');
   };
   document.querySelector('[data-testid=bookmark]').onclick=e=>e.currentTarget.dataset.testid='removeBookmark';
   document.querySelector('[data-testid=retweet]').onclick=e=>{
     const source=e.currentTarget,menu=document.createElement('div');
     menu.setAttribute('role','menu');menu.innerHTML='<button>Confirm repost</button>';
     menu.firstChild.onclick=()=>{source.dataset.testid='unretweet';menu.remove();};
     document.body.append(menu);
   };
   document.querySelector('[data-testid=reply]').onclick=()=>document.body.dataset.reply='opened';
 });
 await page.addScriptTag({path:path.join(root,'tweet-modal.js')});
 const dialog=page.locator('#bxl-tweet-dialog');
 const bar=dialog.locator('.bxl-reader-actions');
 const top=()=>dialog.evaluate(el=>el.scrollTop);
 await page.locator('#body1').click();
 await dialog.evaluate(el=>el.scrollTop=630);
 await page.keyboard.press('Escape');
 await page.locator('#body2').click();
 expect(await top()).toBe(0);
 await expect(bar).toBeHidden();
 await dialog.evaluate(el=>el.scrollTop=210);
 await page.keyboard.press('Escape');
 await page.locator('#body1').click();
 expect(await top()).toBe(630);
 expect(await top()).toBe(630);
 await bar.locator('[data-action=like]').click();
 await expect(page.locator('[data-testid=unlike]')).toHaveText('11');
 await expect(bar.locator('[data-action=like]')).toHaveAttribute('aria-pressed','true');
 await expect(bar.locator('[data-action=like]')).toContainText('11');
 expect(await top()).toBe(630);
 await bar.locator('[data-action=bookmark]').click();
 await expect(bar.locator('[data-action=bookmark]')).toHaveAttribute('aria-pressed','true');
 await page.locator('[data-testid=removeBookmark]').evaluate(el=>el.dataset.testid='bookmark');
 await expect(bar.locator('[data-action=bookmark]')).toHaveAttribute('aria-pressed','false');
 expect(await top()).toBe(630);
 await bar.locator('[data-action=retweet]').click();
 await expect(dialog).toBeHidden();
 await expect(page.locator('[data-testid=retweet]')).toHaveCount(1);
 await page.getByText('Confirm repost').click();
 await expect(dialog).toBeVisible();
 await expect(bar.locator('[data-action=retweet]')).toHaveAttribute('aria-pressed','true');
 expect(await top()).toBe(630);
 await bar.locator('[data-action=reply]').click();
 await expect(dialog).toHaveCount(0);
 await expect(page.locator('body')).toHaveAttribute('data-reply','opened');
 await page.locator('#body2').click();
 expect(await top()).toBe(210);
});

test('instant preview keeps the reading line and reserves photo height before download',async({page})=>{
 await page.route('**/preview-reader',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
 <main data-bxl-grid><article data-testid="tweet"><a href="/writer/status/123"><time>Now</time></a>
 <div data-testid="tweetText" style="white-space:pre-wrap">${'Preview line\n'.repeat(70)}</div>
 <button data-testid="tweet-text-show-more-link">More</button>
 <div data-testid="tweetPhoto"><img width="300" height="200" src="https://pbs.twimg.com/media/preview"></div>
 </article></main>`}));
 await page.route('https://pbs.twimg.com/media/preview',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>'}));
 let release;
 const wait=new Promise(resolve=>release=resolve);
 await page.route('https://pbs.twimg.com/media/full',async route=>{
   await wait;
   await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"/>'});
 });
 await page.goto('/preview-reader');
 await page.addStyleTag({path:path.join(root,'tweet-modal.css')});
 await page.evaluate(()=>{
   document.documentElement.dataset.bxlActive='';
   document.documentElement.dataset.bxlPath=location.pathname;
   window.chrome={runtime:{id:'test'},i18n:{getMessage:k=>k},storage:{local:{get:(_,cb)=>cb({enabled:true,tweetPopup:true})},onChanged:{addListener(){}}}};
   document.addEventListener('bxl-reader-request',event=>{
     const {token}=JSON.parse(event.detail);
     window.completePost=()=>document.dispatchEvent(new CustomEvent('bxl-reader-response',{detail:JSON.stringify({token,type:'data',posts:[{
       id:'123',handle:'writer',lang:'ja',long:true,text:'Preview line\n'.repeat(70)+'Full ending',
       media:[{type:'photo',url:'https://pbs.twimg.com/media/full',width:1200,height:800}]
     }]})}));
   });
 });
 await page.addScriptTag({path:path.join(root,'tweet-modal.js')});
 await page.locator('time').click();
 const dialog=page.locator('dialog'),body=dialog.locator('.bxl-reader-text'),photo=dialog.locator('.bxl-reader-media img');
 await expect(body).toContainText('Preview line');
 await expect(photo).toHaveAttribute('src',/preview$/);
 await dialog.evaluate(el=>el.scrollTop=380);
 const before=await body.boundingBox();
 await page.evaluate(()=>window.completePost());
 await expect(body).toContainText('Full ending');
 expect((await body.boundingBox()).y).toBeCloseTo(before.y,0);
 await dialog.evaluate(el=>el.scrollTop=el.scrollHeight);
 const box=await photo.boundingBox();
 expect(box.height).toBeCloseTo(box.width*2/3,0);
 expect(await photo.evaluate(img=>img.complete)).toBe(false);
 release();
 await photo.evaluate(img=>img.decode());
 expect(await photo.boundingBox()).toEqual(box);
});
