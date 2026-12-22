/* Optional public-site analytics. No API key or visitor sign-in. */
'use strict';
(()=>{
 const cfg=window.FIRECON_CONFIG,code=String(cfg.analyticsSite||'').trim();
 if(!/^[a-z0-9][a-z0-9-]{1,62}$/i.test(code)||!['http:','https:'].includes(location.protocol)||['localhost','127.0.0.1'].includes(location.hostname))return;
 const host='https://'+code+'.goatcounter.com';
 note('analyticsNotice','This site uses GoatCounter, a privacy-oriented visitor analytics service. Visit counts are approximate; blockers may prevent recording. No analytics cookies are added by FIRECON.');
 const script=document.createElement('script');script.async=true;script.src='https://gc.zgo.at/count.js';script.setAttribute('data-goatcounter',host+'/count');document.head.appendChild(script);
 if(cfg.publicVisitorCount){
  let loaded=false;
  $('aboutOpen').addEventListener('click',async()=>{
   if(loaded)return;loaded=true;$('visitorCounter').hidden=false;note('visitorCount','Loading…');
   try{const r=await fetch(host+'/counter/TOTAL.json',{credentials:'omit'});if(!r.ok)throw Error('Counter unavailable');const d=await r.json();if(typeof d.count!=='string'&&typeof d.count!=='number')throw Error('Count unavailable');note('visitorCount',String(d.count))}
   catch{loaded=false;note('visitorCount','Count unavailable')}
  })
 }
})();
