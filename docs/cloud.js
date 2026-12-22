/* Browser-only storage adapter. Public endpoint and object names only; no credentials. */
'use strict';
window.cloud=(()=>{
 const cfg=window.FIRECON_CONFIG,bucket=cfg.bucket.replace(/\/+$/,'');
 const worker=new Worker('engine.js?v=2.0.0');
 let id=0,records=new Map(),catalogCache=null,checkedAt=0,requests=new Map(),temporal=new Map(),tileQueue=[],tileRunning=0,sourceLabel='public bucket';
 const filename=/^Firecon_Westwide_(\d{4})(\d{2})(\d{2})\.tiff?$/i;
 const encodePath=s=>s.split('/').map(encodeURIComponent).join('/');
 const makeDate=m=>m[1]+'-'+m[2]+'-'+m[3];
 function record(key,revision,size,modified){
  if(typeof key!=='string'||key.includes('..')||key.startsWith('/')||key.length>300)return null;
  const m=filename.exec(key.split('/').at(-1));if(!m||!Number.isFinite(Date.parse(makeDate(m)+'T00:00:00Z')))return null;
  // A COG prepared by the publisher in cog/ supersedes the original root object.
  return {date:makeDate(m),key,url:bucket+'/'+encodePath(key),revision:String(revision||key),size:Number(size)||0,modified:String(modified||""),priority:key.startsWith('cog/')?2:1};
 }
 async function get(url,options={}){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),20000);
  try{let r=await fetch(url,{...options,credentials:'omit',cache:'no-store',signal:ctl.signal});if(!r.ok){r.body?.cancel().catch(()=>{});throw Error('HTTP '+r.status)}return r}
  catch(e){throw Error(`${e.message}. Check public access and browser CORS.`)}finally{clearTimeout(timer)}
 }
 function install(list){
  let map=new Map();
  for(const r of list){if(!r)continue;let old=map.get(r.date);if(!old||r.priority>old.priority||(r.priority===old.priority&&r.modified>old.modified))map.set(r.date,r)}
  records=map;const dates=[...map.keys()].sort();return {dates,latest:dates.at(-1)||null,revisions:Object.fromEntries([...map].map(([d,r])=>[d,r.revision])),default_style:{lo:0,hi:100,palette:'fire'},pending_count:0,failed_count:0,active:null,source:sourceLabel};
 }
 async function listBucket(){
  const all=[];
  for(const prefix of ['Firecon_Westwide_','cog/']){const seen=new Set();let token='';
  for(let i=0;i<30;i++){
   const params=new URLSearchParams({'list-type':'2','max-keys':'1000',prefix});if(token)params.set('continuation-token',token);
   const res=await get(bucket+'?'+params);const xml=new DOMParser().parseFromString(await res.text(),'application/xml');
   if(xml.querySelector('parsererror')||xml.documentElement.localName!=='ListBucketResult')throw Error('Anonymous bucket listing not available.');
   for(const item of xml.getElementsByTagNameNS('*','Contents')){const field=k=>item.getElementsByTagNameNS('*',k)[0]?.textContent;all.push(record(field('Key'),[field('ETag'),field('LastModified'),field('Size')].join('|'),field('Size'),field('LastModified')))}
   const more=xml.getElementsByTagNameNS('*','IsTruncated')[0]?.textContent==='true';if(!more){token='';break}
   token=xml.getElementsByTagNameNS('*','NextContinuationToken')[0]?.textContent;if(!token||seen.has(token))throw Error('Bucket pagination did not advance.');seen.add(token)
  }if(token)throw Error('Archive exceeds listing limit. Publish catalog.json.');}return all;
 }
 async function loadManifest(){
  const res=await get(bucket+'/catalog.json');const json=await res.json();
  if(!Array.isArray(json.objects)||json.objects.length>40000)throw Error('Invalid public catalog.');
  return json.objects.map(o=>record(o.key,o.revision,o.size,o.modified))
 }
 async function seedList(){
  const known=(cfg.dates||[]).slice(0,20);
  const found=await Promise.all(known.map(async d=>{
   const key='Firecon_Westwide_'+d.replaceAll('-','')+'.tif';const r=record(key,key);
   try{const q=await get(r.url,{headers:{Range:'bytes=0-15'}});if(q.status!==206){q.body?.cancel().catch(()=>{});throw Error('Range not supported')}const cr=q.headers.get('Content-Range');if(!cr){q.body?.cancel().catch(()=>{});throw Error('Content-Range not exposed')}if(!/^bytes 0-15\/\d+$/.test(cr)){q.body?.cancel().catch(()=>{});throw Error('Invalid range')}
   const reader=q.body.getReader();let count=0;try{while(true){const n=await reader.read();if(n.done)break;count+=n.value.length;if(count>16){await reader.cancel();throw Error('Oversized range')}}}finally{reader.releaseLock()}if(count!==16)return null;return {...r,revision:cr}}
   catch(e){return null}
  }));return found.filter(Boolean)
 }
 async function catalog(force=false){
  if(catalogCache&&!force&&Date.now()-checkedAt<Math.max(15,cfg.refreshSeconds||120)*1000)return catalogCache;
  // Public listing is authoritative for newly completed uploads; the catalog is a portable fallback.
  let list,problem;
  try{list=await listBucket();sourceLabel='public archive'}catch(e){problem=e;try{list=await loadManifest();sourceLabel='published catalog'}catch(e2){list=await seedList();sourceLabel='known dates only';if(!list.length)throw Error('Cannot read public archive. '+problem.message+' Upload the first raster or catalog.json; confirm CORS.')}} 
  catalogCache=install(list);checkedAt=Date.now();return catalogCache
 }
 function run(op,data){
  let key=++id,resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});requests.set(key,{resolve,reject});worker.postMessage({id:key,op,data});
  return {promise,cancel(){if(requests.has(key)){worker.postMessage({id:key,op:'cancel'})}}}
 }
 worker.onmessage=e=>{const m=e.data,p=requests.get(m.id);if(!p)return;requests.delete(m.id);if(m.error)p.reject(new Error(m.error));else p.resolve(m.value)};
 worker.onerror=e=>{const msg='Raster worker failed: '+e.message;for(const p of requests.values())p.reject(new Error(msg));requests.clear()};
 const rec=d=>{const r=records.get(d);if(!r)throw Error('Raster date is not published.');return r};
 function requestInfo(d){return run('info',{rec:rec(d)}).promise}
 const checkRev=(r,rev)=>{if(rev&&rev!==r.revision)throw Error('Raster changed. Refresh and retry.');return r};
 const calDays=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000)+1;
 function validateStyle(p){if(!Number.isFinite(p.lo)||!Number.isFinite(p.hi)||p.hi<=p.lo)throw Error('Color maximum must exceed minimum.')}
 const palettes={change:['#24549b','#80bfd8','#f1f4ed','#e9a05c','#a92e3d'],mean:['#8f1735','#d65335','#f2a23a','#f6e8a1','#a1c9a0','#3d8297','#244b8a','#172554'],std:['#152235','#355b8e','#72c8ce','#f3e778','#ff932d'],persistence:['#172554','#385e83','#8bc4ad','#ffe59a','#c74639']};
 async function temporalMap(p){
  validateStyle(p);if(!Number.isFinite(p.threshold)||!Number.isFinite(p.min_coverage)||p.min_coverage<0||p.min_coverage>100)throw Error('Invalid threshold or minimum coverage.');
  if(p.mode.startsWith('rolling')){const days=Number(p.mode.slice(7)),end=new Date(p.end+'T00:00:00Z');end.setUTCDate(end.getUTCDate()-days+1);p.start=end.toISOString().slice(0,10)}
  if(p.start>p.end)throw Error('Start date must not follow end date.');
  let dates=[...records.keys()].sort().filter(d=>d>=p.start&&d<=p.end);
  if(p.mode==='change'){if(p.start===p.end||!records.has(p.start)||!records.has(p.end))throw Error('Choose two distinct published endpoints.');dates=[p.start,p.end]}
  if(!dates.length||dates.length>30)throw Error('Select 1–30 published dates for an interactive temporal map, or use regional time series for longer periods.');
  let bounds=null,unit=null,zooms=[];
  // Metadata only, no raster preload. Cache is bounded even with a long daily archive.
  for(const date of dates){const m=await requestInfo(date);if(unit!==null&&m.unit!==unit)throw Error('Source units differ across dates.');unit=m.unit;zooms.push(m.native_source_zoom);bounds=bounds?[Math.min(bounds[0],m.bounds[0]),Math.min(bounds[1],m.bounds[1]),Math.max(bounds[2],m.bounds[2]),Math.max(bounds[3],m.bounds[3])]:m.bounds}
  const scorePalette=Array.isArray(p.colors)&&p.colors.length>=2&&p.colors.length<=16?p.colors:null;const colors=palettes[p.mode==='change'||p.mode==='std'||p.mode==='persistence'?p.mode:'mean'];const mappedColors=(p.mode==='mean'||p.mode.startsWith('rolling'))&&scorePalette?scorePalette:colors,key=String(++id),d={...p,key,count:dates.length,calendar_days:calDays(p.start,p.end),bounds,unit:p.mode==='persistence'?'%':unit,colors:mappedColors,revisions:Object.fromEntries(dates.map(d=>[d,rec(d).revision])),native_source_zooms:zooms,records:dates.map(rec),temporal:true};
  temporal.set(key,d);while(temporal.size>4)temporal.delete(temporal.keys().next().value);return d;
 }
 async function request(path,options={}){
  const u=new URL(path,'https://firecon.invalid'),p=u.searchParams,parts=u.pathname.split('/').filter(Boolean),op=parts[1],date=parts[2],body=options.body?JSON.parse(options.body):{};
  if(op==='catalog')return catalog();
  if(op==='info')return requestInfo(date);
  if(op==='point')return run('point',{rec:rec(date),lon:+p.get('lon'),lat:+p.get('lat')}).promise;
  if(op==='stretch')return run('stretch',{rec:rec(date)}).promise;
  if(op==='analysis')return run('analysis',{rec:checkRev(rec(date),body.revision),coordinates:body.coordinates,geometry:body.geometry,selectionInfo:body.selectionInfo,threshold:body.threshold,mode:parts[3]}).promise;
  if(op==='square'||op==='download'){const d=date.replace(/\.tif$/,'');return run(op==='square'?'square':'export',{rec:checkRev(rec(d),p.get('rev')),lon:+p.get('lon'),lat:+p.get('lat'),side_km:+p.get('side_km')}).promise}
  if(op==='temporal'&&date==='map')return temporalMap(body);
  if(op==='temporal'&&date==='series'){const ds=[...records.keys()].sort().filter(d=>d>=body.start&&d<=body.end);if(ds.length!==1)throw Error('Request one published day per time-series computation.');const r=await run('analysis',{rec:rec(ds[0]),coordinates:body.coordinates,geometry:body.geometry,selectionInfo:body.selectionInfo,threshold:body.threshold,mode:body.mode}).promise;delete r.samples;delete r.coordinates;delete r.geometry;delete r.histogram;return {unit:r.unit,rows:[r]}}
  throw Error('Unknown browser operation.');
 }
 function drain(){
  // No more than 3 concurrently active map tiles; background range reads are separately bounded.
  while(tileRunning<3&&tileQueue.length){
   const task=tileQueue.shift();if(task.cancelled)continue;tileRunning++;
   const exec=run('tile',task.data);task.job=exec;
   exec.promise.then(r=>{if(!task.cancelled)task.finish(null,r)}).catch(e=>{if(!task.cancelled)task.finish(e)}).finally(()=>{tileRunning--;drain()})
  }
 }
 function grid(data,options){
  const layer=L.gridLayer({...options,updateWhenIdle:true,keepBuffer:1,updateWhenZooming:false,tileSize:256});
  const tasks=new Map(),modes=new Map();
  function updateMode(){const current=[...modes].filter(([k])=>k.startsWith(layer._tileZoom+'/')).map(([,v])=>v);layer.lastSampling=current.includes('mixed')||(current.includes('native')&&current.includes('overview'))?'mixed':current.includes('native')?'native':current.includes('overview')?'overview':''}
  layer.on('loading',()=>{layer.lastSampling='';});
  layer.createTile=(coord,done)=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=256;canvas.setAttribute('aria-hidden','true');const k=coord.z+'/'+coord.x+'/'+coord.y;
   const task={data:{...data,z:coord.z,x:coord.x,y:coord.y},cancelled:false,finish(error,r){
    tasks.delete(k);
    if(error){layer.lastError=error.message;done(error,canvas);return}
    canvas.getContext('2d').putImageData(new ImageData(r.rgba,256,256),0,0);modes.set(k,r.mixed?'mixed':r.level?'overview':'native');updateMode();
    if(typeof window.onFireconTile==='function')window.onFireconTile(r.metrics,layer.lastSampling);done(null,canvas)
   }};
   tasks.set(k,task);tileQueue.push(task);queueMicrotask(drain);return canvas
  };
  function cancel(task){if(!task)return;task.cancelled=true;task.job?.cancel();const i=tileQueue.indexOf(task);if(i>=0)tileQueue.splice(i,1)}
  layer.on('tileunload',e=>{const c=e.coords,k=c.z+'/'+c.x+'/'+c.y;cancel(tasks.get(k));tasks.delete(k);modes.delete(k);updateMode()});
  layer.on('remove',()=>{for(const task of tasks.values())cancel(task);tasks.clear();modes.clear()});
  return layer;
 }
 function strategyPlan(d,geometries,revision){return run('strategyPlan',{rec:checkRev(rec(d),revision),geometries})}
 function strategyJob(d,g,threshold,bins,level,revision,selectionInfo){
  return run('analysis',{rec:checkRev(rec(d),revision),coordinates:g.type==='Polygon'?g.coordinates[0].slice(0,3):g.coordinates[0][0].slice(0,3),geometry:g,level,bins,threshold,selectionInfo,mode:'region'});
 }
 return {bucket,catalog,request,rec,requestInfo,grid,strategyPlan,strategyJob,dailyLayer:(date,lo,hi,colors,mask,options)=>grid({records:[rec(date)],lo,hi,colors,mask},options),temporalLayer:(d,options)=>grid(d,options)};
})();
