/* Full-feed, acreage-ranked wildfire comparisons. The current map viewport is never used. */
'use strict';
(()=>{
 const endpoint=window.FIRECON_CONFIG.perimeterEndpoint||'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';
 const MAX_RESPONSE=24*1024*1024, MAX_RECORDS=10000, MAX_VERTICES=50000;
 const el=(tag,cls,t)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(t!==undefined)n.textContent=t;return n};
 const svg=(tag,attrs={},t)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(t!==undefined)n.textContent=t;return n};
 const nfmt=v=>Number.isFinite(v)?fmt(v):'n/a', valid=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v)), prop=f=>f.properties||f.attributes||{};
 const oid=f=>prop(f).OBJECTID??prop(f).ObjectId??prop(f).objectid??f.id;
 const label=f=>String(prop(f).poly_IncidentName||prop(f).attr_IncidentName||'Unnamed wildfire');
 const state=f=>String(prop(f).attr_POOState||'');
 function area(f){for(const k of ['poly_GISAcres','poly_Acres_AutoCalc','attr_IncidentSize']){const v=prop(f)[k];if(valid(v)&&+v>0)return {acres:+v,area_field:k}}return null}
 function incidentKey(f){const p=prop(f);for(const field of ['attr_IrwinID','poly_IRWINID','poly_IrwinID','attr_UniqueFireIdentifier','poly_UniqueFireIdentifier']){const k=Object.keys(p).find(k=>k.toLowerCase()===field.toLowerCase()),v=String(k?p[k]??'':'').trim().toLowerCase().replace(/[{}]/g,'');if(v&&v!=='00000000-0000-0000-0000-000000000000'&&v!=='null')return 'incident:'+v}return 'record:'+String(oid(f))}
 const time=f=>prop(f).poly_PolygonDateTime??prop(f).poly_DateCurrent??prop(f).attr_ModifiedOnDateTime_dt??null;
 let result=null,job=null,ctl=null,token=0,working=false;
 function assertActive(mine){if(mine!==token||ctl?.signal.aborted)throw new DOMException('Cancelled','AbortError')}
 function update(){const ready=!!meta&&!!date; $('largestRun').disabled=!ready||working;$('largestCancel').hidden=!working;$('largestProgress').hidden=!working;$('largestResults').disabled=!result||working;for(const id of ['largestN','largestScope','largestSource','largestThreshold','largestBreak1','largestBreak2','largestBreak3'])$(id).disabled=working;note('largestDate','Selected raster: '+(date||'not ready'))}
 function status(t,e=false){note('largestStatus',t,e)}
 async function fetchJSON(url,signal){
  const local=new AbortController(),cancel=()=>local.abort();if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,30000);
  try{
   const r=await fetch(url,{credentials:'omit',cache:'no-store',signal:local.signal});
   if(!r.ok){r.body?.cancel().catch(()=>{});const e=Error('HTTP '+r.status);e.status=r.status;throw e}
   if(Number(r.headers.get('Content-Length'))>MAX_RESPONSE){r.body?.cancel().catch(()=>{});throw Error('Perimeter response exceeds the browser limit.')}
   const reader=r.body.getReader(),dec=new TextDecoder();let size=0,txt='';
   try{for(;;){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>MAX_RESPONSE){await reader.cancel();throw Error('Perimeter response exceeds the browser limit.')}txt+=dec.decode(v.value,{stream:true})}txt+=dec.decode()}finally{reader.releaseLock()}
   const data=JSON.parse(txt);if(data.error)throw Error(data.error.message||'Perimeter service request failed.');return data
  }catch(e){if(!signal.aborted&&e.name==='AbortError')throw Error('Perimeter request timed out. Try again.');throw e}finally{clearTimeout(timer);signal.removeEventListener('abort',cancel)}
 }
 const query=(params,signal)=>fetchJSON(endpoint+'?'+new URLSearchParams(params),signal);
 function geometryValid(g){return !!g&&['Polygon','MultiPolygon'].includes(g.type)&&Array.isArray(g.coordinates)&&g.coordinates.length}
 function overlaps(g,b){
  if(!b)return true;return (g.type==='Polygon'?[g.coordinates]:g.coordinates).some(poly=>{let w=Infinity,e=-Infinity,s=Infinity,n=-Infinity;for(const p of poly[0]||[]){w=Math.min(w,p[0]);e=Math.max(e,p[0]);s=Math.min(s,p[1]);n=Math.max(n,p[1])}return w<=b[2]&&e>=b[0]&&s<=b[3]&&n>=b[1]})
 }
 function countVertices(g){return (g.type==='Polygon'?[g.coordinates]:g.coordinates).reduce((a,p)=>a+p.reduce((b,r)=>b+r.length,0),0)}
 async function catalog(o,signal){
  let fs=[],capture=null;
  if(o.source==='snapshot'){
   let d;try{d=await fetchJSON(cloud.bucket+'/perimeters/'+o.day+'.geojson',signal)}catch(e){if([403,404].includes(e.status))throw Error('No archived perimeter snapshot for '+o.day+'. Choose another date or explicitly switch to current perimeters.');throw e}
   if(d.snapshot_date!==o.day||!d.captured_at||String(d.captured_at).slice(0,10)!==o.day||!Array.isArray(d.features))throw Error('Snapshot date or geometry metadata is invalid.');
   capture=d.captured_at;fs=d.features.filter(f=>geometryValid(f.geometry)&&overlaps(f.geometry,o.bounds));
   if(fs.length>MAX_RECORDS)throw Error('Snapshot contains too many features for this browser analysis.');
  }else{
   const where="attr_IncidentTypeCategory = 'WF'",spatial=o.bounds?{geometry:o.bounds.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects'}:{};
   const idResponse=await query({where,returnIdsOnly:'true',f:'json',...spatial},signal);
   if(!Array.isArray(idResponse.objectIds)&&idResponse.objectIds!==null)throw Error('The perimeter feed did not return a complete feature-ID list.');
   const ids=[...new Set((idResponse.objectIds||[]).map(String))];if(ids.length>MAX_RECORDS)throw Error('More than '+MAX_RECORDS+' records in this area. Choose the FIRECON raster extent.');
   for(let i=0;i<ids.length;i+=100){
    status('Checking reported fire sizes · '+Math.min(i+100,ids.length)+' / '+ids.length);
    const batch=ids.slice(i,i+100),d=await query({objectIds:batch.join(','),outFields:'*',returnGeometry:'false',f:'json'},signal);
    if(!Array.isArray(d.features)||d.exceededTransferLimit)throw Error('The service returned an incomplete metadata batch.');
    const got=new Set(d.features.map(f=>String(oid(f)))),requested=new Set(batch);if(batch.some(id=>!got.has(id)))throw Error('The current feed changed during ranking. Refresh and try again.');
    fs.push(...d.features.filter(f=>requested.has(String(oid(f)))))
   }
  }
  // Use a stable incident identifier where provided. For older snapshots only OBJECTID may be available.
  const ranked=new Map();let omitted=0,duplicates=0;
  for(const f of fs){
   const a=area(f),id=oid(f);if(!a||id==null){omitted++;continue}
   const key=incidentKey(f),old=ranked.get(key),item={f,id:String(id),key,name:label(f),state:state(f),timestamp:time(f),...a};
   if(old)duplicates++;
   if(!old||item.acres>old.acres||item.acres===old.acres&&item.id.localeCompare(old.id)<0)ranked.set(key,item);
  }
  const items=[...ranked.values()].sort((a,b)=>b.acres-a.acres||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {items:items.slice(0,o.n).map((r,i)=>({...r,rank:i+1})),eligible:items.length,omitted,duplicates,records:fs.length,capture,recordFallback:items.some(r=>r.key.startsWith('record:'))}
 }
 async function getGeometry(r,o,signal){
  let f=r.f;
  if(o.source==='live'){
   const d=await query({objectIds:r.id,outFields:'*',outSR:'4326',returnGeometry:'true',f:'geojson'},signal);
   f=d.features?.find(f=>String(oid(f))===r.id);if(!f)throw Error('Full perimeter no longer available.');
   if(r.timestamp!=null&&time(f)!=null&&String(r.timestamp)!==String(time(f)))throw Error('The perimeter changed after ranking. Rerun to use the new geometry.');
  }
  if(!geometryValid(f.geometry))throw Error('No valid polygon geometry.');
  if(countVertices(f.geometry)>MAX_VERTICES)throw Error('Perimeter exceeds 50,000 vertices.');
  return f.geometry
 }
 function readOptions(){
  if(!date||!meta)throw Error('Choose a published raster first.');
  const n=Number($('largestN').value),threshold=Number($('largestThreshold').value),bins=['largestBreak1','largestBreak2','largestBreak3'].map(id=>$(id).value.trim()===''?NaN:Number($(id).value));
  if(!Number.isInteger(n)||n<1||n>50)throw Error('Enter a whole number between 1 and 50.');
  if(!$('largestThreshold').value.trim()||!Number.isFinite(threshold)||!bins.every(Number.isFinite)||!(bins[0]<bins[1]&&bins[1]<bins[2]))throw Error('Enter a finite threshold and three increasing score cuts.');
  const scope=$('largestScope').value,bounds=scope==='extent'?meta.bounds.slice():null;
  if(bounds&&(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)))throw Error('Cannot locate the selected raster extent.');
  const pal=colors[$('palette').value==='exceedance'?'fire':$('palette').value]||colors.fire;
  return {day:date,revision:cloud.rec(date).revision,n,threshold,bins,scope,bounds,source:$('largestSource').value,classColors:Array.from({length:4},(_,i)=>pal[Math.round(i*(pal.length-1)/3)])}
 }
 async function run(){
  if(working)return;let o,mine;
  try{
   o=readOptions();mine=++token;ctl=new AbortController();const signal=ctl.signal;working=true;result=null;update();status('Finding the largest reported wildfires across the selected extent…');$('largestProgress').removeAttribute('value');
   const c=await catalog(o,signal);assertActive(mine);if(!c.items.length)throw Error('No wildfires with reported positive acreage were found.');
   const rows=c.items.map(({f,...r})=>r);$('largestProgress').max=rows.length*3;$('largestProgress').value=0;let done=0;
   // Fetch full selected geometries, then determine the common level for all usable polygons.
   for(const [i,r] of rows.entries()){
    assertActive(mine);status('Loading perimeter '+(i+1)+' of '+rows.length+' · '+r.name);
    try{r.geometry=await getGeometry(c.items[i],o,signal)}catch(e){assertActive(mine);r.error=e.message}
    $('largestProgress').value=++done;
   }
   let plan=null;
   for(const r of rows){
    assertActive(mine);if(r.geometry){
     try{status('Checking sampling grid · '+r.name);job=cloud.strategyPlan(o.day,[r.geometry],o.revision);const p=await job.promise;assertActive(mine);if(!plan||p.level>plan.level)plan=p}
     catch(e){assertActive(mine);r.error=e.message}finally{if(mine===token)job=null}
    }$('largestProgress').value=++done
   }
   for(const [i,r] of rows.entries()){
    assertActive(mine);status('Analyzing fire '+(i+1)+' of '+rows.length+' · '+r.name);
    if(!r.error&&r.geometry&&plan){
     try{job=cloud.strategyJob(o.day,r.geometry,o.threshold,o.bins,plan.level,o.revision,{name:r.name,source:o.source==='live'?'Current NIFC WFIGS':'Archived NIFC snapshot'});const d=await job.promise;assertActive(mine);const {geometry,coordinates,histogram,samples,...stats}=d;r.stats=stats}
     catch(e){assertActive(mine);r.error=e.message}finally{if(mine===token)job=null}
    }$('largestProgress').value=++done;
   }
   assertActive(mine);if(cloud.rec(o.day).revision!==o.revision)throw Error('The raster revision changed while analyzing. Run again.');
   result={o,rows,plan,c:{eligible:c.eligible,omitted:c.omitted,duplicates:c.duplicates,records:c.records,capture:c.capture,recordFallback:c.recordFallback}};working=false;update();status('Completed '+rows.filter(r=>r.stats?.count>0).length+' of '+rows.length+' fires with valid scores. Open the charts to compare.');render();$('largestReport').showModal();$('largestReport').scrollTop=0
  }catch(e){if(mine!==undefined&&mine!==token)return;working=false;job=null;ctl=null;update();status(e.message,true)}
 }
 function metric(r,k){return k==='acres'?r.acres:r.stats?.[k]}
 function colorContrast(hex){const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#111':'#fff'}
 function fireName(r){
  const b=el('button','fire-name',r.rank+'. '+r.name+(r.state?' · '+r.state:''));b.title=b.textContent+' · '+fmt(r.acres)+' reported acres';b.disabled=!r.geometry;b.onclick=()=>{
   $('largestReport').close();window.workspaceUI?.show('largestPane');if(date!==result.o.day)selectDate(result.o.day);
   useFireGeometry(r.geometry,{name:r.name,source:result.o.source==='live'?'Current NIFC WFIGS':'NIFC snapshot '+result.o.day,timestamp:r.timestamp,id:r.id});
   const bounds=L.geoJSON(r.geometry).getBounds();if(bounds.isValid())map.fitBounds(bounds,{padding:[35,35],maxZoom:16,animate:false})
  };return b
 }
 function stale(o){try{return cloud.rec(o.day).revision!==o.revision}catch{return true}}
 function render(){
  if(!result)return;const {o,rows,plan,c}=result,k=$('largestMetric').value,ordered=rows.slice(),mLabel=$('largestMetric').selectedOptions[0].text;
  if($('largestOrder').value==='metric')ordered.sort((a,b)=>(Number.isFinite(metric(b,k))?metric(b,k):-Infinity)-(Number.isFinite(metric(a,k))?metric(a,k):-Infinity)||a.rank-b.rank);
  const good=rows.filter(r=>r.stats?.count>0),issues=rows.filter(r=>r.error).length;
  note('largestReportSub',rows.length+' of '+c.eligible+' eligible records · raster '+o.day+' · '+(o.source==='snapshot'?'Snapshot '+c.capture:'Current reported perimeters')+' · '+(o.scope==='extent'?'Entire raster extent':'Entire available feed'));
  const messages=[stale(o)?'The published source revision has changed or is unavailable. Rerun for current values.':'',plan?(plan.native?'Native source grid':'Common overview grid (approximate)')+' · '+plan.resolution.map(fmt).join(' × ')+' '+plan.crs+' source units.':'No common sampling grid available.',c.omitted?c.omitted+' record(s) omitted for missing acreage or ID.':'',c.duplicates?c.duplicates+' duplicate stable incident ID records grouped by largest reported area.':'',c.recordFallback?'Where a stable incident identifier was unavailable, the perimeter record ID was used; duplicate incidents may remain.':'',issues?issues+' perimeter(s) could not be analyzed; details below.':'',o.source==='live'?'Current boundaries may be newer than the raster.':''].filter(Boolean);
  note('largestReportNotice',messages.join(' '));
  $('largestSummary').replaceChildren(makeMetric('Fires with valid scores',good.length+' / '+rows.length),makeMetric('Largest reported fire',fmt(rows[0].acres)+' ac'),makeMetric('Threshold','≥ '+fmt(o.threshold)),makeMetric('Sampling',plan?(plan.native?'Native':'Overview'):'Unavailable'));
  const values=ordered.map(r=>metric(r,k)).filter(Number.isFinite),pct=k.endsWith('_percent');let lo=pct?0:Math.min(0,...values),hi=pct?100:Math.max(0,...values);if(hi===lo)hi=lo+1;
  const bars=$('largestBars');bars.replaceChildren(el('p','overview-legend',mLabel+' · scale '+fmt(lo)+' to '+fmt(hi)));
  for(const r of ordered){
   const v=metric(r,k),row=el('div','overview-row'),track=el('div','bar-track'),num=el('span','bar-number',Number.isFinite(v)?nfmt(v)+(pct?'%':k==='acres'?' ac':''):'n/a');row.append(fireName(r),track,num);
   if(Number.isFinite(v)){const bar=el('div','bar-value'),start=(0-lo)/(hi-lo)*100,end=(v-lo)/(hi-lo)*100;bar.style.position='absolute';bar.style.left=Math.min(start,end)+'%';bar.style.width=Math.abs(end-start)+'%';track.append(bar);track.title=mLabel+': '+nfmt(v)}
   else{track.append(el('div','bar-nd',r.error?'Unavailable':'NoData'));track.title=r.error||'No valid raster values'}
   bars.append(row)
  }
  const legend=$('largestClassLegend'),dist=$('largestDistribution');legend.replaceChildren();dist.replaceChildren();const labels=['< '+fmt(o.bins[0]),fmt(o.bins[0])+' to < '+fmt(o.bins[1]),fmt(o.bins[1])+' to < '+fmt(o.bins[2]),'≥ '+fmt(o.bins[2])];
  labels.forEach((t,i)=>{const wrap=el('span','legend-entry'),sw=el('span','strategy-swatch');sw.style.background=o.classColors[i];wrap.append(sw,document.createTextNode(t));legend.append(wrap)});
  for(const r of ordered){
   const row=el('div','overview-row'),bar=el('div','distribution-bar');row.append(fireName(r),bar,el('span','bar-number',r.stats?.count?nfmt(r.stats.count)+' cells':'n/a'));
   if(r.stats?.count&&r.stats.class_counts)r.stats.class_counts.forEach((n,i)=>{if(!n)return;const pc=n/r.stats.count*100,part=el('div','distribution-part',pc>=19?pc.toFixed(0)+'%':'');part.style.width=pc+'%';part.style.background=o.classColors[i];part.style.color=colorContrast(o.classColors[i]);part.title=labels[i]+': '+pc.toFixed(1)+'%';bar.append(part)});else bar.append(el('span','no-values',r.error?'Unavailable':'NoData'));
   dist.append(row)
  }
  drawScatter(rows);const table=$('largestTable');table.replaceChildren();const head=table.createTHead().insertRow();for(const title of ['Rank','Fire','State','Reported acres','Mean','Median','P10','P90','≥ threshold','Valid cells','Valid %','Grid / status']){const th=el('th','',title);th.scope='col';head.append(th)}
  const body=table.createTBody();for(const r of ordered){const tr=body.insertRow();tr.insertCell().textContent=r.rank;tr.insertCell().append(fireName(r));for(const v of [r.state||'n/a',nfmt(r.acres),nfmt(r.stats?.mean),nfmt(r.stats?.median),nfmt(r.stats?.p10),nfmt(r.stats?.p90),nfmt(r.stats?.above_threshold_percent),nfmt(r.stats?.count),nfmt(r.stats?.valid_percent),r.error|| (r.stats?.count?(r.stats.sampled?'Overview':'Native'):'No valid values')])tr.insertCell().textContent=v}
 }
 function drawScatter(rows){
  const s=$('largestScatter');s.replaceChildren();const pts=rows.filter(r=>r.acres>0&&Number.isFinite(r.stats?.mean));
  if(!pts.length){s.append(svg('text',{x:35,y:100,fill:'#a8bbc6'},'No valid fire scores to plot.'));return}
  let a=Math.log10(Math.min(...pts.map(r=>r.acres))),b=Math.log10(Math.max(...pts.map(r=>r.acres))),lo=Math.min(...pts.map(r=>r.stats.mean)),hi=Math.max(...pts.map(r=>r.stats.mean));if(a===b){a-=.1;b+=.1}if(lo===hi){lo-=.5;hi+=.5}
  const W=770,H=300,l=63,rr=23,t=22,bot=45,x=v=>l+(Math.log10(v)-a)/(b-a)*(W-l-rr),y=v=>H-bot-(v-lo)/(hi-lo)*(H-t-bot);
  for(let i=0;i<5;i++){const log=a+(b-a)*i/4,v=lo+(hi-lo)*i/4,xx=x(10**log),yy=y(v);s.append(svg('line',{x1:xx,x2:xx,y1:t,y2:H-bot,stroke:'#334854'}),svg('line',{x1:l,x2:W-rr,y1:yy,y2:yy,stroke:'#334854'}),svg('text',{x:xx,y:H-bot+16,fill:'#a8bbc6','text-anchor':'middle','font-size':10},fmt(10**log)),svg('text',{x:l-7,y:yy+4,fill:'#a8bbc6','text-anchor':'end','font-size':10},fmt(v)))}
  s.append(svg('text',{x:(l+W-rr)/2,y:H-8,'text-anchor':'middle',fill:'#b8ccd2','font-size':12},'Reported acres (log scale)'),svg('text',{x:15,y:145,transform:'rotate(-90 15 145)','text-anchor':'middle',fill:'#b8ccd2','font-size':12},'Mean FIRECON score'));
  for(const r of pts){const dot=svg('circle',{cx:x(r.acres),cy:y(r.stats.mean),r:6,fill:'#92d8c9',stroke:'#102029','stroke-width':1.5,tabindex:0,role:'button','aria-label':r.name+' '+fmt(r.acres)+' acres; mean '+fmt(r.stats.mean)});dot.append(svg('title',{},r.name+' · '+fmt(r.acres)+' acres · mean '+fmt(r.stats.mean)));dot.style.cursor='pointer';dot.addEventListener('click',()=>fireName(r).click());dot.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fireName(r).click()}});s.append(dot)}
 }
 const exportCell=v=>typeof v==='string'&&/^[=+@\-\t\r]/.test(v)?"'"+v:v;
 $('largestCSV').onclick=()=>{
  if(!result)return;const {o,rows,plan,c}=result,fields=['mean','median','std','min','max','p10','p25','p75','p90','above_threshold_count','above_threshold_percent','count','selected_cells','valid_percent','valid_area_km2','above_threshold_area_km2'];
  const headers=['rank','fire_name','state','object_id','incident_key','reported_acres','reported_area_field','perimeter_timestamp','perimeter_source','snapshot_capture','scope','raster_date','raster_revision','crs','grid_x','grid_y','sampling_level','threshold','cut_1','cut_2','cut_3','class_count_1','class_count_2','class_count_3','class_count_4',...fields,'error'];
  const data=[headers,...rows.map(r=>[r.rank,r.name,r.state,r.id,r.key,r.acres,r.area_field,r.timestamp,o.source,c.capture,o.scope,o.day,o.revision,plan?.crs,...(plan?.resolution||[null,null]),plan?.level,o.threshold,...o.bins,...(r.stats?.class_counts||[null,null,null,null]),...fields.map(k=>r.stats?.[k]),r.error||(!r.stats?.count?'No valid values':'')])];save(csv(data.map(r=>r.map(exportCell))),'FIRECON_largest_fires_'+o.day+'.csv','text/csv')
 };
 $('largestGeoJSON').onclick=()=>{if(!result)return;save(JSON.stringify({type:'FeatureCollection',features:result.rows.filter(r=>r.geometry).map(r=>({type:'Feature',geometry:r.geometry,properties:{rank:r.rank,name:r.name,reported_acres:r.acres,area_field:r.area_field,object_id:r.id,raster_date:result.o.day,raster_revision:result.o.revision,perimeter_source:result.o.source,perimeter_timestamp:r.timestamp,mean:r.stats?.mean??null,above_threshold_percent:r.stats?.above_threshold_percent??null,error:r.error||null}}))},null,2),'FIRECON_largest_fires_'+result.o.day+'.geojson','application/geo+json')};
 $('largestRun').onclick=run;$('largestCancel').onclick=()=>{++token;ctl?.abort();job?.cancel();job=null;working=false;result=null;update();status('Run cancelled. Change settings or run again.')};
 $('largestResults').onclick=()=>{if(result){render();$('largestReport').showModal();$('largestReport').scrollTop=0}};
 $('largestReportClose').onclick=()=>$('largestReport').close();$('largestMetric').onchange=render;$('largestOrder').onchange=render;
 $('largestSource').onchange=()=>note('largestSourceHint',$('largestSource').value==='snapshot'?'Uses only a perimeter file captured on the selected raster date. If no snapshot exists, the run stops.':'Current fire boundaries can be newer than the selected raster. Use archived snapshots for date-matched boundaries.');
 // One vertical scroll position for both aligned comparison charts on wide screens.
 for(const [a,b] of [['largestBars','largestDistribution'],['largestDistribution','largestBars']])$(a).addEventListener('scroll',()=>{if(matchMedia('(min-width:781px)').matches&&Math.abs($(b).scrollTop-$(a).scrollTop)>1)$(b).scrollTop=$(a).scrollTop});
 window.largestUI={dateChanged:update,clear(){++token;ctl?.abort();job?.cancel();job=null;working=false;result=null;if($('largestReport').open)$('largestReport').close();update();status('Choose the number of fires to compare.')}};update()
})();
