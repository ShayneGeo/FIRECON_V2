/* FIRECON V2: multi-zone comparisons. All geometry and raster calculations remain in the browser. */
'use strict';
(()=>{
 const tool=window.turf,MAX_ZONES=16,MAX_JOBS=720,MAX_VERTICES=50000;
 const zoneColors=['#57d3ff','#ffb657','#a3e878','#f49bc3','#c5b1ff','#e5df79','#72dfc9','#ff938c'];
 const chartPalette=()=>{const pal=colors[qid('palette').value==='exceedance'?'fire':qid('palette').value]||colors.fire;return Array.from({length:4},(_,i)=>pal[Math.round(i*(pal.length-1)/3)])};
 const contrast=hex=>{const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#111':'#fff'};
 const zoneLayer=L.featureGroup().addTo(map);
 map.createPane('strategies');map.getPane('strategies').style.zIndex=420;map.getPane('strategies').style.pointerEvents='none';
 let zones=[],serial=0,catalog=null,study=null,pending=null,working=false,runToken=0,activeJob=null,result=null,stale=false,clearEpoch=0;
 const qid=id=>$(id),clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),clone=o=>JSON.parse(JSON.stringify(o)),nfmt=v=>Number.isFinite(v)?fmt(v):'—';
 const msg=(s,err=false)=>note('strategyMessage',s,err);
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
 const feature=(g,props={})=>({type:'Feature',geometry:g,properties:props});
 const ringOf=g=>g.type==='Polygon'?g.coordinates[0]:g.coordinates[0][0];
 const selected=()=>zones.filter(z=>z.included);
 const selectedCount=()=>selected().length;
 function validGeometry(g){
  if(!g||!['Polygon','MultiPolygon','LineString','MultiLineString'].includes(g.type))throw Error('Use Polygon, MultiPolygon, LineString or MultiLineString GeoJSON.');
  let n=0;
  const point=p=>{if(!Array.isArray(p)||p.length<2||typeof p[0]!=='number'||typeof p[1]!=='number'||!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>90)throw Error('Coordinates must be WGS84 longitude/latitude.');if(++n>MAX_VERTICES)throw Error('Geometry exceeds 50,000 vertices. Simplify or split the feature.');return [p[0],p[1]]};
  const path=(ps,closed=false)=>{if(!Array.isArray(ps)||ps.length<(closed?4:2))throw Error('Invalid geometry path.');const a=ps.map(point);if(closed&&(a[0][0]!==a.at(-1)[0]||a[0][1]!==a.at(-1)[1]))throw Error('Polygon rings must be closed.');for(let i=1;i<a.length;i++)if(Math.abs(a[i][0]-a[i-1][0])>180)throw Error('Antimeridian-crossing geometry is unsupported.');return a};
  const poly=p=>{if(!Array.isArray(p)||!p.length)throw Error('Empty polygon.');return p.map(r=>path(r,true))};
  let coordinates;if(g.type==='Polygon')coordinates=poly(g.coordinates);else if(g.type==='MultiPolygon')coordinates=g.coordinates.map(poly);else if(g.type==='LineString')coordinates=path(g.coordinates);else coordinates=g.coordinates.map(r=>path(r));
  if(!coordinates.length)throw Error('Empty geometry.');
  const out={type:g.type,coordinates};
  if(!tool.booleanValid(feature(out)))throw Error('Geometry is invalid or degenerate. Repair the feature before analysis.');
  return out;
 }
 const isLine=g=>g.type==='LineString'||g.type==='MultiLineString';
 function polygonOnly(f){if(!f||!['Polygon','MultiPolygon'].includes(f.geometry?.type))return null;const g=validGeometry(f.geometry);return tool.area(feature(g))>0?g:null}
 function bufferLine(g,radius){
  if(!Number.isFinite(radius)||radius<15||radius>10000)throw Error('Line radius must be 15–10,000 m on each side.');
  const b=polygonOnly(tool.buffer(feature(g),radius,{units:'meters',steps:12}));if(!b)throw Error('Line buffer is empty.');return b
 }
 function newZone(g,name,kind,source={},radius=null){
  const orig=validGeometry(g),line=isLine(orig);const geometry=line?bufferLine(orig,radius):orig;
  return {id:'z'+(++serial),name:String(name||'Zone '+serial).slice(0,80),kind:String(kind||'Custom zone').slice(0,60),geometry,original:line?orig:null,radius:line?radius:null,source:source&&typeof source==='object'?clone(source):{},color:zoneColors[(serial-1)%zoneColors.length],dash:['','7 4','2 4','11 4 2 4'][Math.floor((serial-1)/zoneColors.length)%4],included:true}
 }
 function disposeResult(reason){
  ++runToken;activeJob?.cancel();activeJob=null;working=false;result=null;stale=false;
  if(qid('strategyReport').open)qid('strategyReport').close();
  if(reason)msg(reason);updateControls()
 }
 function updateControls(){
  const n=selectedCount(),ready=!!meta&&!!date&&n>0&&!working,has=zones.length>0;
  note('strategyCount',n+' / '+zones.length);
  qid('strategyRunDaily').disabled=!ready;
  qid('strategyRunSeason').disabled=!ready||!catalog?.dates.length;
  qid('strategyViewResults').disabled=!result||working;
  qid('strategyFit').disabled=!has;qid('strategyGeoJSON').disabled=!has;
  qid('strategyClear').disabled=!has;
  qid('strategyCancel').hidden=!working;qid('strategyProgress').hidden=!working;
  qid('addStrategySelection').disabled=!coords.length||!['region','line'].includes(shapeMode);
  qid('startPerimeterStudy').hidden=!(shapeMode==='region'&&coords.length);
  qid('strategyUseSelection').disabled=!coords.length||!['region','line'].includes(shapeMode);
  qid('strategyUsePerimeter').disabled=!(shapeMode==='region'&&coords.length);qid('objectiveUseCurrent').disabled=qid('strategyUsePerimeter').disabled; qid('strategyAnalyzePerimeter').disabled=!meta||!date||!study||working;window.objectiveUI?.update(n,zones.length,working);
 }
 function drawZones(){
  zoneLayer.clearLayers();
  if(!qid('strategyVisible').checked)return;
  for(const z of zones){
   L.geoJSON(z.geometry,{pane:'strategies',interactive:false,style:{color:z.color,weight:z.included?3:1.5,fillOpacity:z.included?.075:0,dashArray:z.dash||null,opacity:z.included?.95:.45}}).addTo(zoneLayer);
   if(z.original)L.geoJSON(z.original,{pane:'strategies',interactive:false,style:{color:z.color,weight:2,dashArray:'4 4',opacity:.8}}).addTo(zoneLayer)
  }
 }
 function zoom(z){const b=L.geoJSON(z.geometry).getBounds();if(b.isValid())map.fitBounds(b,{padding:[35,35],maxZoom:16,animate:false})}
 function renderZones(){
  const list=qid('strategyZones');list.replaceChildren();
  if(!zones.length)list.append(el('p','hint','No zones yet. Draw a polygon, create a line corridor, or import GeoJSON.'));
  for(const z of zones){
   const card=el('div','strategy-zone-card'),top=el('div','strategy-zone-name'),check=el('input');check.type='checkbox';check.checked=z.included;check.setAttribute('aria-label','Include '+z.name+' in comparison');check.onchange=()=>{z.included=check.checked;disposeResult('Comparison set changed. Rerun analysis.');drawZones();updateControls()};
   const sw=el('span','strategy-swatch');sw.style.background=z.color;
   const name=el('input');name.type='text';name.value=z.name;name.maxLength=80;name.setAttribute('aria-label','Zone name');name.onchange=()=>{z.name=name.value.trim()||z.name;name.value=z.name;disposeResult('Zone renamed. Rerun analysis.');renderZones()};
   top.append(check,sw,name);card.append(top);
   const area=tool.area(feature(z.geometry))/1e6;card.append(el('div','strategy-zone-meta',z.kind+' · '+fmt(area)+' km²'+(z.radius!==null?' · '+fmt(z.radius)+' m radius':'')));
   const btns=el('div','strategy-zone-actions');const zoomBtn=el('button','','Zoom');zoomBtn.onclick=()=>zoom(z);btns.append(zoomBtn);
   if(!z.original){const studyBtn=el('button','','Study');studyBtn.onclick=()=>{openStudy({geometry:clone(z.geometry),name:z.name,source:clone(z.source)})};btns.append(studyBtn)}
   if(z.original){
    const prof=el('button','','Transect');prof.onclick=()=>{
      if(z.original.type!=='LineString'){msg('A multipart line has no single continuous transect. Draw or import its individual parts.',true);return}
      cancelDraw();selection.clearLayers();analysisGeometry=null;selectionInfo={name:z.name,source:'Strategy line'};coords=clone(z.original.coordinates);shapeMode='line';L.geoJSON(z.original,{interactive:false,style:{color:z.color,weight:3}}).addTo(selection);choose('inspect');resetReport();note('selectionText',z.name+' · strategy transect');window.workspaceUI?.show('spatialPane');zoom(z);if(meta)qid('run').click()
    };btns.append(prof);
    const change=el('button','','Radius');change.onclick=()=>{const v=window.prompt('Buffer radius in metres on each side',String(z.radius));if(v===null)return;try{const r=Number(v),g=bufferLine(z.original,r);z.radius=r;z.geometry=g;disposeResult('Corridor radius updated. Rerun analysis.');renderZones()}catch(e){msg(e.message,true)}};btns.append(change)
   }
   const rm=el('button','danger-text','Remove');rm.onclick=()=>{zones=zones.filter(x=>x.id!==z.id);disposeResult('Zone removed. Rerun analysis.');renderZones()};btns.append(rm);card.append(btns);list.append(card)
  }
  drawZones();updateControls()
 }
 function appendZones(batch,message){
  if(!batch.length)throw Error('No usable zones.');
  if(zones.length+batch.length>MAX_ZONES)throw Error('A comparison set supports up to 16 zones. Remove zones before adding more.');
  zones.push(...batch);disposeResult(message||'Zones added. Choose a date and run comparison.');renderZones()
 }
 function currentGeometry(){
  if(shapeMode==='region'&&coords.length>=3)return analysisGeometry?clone(analysisGeometry):{type:'Polygon',coordinates:[[...clone(coords),clone(coords[0])]]};
  if(shapeMode==='line'&&coords.length>=2)return {type:'LineString',coordinates:clone(coords)};
  throw Error('Draw or select a polygon or transect first.')
 }
 function useSelection(){
  window.objectiveUI?.ensureForSelection(shapeMode);window.guidedUI?.step('strategy',1);try{const g=currentGeometry(),name=qid('strategyName').value.trim()||selectionInfo?.name||'Zone '+(serial+1),kind=selectionInfo?.source&&shapeMode==='region'?'Fire perimeter':qid('strategyKind').value;
   appendZones([newZone(g,name,kind,selectionInfo||{source:'Map selection'},Number(qid('strategyBuffer').value))]);qid('strategyName').value='';window.workspaceUI?.show('strategyPane')
  }catch(e){msg(e.message,true);window.workspaceUI?.show('strategyPane')}
 }
 function startDraw(type){
  pending=null;choose(type);
  pending={type,name:qid('strategyName').value.trim(),kind:qid('strategyKind').value,radius:Number(qid('strategyBuffer').value)};
  msg(type==='line'?'Draw a line; the corridor will be added automatically.':'Draw the zone; it will be added automatically.');
 }
 map.on(L.Draw.Event.CREATED,e=>{
  const p=pending;pending=null;if(!p)return;
  try{const g=e.layer.toGeoJSON().geometry;if((p.type==='line')!==isLine(g))return;
   appendZones([newZone(g,p.name||'Zone '+(serial+1),p.kind,{source:'Drawn on map'},p.radius)]);qid('strategyName').value='';window.workspaceUI?.show('strategyPane')
  }catch(err){msg(err.message,true)}
 });
 map.on('draw:drawstop',()=>{const p=pending;setTimeout(()=>{if(pending===p)pending=null},0)});
 qid('strategyPolygon').onclick=()=>startDraw('polygon');qid('strategyRectangle').onclick=()=>startDraw('rectangle');qid('strategyLine').onclick=()=>startDraw('line');
 qid('addStrategySelection').onclick=useSelection;qid('strategyUseSelection').onclick=useSelection;
 qid('strategyImport').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;const epoch=clearEpoch;
  try{
   if(file.size>20*1024*1024)throw Error('GeoJSON must be ≤20 MiB.');
   const data=JSON.parse(await file.text());if(epoch!==clearEpoch)return;
   if(data.crs)throw Error('Export GeoJSON in WGS84 (EPSG:4326) without a custom CRS.');
   const fs=data.type==='FeatureCollection'?data.features:data.type==='Feature'?[data]:[feature(data)];
   if(!Array.isArray(fs)||!fs.length)throw Error('No features in file.');
   if(fs.length>MAX_ZONES-zones.length)throw Error('Import would exceed 16 zones. Split the file or remove zones.');
   const batch=[],skipped=[];
   for(const [i,f] of fs.entries()){
    try{
     const p=f.properties||{},g=p.firecon_original_line&&isLine(p.firecon_original_line)?p.firecon_original_line:f.geometry,
      name=p.name??p.Name??p.NAME??p.POD_NAME??p.id??('Imported '+(i+1)),kind=p.kind||qid('strategyKind').value;
     const zone=newZone(g,String(name),kind,{source:'Imported GeoJSON',file:file.name,original_source:p.source??null},Number(p.firecon_buffer_radius_m??qid('strategyBuffer').value));zone.included=p.included!==false;batch.push(zone)
    }catch(err){skipped.push('Feature '+(i+1)+': '+err.message)}
   }
   appendZones(batch,batch.length+' imported zone(s).'+(skipped.length?' Skipped '+skipped.length+': '+skipped.join('; '):''));if(skipped.length)msg(batch.length+' added. '+skipped.join('; '),true)
  }catch(err){if(epoch===clearEpoch)msg(err.message,true)}
 };
 function startPerimeterStudy(){
  try{
   const g=currentGeometry();if(isLine(g))throw Error('Select a polygon or fire perimeter first.');
   openStudy({geometry:validGeometry(g),name:selectionInfo?.name||'Selected perimeter',source:clone(selectionInfo||{source:'Map selection'})});
  }catch(e){msg(e.message,true)}
 }
 function openStudy(spec){window.objectiveUI?.activate('fire',true);window.guidedUI?.step('strategy',1);study=spec;qid('strategyStudyBox').hidden=false;note('strategyStudyName',study.name+' · '+(study.source.source||'Map selection')+' · fixed boundary');window.workspaceUI?.show('strategyPane');qid('strategyStudyBox').scrollIntoView({block:'nearest'});msg('Choose a distance and run analysis or preview the zones.');updateControls();window.objectiveUI?.studyReady()}
 qid('startPerimeterStudy').onclick=startPerimeterStudy;qid('strategyUsePerimeter').onclick=startPerimeterStudy;
 qid('objectiveUseCurrent').onclick=startPerimeterStudy;qid('strategyStudyCancel').onclick=()=>{study=null;qid('strategyStudyBox').hidden=true;window.objectiveUI?.studyClosed();updateControls()};
 const diff=(a,b)=>polygonOnly(tool.difference(tool.featureCollection([feature(a),feature(b)])));
 const intersection=(a,b)=>polygonOnly(tool.intersect(tool.featureCollection([feature(a),feature(b)])));
 function perimeterZones(study,width,sectors){
  if(!Number.isFinite(width)||width<30||width>20000)throw Error('Belt width must be 30–20,000 m.');
  const g=study.geometry,inner=polygonOnly(tool.buffer(feature(g),-width,{units:'meters',steps:12})),outer=polygonOnly(tool.buffer(feature(g),width,{units:'meters',steps:12}));
  if(!outer)throw Error('Unable to build outer belt for this geometry.');
  const entries=[],src={...study.source,perimeter:study.name,belt_radius_m:width};
  const add=(geom,label)=>{if(geom)entries.push(newZone(geom,study.name+' · '+label,'Perimeter study',{...src,belt:label}))};
  add(inner,'interior core');add(inner?diff(g,inner):g,'inner edge');
  const belt=diff(outer,g);
  if(sectors&&belt){
   const [w,s,e,n]=tool.bbox(feature(belt)),c=tool.centerOfMass(feature(g)).geometry.coordinates,x=clamp(c[0],w,e),y=clamp(c[1],s,n);
   for(const [box,label] of [[[x,y,e,n],'NE exterior'],[[w,y,x,n],'NW exterior'],[[w,s,x,y],'SW exterior'],[[x,s,e,y],'SE exterior']]){
    if(box[2]>box[0]&&box[3]>box[1])add(intersection(belt,tool.bboxPolygon(box).geometry),label)
   }
  }else add(belt,'exterior belt');
  if(!entries.length)throw Error('No usable perimeter zones. Try a different belt width.');
  return {entries,emptyCore:!inner}
 }
 async function makeStudy(autoRun=false){
  if(!study||working)return;const s=study,width=Number(qid('strategyRingWidth').value);qid('strategyGenerateRings').disabled=true;qid('strategyAnalyzePerimeter').disabled=true;msg('Constructing perimeter buffers and zones…');
  try{await new Promise(r=>setTimeout(r,30));if(study!==s)return;const batch=perimeterZones(s,width,qid('strategySectors').checked);appendZones(batch.entries,batch.entries.length+' perimeter zones added.'+(batch.emptyCore?' The interior core is empty at this buffer width.':''));qid('strategyStudyBox').hidden=true;study=null;window.objectiveUI?.studyClosed();if(autoRun)await run(false,batch.entries)}
  catch(e){msg(e.message,true)}finally{qid('strategyGenerateRings').disabled=false;updateControls()}
 }
 qid('strategyGenerateRings').onclick=()=>makeStudy(false);qid('strategyAnalyzePerimeter').onclick=()=>makeStudy(true);
 qid('strategyVisible').onchange=drawZones;
 qid('strategyClear').onclick=()=>{if(!zones.length||!window.confirm('Remove all strategy zones from this session?'))return;zones=[];disposeResult('Comparison set cleared.');renderZones()};
 qid('strategyFit').onclick=()=>{if(zones.length){const b=L.featureGroup(zones.map(z=>L.geoJSON(z.geometry))).getBounds();if(b.isValid())map.fitBounds(b,{padding:[25,25],maxZoom:16,animate:false})}};
 function collection(list){return {type:'FeatureCollection',features:list.map(z=>feature(z.geometry,{name:z.name,kind:z.kind,firecon_zone_id:z.id,firecon_buffer_radius_m:z.radius,firecon_original_line:z.original,source:z.source,included:z.included}))}}
 function exportGeo(list){save(JSON.stringify(collection(list),null,2),'FIRECON_V2_strategy_zones.geojson','application/geo+json')}
 qid('strategyGeoJSON').onclick=()=>exportGeo(zones);
 qid('strategyReportGeometry').onclick=()=>{if(result)exportGeo(result.zones)};
 function sync(c){
  const old=catalog;catalog=c;const ds=c.dates;
  for(const [id,def] of [['strategyStart',ds[Math.max(0,ds.length-30)]],['strategyEnd',ds.at(-1)]]){
   const inp=qid(id);inp.min=ds[0]||'';inp.max=ds.at(-1)||'';if(!inp.value||inp.value<inp.min||inp.value>inp.max)inp.value=def||''
  }
  if(result&&old&&Object.entries(result.revisions).some(([d,r])=>c.revisions[d]!==r)){stale=true;msg('A source revision changed. Existing results refer to the recorded source revision; rerun for current data.',true);if(qid('strategyReport').open)renderReport()}
  updateControls()
 }
 function calendar(start,end,interval){
  const a=Date.parse(start+'T00:00:00Z'),b=Date.parse(end+'T00:00:00Z');if(!Number.isFinite(a)||!Number.isFinite(b)||a>b)throw Error('Choose a valid start and end date.');
  const count=Math.floor((b-a)/86400000/interval)+1;if(count>366)throw Error('Choose at most 366 calendar intervals; use weekly or 30-day sampling for longer archives.');
  const available=catalog?.dates||[],buckets=[];
  for(let i=0;i<count;i++){const lo=a+i*interval*86400000,hi=Math.min(b+86400000,lo+interval*86400000);
   const label=new Date(lo).toISOString().slice(0,10),chosen=available.find(d=>d>=label&&Date.parse(d+'T00:00:00Z')<hi)||null;buckets.push({label,date:chosen})
  }return buckets
 }
 function settings(){const ids=['strategyThreshold','strategyBreak1','strategyBreak2','strategyBreak3'],v=ids.map(id=>qid(id).value.trim()===''?NaN:Number(qid(id).value));if(!v.every(Number.isFinite)||!(v[1]<v[2]&&v[2]<v[3]))throw Error('Enter a finite threshold and three increasing cut points.');return {threshold:v[0],bins:v.slice(1)}}
 function slim(r){const {geometry,coordinates,histogram,samples,...rest}=r;return rest}
 async function run(temporal,only=null){
  if(working)return;
  try{
   if(!date||!meta||!(only?.length||selectedCount()))throw Error('Select a published raster and at least one zone.');
   const zs=clone(only||selected()),opts=settings(),interval=temporal?Number(qid('strategyInterval').value):1;
   const buckets=temporal?calendar(qid('strategyStart').value,qid('strategyEnd').value,interval):[{label:date,date}];
   const dates=buckets.filter(b=>b.date).map(b=>b.date),total=dates.length*zs.length;if(!total)throw Error('No published raster dates in this period.');if(total>MAX_JOBS)throw Error('More than 720 zone-date computations. Reduce the zone count, date range or sampling frequency.');
   const revisions=Object.fromEntries(dates.map(d=>[d,cloud.rec(d).revision])),token=++runToken,classColors=chartPalette();
   working=true;result=null;stale=false;updateControls();qid('strategyProgress').max=total;qid('strategyProgress').value=0;
   let done=0,unit=null;const rows=[],plans={},errors=[];
   for(const d of dates){
    if(token!==runToken)return;
    msg('Preparing a common sampling grid for '+d+' ('+done+'/'+total+')…');
    let plan;
    try{
     activeJob=cloud.strategyPlan(d,zs.map(z=>z.geometry),revisions[d]);plan=await activeJob.promise;if(token!==runToken)return;activeJob=null;
     if(unit===null)unit=plan.unit||'';else if(unit!==(plan.unit||''))throw Error('Source units differ between dates.');
     plans[d]=plan
    }catch(e){
     if(token!==runToken)return;activeJob=null;
     for(const z of zs){rows.push({id:z.id,date:d,error:e.message,revision:revisions[d]});done++}
     errors.push(d+': '+e.message);qid('strategyProgress').value=done;continue
    }
    for(const z of zs){
     if(token!==runToken)return;msg('Analyzing '+z.name+' · '+d+' ('+(done+1)+'/'+total+')…');
     try{
      activeJob=cloud.strategyJob(d,z.geometry,opts.threshold,opts.bins,plan.level,revisions[d],{name:z.name,source:z.source});
      const r=await activeJob.promise;if(token!==runToken)return;rows.push({id:z.id,...slim(r)})
     }catch(e){if(token!==runToken)return;rows.push({id:z.id,date:d,error:e.message,revision:revisions[d]});errors.push(d+' / '+z.name+': '+e.message)}
     activeJob=null;done++;qid('strategyProgress').value=done;await new Promise(r=>setTimeout(r,0))
    }
   }
   if(token!==runToken)return;
   result={zones:zs,buckets,dates,rows,plans,revisions,threshold:opts.threshold,bins:opts.bins,classColors,temporal,interval,unit:unit||'',errors};working=false;activeJob=null;updateControls();
   msg('Completed '+rows.filter(a=>!a.error).length+' of '+total+' calculations.'+(errors.length?' Some results are unavailable; review the report.':''),errors.length>0);openReport()
  }catch(e){working=false;activeJob=null;updateControls();msg(e.message,true)}
 }
 qid('strategyRunDaily').onclick=()=>run(false);qid('strategyRunSeason').onclick=()=>run(true);
 qid('strategyCancel').onclick=()=>disposeResult('Comparison cancelled; zones retained. Completed partial calculations were not published.');
 for(const id of ['strategyThreshold','strategyBreak1','strategyBreak2','strategyBreak3','strategyStart','strategyEnd','strategyInterval'])qid(id).addEventListener('change',()=>{if(result||working)disposeResult('Settings changed. Rerun analysis.')});
 function lookup(d,z){return result.rows.find(r=>r.date===d&&r.id===z.id)}
 function reportDate(){return qid('strategyReportDate').value||result.dates.at(-1)}
 function binLabels(b){return ['< '+fmt(b[0]),fmt(b[0])+' to < '+fmt(b[1]),fmt(b[1])+' to < '+fmt(b[2]),'≥ '+fmt(b[2])]}
 function legendItem(container,c,label,dash=''){const a=el('span','strategy-legend-item'),sw=el('span','legend-swatch');sw.style.background=c;if(dash){sw.style.background='transparent';sw.style.borderTop='3px dashed '+c}a.append(sw,document.createTextNode(label));container.append(a)}
 function metricCard(label,value){const k=el('div','strategy-kpi');k.append(el('span','hint',label),el('strong','',value));return k}
 function svgNode(tag,attrs={},txt){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(txt!==undefined)e.textContent=txt;return e}
 function openReport(){
  if(!result)return;const sel=qid('strategyReportDate');sel.replaceChildren(...result.dates.map(d=>new Option(d,d)));sel.value=result.dates.includes(date)?date:result.dates.at(-1);renderReport();window.guidedUI?.layoutStrategyReport(result.temporal);if(!qid('strategyReport').open)qid('strategyReport').showModal()
 }
 function renderReport(){
  if(!result)return;const r=result,d=reportDate(),plan=r.plans[d],rs=r.zones.map(z=>lookup(d,z)),good=rs.filter(a=>a?.count>0),summary=qid('strategyReportSummary');summary.replaceChildren();
  note('strategyReportSub',r.zones.length+' fixed zones · '+r.dates.length+' published observation(s) · '+(r.unit||'FIRECON source values')+' · threshold ≥ '+fmt(r.threshold));
  const grids=new Set(Object.values(r.plans).map(p=>JSON.stringify([p.crs,p.resolution,p.origin])));
  const messages=[stale?'Source revision changed after calculation. Rerun for current data.':null,r.errors.length? r.errors.length+' date/zone issue(s); see unavailable rows and CSV.':null,grids.size>1?'Sampling grids differ across observations. Interpret temporal contrasts cautiously.':null,plan? (plan.native?'Native source grid for all zones on this date.':'Common overview grid on this date; cell counts and spatial distributions are approximate.')+' '+plan.resolution.map(fmt).join(' × ')+' CRS units · '+plan.crs+'.':'No usable common grid for this date.'].filter(Boolean);
  note('strategyReportNotice',messages.join(' '),!plan||stale);
  summary.append(metricCard('Zones with values',good.length+' / '+r.zones.length),metricCard('Observation date',d),metricCard('Sampling',plan?(plan.native?'Native':'Overview'):'Unavailable'),metricCard('Common threshold','≥ '+fmt(r.threshold)));
  const legend=qid('strategyDistributionLegend');legend.replaceChildren();const labels=binLabels(r.bins);labels.forEach((l,i)=>legendItem(legend,r.classColors[i],l));
  const distributions=qid('strategyDistribution');distributions.replaceChildren();
  for(const [i,z] of r.zones.entries()){
   const a=rs[i],wrap=el('div','distribution-row'),head=el('div','distribution-head');head.append(el('strong','',z.name),el('span','hint',a?.count?nfmt(a.count)+' valid cells':'No values'));wrap.append(head);
   const bar=el('div','distribution-bar');
   if(!a?.count||!a.class_counts){bar.append(el('span','no-values',a?.error?'Unavailable':'No valid cells'))}
   else a.class_counts.forEach((n,j)=>{const percent=100*n/a.count;if(!n)return;const part=el('div','distribution-part',percent>=9?percent.toFixed(1)+'%':'');part.style.width=percent+'%';part.style.background=r.classColors[j];part.style.color=contrast(r.classColors[j]);part.title=labels[j]+': '+percent.toFixed(2)+'% ('+n+' cells)';part.setAttribute('aria-label',part.title);bar.append(part)});
   wrap.append(bar);distributions.append(wrap)
  }
  const box=qid('strategyBoxplots');box.replaceChildren();
  if(!good.length)box.append(el('p','hint','No valid percentile data for this date.'));
  else{
   let lo=Math.min(...good.map(a=>a.min)),hi=Math.max(...good.map(a=>a.max));if(lo===hi){lo-=.5;hi+=.5}
   const W=500,H=35+38*r.zones.length,x=v=>16+clamp((v-lo)/(hi-lo),0,1)*(W-32),chart=svgNode('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':'Common-scale percentile distributions for comparison zones',class:'strategy-boxplot'});
   r.zones.forEach((z,i)=>{const a=rs[i],y=15+i*38;chart.append(svgNode('text',{x:16,y:y+2,fill:'#d3e0e6','font-size':11},z.name.slice(0,65)));if(!a?.count)return;const yy=y+15;
    chart.append(svgNode('line',{x1:x(a.p10),x2:x(a.p90),y1:yy,y2:yy,stroke:z.color,'stroke-width':2}),svgNode('line',{x1:x(a.p10),x2:x(a.p10),y1:yy-5,y2:yy+5,stroke:z.color}),svgNode('line',{x1:x(a.p90),x2:x(a.p90),y1:yy-5,y2:yy+5,stroke:z.color}),svgNode('rect',{x:x(a.p25),y:yy-7,width:Math.max(1,x(a.p75)-x(a.p25)),height:14,fill:z.color,'fill-opacity':'.32',stroke:z.color}),svgNode('line',{x1:x(a.median),x2:x(a.median),y1:yy-8,y2:yy+8,stroke:'#fff','stroke-width':2}),svgNode('circle',{cx:x(a.mean),cy:yy,r:4,fill:'#fff',stroke:'#19232b'}))
   });
   for(let i=0;i<=4;i++){const val=lo+(hi-lo)*i/4;chart.append(svgNode('text',{x:x(val),y:H-7,fill:'#a8bbc6','font-size':10,'text-anchor':i===0?'start':i===4?'end':'middle'},fmt(val)))}
   box.append(chart)
  }
  const table=qid('strategyResultTable');table.replaceChildren();const headers=['Zone','Mean','Median','P10','P90','SD','≥ threshold','Valid (%)','Valid cells','Valid km²','≥ threshold km²','Grid'];
  const tr=table.createTHead().insertRow();for(const h of headers){const th=el('th','',h);th.scope='col';tr.append(th)}
  const body=table.createTBody();for(const [i,z] of r.zones.entries()){
   const a=rs[i],row=body.insertRow(),first=row.insertCell(),zbtn=el('button','text-button',z.name);zbtn.onclick=()=>{qid('strategyReport').close();if(date!==d)selectDate(d);zoom(z)};first.append(zbtn);
   if(!a||a.error){const c=row.insertCell();c.colSpan=headers.length-1;c.textContent=a?.error||'Not available';c.className='error';continue}
   for(const v of [nfmt(a.mean),nfmt(a.median),nfmt(a.p10),nfmt(a.p90),nfmt(a.std),Number.isFinite(a.above_threshold_percent)?nfmt(a.above_threshold_percent)+'%':'—',nfmt(a.valid_percent),nfmt(a.count),nfmt(a.valid_area_km2),nfmt(a.above_threshold_area_km2),a.sampled?'Overview':'Native'])row.insertCell().textContent=v;
  }
  note('strategyResultQuality','Each zone is evaluated independently; overlapping zones are not additive. Valid coverage is within raster-overlapping selected cell centers. Area estimates are available for EPSG:5070; overview areas and counts are approximate.');
  qid('strategyTemporalReport').hidden=!r.temporal;if(r.temporal)drawTime()
 }
 function drawTime(){
  if(!result?.temporal)return;
  const r=result,metric=qid('strategyMetric').value,metricLabel=qid('strategyMetric').selectedOptions[0].text,values=r.rows.map(a=>a[metric]).filter(Number.isFinite);
  const percentage=metric.endsWith('_percent');let lo=percentage?0:Math.min(...values),hi=percentage?100:Math.max(...values);if(!values.length){lo=0;hi=1}if(lo===hi){lo-=.5;hi+=.5}
  const svg=qid('strategyTimeChart');svg.replaceChildren();const W=1000,H=270,l=54,rr=16,top=16,bot=40,x=i=>l+(r.buckets.length===1?.5:i/(r.buckets.length-1))*(W-l-rr),y=v=>H-bot-clamp((v-lo)/(hi-lo),0,1)*(H-bot-top);
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;svg.append(svgNode('line',{x1:l,x2:W-rr,y1:y(v),y2:y(v),stroke:'#334854'}),svgNode('text',{x:l-8,y:y(v)+4,'text-anchor':'end',fill:'#a8bbc6','font-size':11},fmt(v)))}
  const leg=qid('strategyTimeLegend');leg.replaceChildren();
  r.zones.forEach((z,k)=>{
   legendItem(leg,z.color,z.name,z.dash);
   let path='',open=false;
   r.buckets.forEach((b,i)=>{const a=b.date?lookup(b.date,z):null,v=a?.[metric];if(!Number.isFinite(v)){open=false;return}path+=(open?' L':' M')+x(i)+' '+y(v);open=true;const dot=svgNode('circle',{cx:x(i),cy:y(v),r:3,fill:z.color});dot.append(svgNode('title',{},z.name+' · '+b.date+' · '+fmt(v)));svg.append(dot)});
   svg.append(svgNode('path',{d:path,stroke:z.color,'stroke-width':2.3,fill:'none','stroke-dasharray':z.dash||null}))
  });
  const step=Math.max(1,Math.ceil(r.buckets.length/7));r.buckets.forEach((b,i)=>{if(i%step===0||i===r.buckets.length-1)svg.append(svgNode('text',{x:x(i),y:H-12,'text-anchor':i===0?'start':i===r.buckets.length-1?'end':'middle',fill:'#b8ccd2','font-size':10},b.label))});
  note('strategyTrendNote',metricLabel+' · '+(r.interval===1?'every published day':'first available observation per '+r.interval+'-day interval')+' · missing intervals break the lines; no interpolation or aggregation.');
  const heat=qid('strategyHeatmap');heat.replaceChildren();const grid=el('div','heatmap-grid');grid.style.gridTemplateColumns='minmax(130px, 200px) repeat('+r.buckets.length+', 30px)';
  grid.append(el('div','heatmap-label','Zone'));for(const b of r.buckets){const lab=el('div','heatmap-date',b.label.slice(5));lab.title=b.date||'No published observation';grid.append(lab)}
  r.zones.forEach(z=>{grid.append(el('div','heatmap-label',z.name));r.buckets.forEach(b=>{const a=b.date?lookup(b.date,z):null,v=a?.[metric],button=el('button','heat-cell',Number.isFinite(v)?'':'·');button.disabled=!b.date;button.title=z.name+' · '+(b.date||b.label)+' · '+(Number.isFinite(v)?fmt(v):'No valid observation');button.setAttribute('aria-label',button.title);if(Number.isFinite(v)){const f=clamp((v-lo)/(hi-lo),0,1),color=colors.cividis[Math.min(colors.cividis.length-1,Math.floor(f*colors.cividis.length))];button.style.background=color}button.onclick=()=>{qid('strategyReportDate').value=b.date;renderReport();qid('strategyReport').scrollTop=0};grid.append(button)})});heat.append(grid);note('strategyHeatKey','Heatmap Cividis scale: '+fmt(lo)+' to '+fmt(hi)+' · '+metricLabel+' · blank/dotted cells are missing.')
 }
 qid('strategyReportDate').onchange=renderReport;qid('strategyMetric').onchange=drawTime;qid('strategyViewResults').onclick=openReport;
 qid('strategyReportClose').onclick=()=>qid('strategyReport').close();qid('strategyReport').addEventListener('click',e=>{if(e.target===qid('strategyReport'))qid('strategyReport').close()});
 const exportCell=v=>typeof v==='string'&&/^[=+@\-\t\r]/.test(v)?"'"+v:v;
 qid('strategyCSV').onclick=()=>{
  if(!result)return;const r=result,headers=['date','zone_id','zone_name','kind','source','source_revision','crs','sampling_level','grid_x','grid_y','valid_cells','selected_cells','valid_percent','mean','median','std','min','max','p05','p10','p25','p75','p90','p95','threshold','above_threshold_count','above_threshold_percent','valid_area_km2','above_threshold_area_km2','class_break_1','class_break_2','class_break_3','class_count_1','class_count_2','class_count_3','class_count_4','radius_m','unit','error'];
  const rows=[headers];for(const a of r.rows){const z=r.zones.find(z=>z.id===a.id),plan=r.plans[a.date];rows.push([a.date,z.id,z.name,z.kind,z.source,a.revision,plan?.crs,plan?.level,...(plan?.resolution||[null,null]),a.count,a.selected_cells,a.valid_percent,a.mean,a.median,a.std,a.min,a.max,a.p05,a.p10,a.p25,a.p75,a.p90,a.p95,r.threshold,a.above_threshold_count,a.above_threshold_percent,a.valid_area_km2,a.above_threshold_area_km2,...r.bins,...(a.class_counts||[null,null,null,null]),z.radius,r.unit,a.error])}
  save(csv(rows.map(row=>row.map(exportCell))),'FIRECON_V2_strategy_results.csv','text/csv')
 };
 window.strategyUI={clearAll(){++clearEpoch;pending=null;study=null;qid('strategyStudyBox').hidden=true;zones=[];qid('strategyName').value='';disposeResult('Comparison set cleared.');renderZones()},sync,dateChanged:updateControls,selectionChanged:updateControls,startPerimeterStudy,discardStudy(){study=null;qid('strategyStudyBox').hidden=true;updateControls()},counts(){return {included:selectedCount(),total:zones.length,working}}};
 // The initial catalog request starts before this script loads. Recover its cached response.
 cloud.catalog().then(sync).catch(()=>{});renderZones()
})();
