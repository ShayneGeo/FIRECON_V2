/* Public WFIGS current perimeters; optional explicitly dated OSN snapshots. */
'use strict';
(()=>{
 const endpoint=window.FIRECON_CONFIG.perimeterEndpoint||'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';
 const fields='poly_IncidentName,attr_IncidentName,attr_IncidentTypeCategory,poly_GISAcres,poly_Acres_AutoCalc,attr_IncidentSize,poly_PolygonDateTime,poly_DateCurrent,attr_ModifiedOnDateTime_dt,attr_PercentContained,attr_POOState,OBJECTID';
 map.createPane('fires');map.getPane('fires').style.zIndex=410;
 const list=$('fireList');let features=[],selected=null,controller=null,selectionCtl=null,timer=null,seq=0,selectSeq=0,lastKey='',lastLoad=0,snapshotCache=null,captureTime=null;
 const layer=L.geoJSON(null,{pane:'fires',style:()=>({color:'#ffecaa',weight:2,opacity:.95,fillColor:'#f6aa40',fillOpacity:.10}),onEachFeature(f,l){
   l.on('mouseover',()=>l.setStyle({weight:3,fillOpacity:.2}));l.on('mouseout',()=>l.setStyle({weight:2,fillOpacity:.1}));
   const tip=document.createElement('span');tip.textContent=name(f);l.bindTooltip(tip,{sticky:true});
   l.on('click',e=>{if(drawing||mode!=='inspect')return;L.DomEvent.stopPropagation(e.originalEvent);select(f);window.workspaceUI?.show('firesPane')});
 }});
 const active=()=>$('fireEnabled').checked,source=()=>$('fireMode').value;
 const prop=f=>f.properties||{},name=f=>String(prop(f).poly_IncidentName||prop(f).attr_IncidentName||'Unnamed wildfire'),state=f=>String(prop(f).attr_POOState||'');
 const acres=f=>prop(f).poly_GISAcres??prop(f).poly_Acres_AutoCalc??prop(f).attr_IncidentSize;
 const timestamp=f=>prop(f).poly_PolygonDateTime||prop(f).poly_DateCurrent||prop(f).attr_ModifiedOnDateTime_dt||null;
 const objectId=f=>prop(f).OBJECTID??prop(f).ObjectID??prop(f).objectid??f.id;
 const stamp=v=>{if(v===null||v===undefined||v==='')return 'Not reported';const d=new Date(typeof v==='number'||/^\d+$/.test(String(v))?+v:v);return Number.isFinite(d.getTime())?d.toISOString().slice(0,16).replace('T',' ')+' UTC':'Not reported'};
 function valid(f){return f&&['Polygon','MultiPolygon'].includes(f.geometry?.type)&&Array.isArray(f.geometry.coordinates)&&f.geometry.coordinates.length}
 const numeric=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
 const label=f=>name(f)+(state(f)?' · '+state(f):'');
 function context(){
   const live=source()==='live';note('fireContext',live?'Current NIFC reporting, independent of the selected raster date.':'Only a snapshot captured on the selected UTC date is shown. Missing dates are not substituted.');
   note('fireKeyText',live?'Current NIFC perimeter':'Archived perimeter · '+(date||'no date'));
   $('fireKey').hidden=!active();$('quickFire').setAttribute('aria-pressed',String(active()));
   if(active()&&!map.hasLayer(layer))layer.addTo(map);if(!active()&&map.hasLayer(layer))map.removeLayer(layer);
 }
 async function json(url,signal,maxBytes=24*1024*1024){
   const r=await fetch(url,{credentials:'omit',signal,cache:'no-store'});
   if(!r.ok){r.body?.cancel().catch(()=>{});const e=Error('HTTP '+r.status);e.status=r.status;throw e}
   const length=Number(r.headers.get('Content-Length'));if(length>maxBytes){r.body?.cancel().catch(()=>{});throw Error('Perimeter response exceeds browser limit. Zoom in.')}
   const reader=r.body.getReader(),decoder=new TextDecoder();let n=0,txt='';
   try{while(true){const v=await reader.read();if(v.done)break;n+=v.value.length;if(n>maxBytes){await reader.cancel();throw Error('Perimeter response exceeds browser limit. Zoom in.')}txt+=decoder.decode(v.value,{stream:true})}txt+=decoder.decode()}finally{reader.releaseLock()}
   const d=JSON.parse(txt);if(d.error)throw Error(d.error.message||'NIFC request failed.');if(!Array.isArray(d.features))throw Error('Invalid perimeter response.');return d;
 }
 function filterList(){
   const key=$('fireSearch').value.trim().toLowerCase(),shown=features.filter(f=>label(f).toLowerCase().includes(key)).sort((a,b)=>(Number(acres(b))||0)-(Number(acres(a))||0)||name(a).localeCompare(name(b)));
   list.replaceChildren();for(const f of shown.slice(0,200)){const button=document.createElement('button'),a=document.createElement('strong'),b=document.createElement('small');button.className='fire-item';a.textContent=label(f);b.textContent=numeric(acres(f))?Number(acres(f)).toLocaleString(undefined,{maximumFractionDigits:0})+' acres':'Area not reported';button.append(a,b);button.onclick=()=>select(f);list.append(button)}
   if(!shown.length){const p=document.createElement('p');p.className='hint';p.textContent='No matching perimeters in view.';list.append(p)}
   if(shown.length>200){const p=document.createElement('p');p.className='hint';p.textContent='Showing 200 fires. Search or zoom for others.';list.append(p)}
 }
 function clearSelection(){selectionCtl?.abort();++selectSeq;selected=null;$('fireDetails').hidden=true;note('fireAnalysisStatus','')}
 function select(f){
   selectionCtl?.abort();++selectSeq;selected={feature:f,source:source(),capture:captureTime,day:date};
   $('fireDetails').hidden=false;note('fireName',name(f));const t=$('fireProperties');t.replaceChildren();row(t,'State',state(f)||'Not reported');row(t,'Mapped acres',numeric(acres(f))?fmt(acres(f)):'Not reported');row(t,'Contained',numeric(prop(f).attr_PercentContained)?fmt(prop(f).attr_PercentContained)+'%':'Not reported');row(t,'Perimeter updated',stamp(timestamp(f)));if(source()==='snapshot')row(t,'Snapshot captured',stamp(captureTime));
   row(t,'Source',source()==='live'?'Current WFIGS':'Archived snapshot');note('fireAnalysisStatus','Analyze uses full perimeter geometry and the selected raster date.');$('fireAnalyze').disabled=!meta;$('fireStudy').disabled=!meta;
   if(meta&&window.objectiveUI?.takeFireSelection())acquirePerimeter(true);
 }
 function insideView(f,b){
   // Snapshot filtering by feature bounding box, without changing original geometry.
   const rings=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
   for(const poly of rings){let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;for(const p of poly[0]||[]){w=Math.min(w,p[0]);e=Math.max(e,p[0]);s=Math.min(s,p[1]);n=Math.max(n,p[1])}if(w<=b.getEast()&&e>=b.getWest()&&s<=b.getNorth()&&n>=b.getSouth())return true}return false;
 }
 async function load(force=false){
   context();if(!active())return;
   const b=map.getBounds(),live=source()==='live',day=date;
   if(!live&&!day){note('fireStatus','Choose a published raster date.');return}
   const key=[source(),live?'':day,map.getZoom(),b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].map(v=>typeof v==='number'?v.toFixed(2):v).join('|');
   if(!force&&key===lastKey&&Date.now()-lastLoad<300000)return;
   controller?.abort();controller=new AbortController();const ctl=controller,mine=++seq;const timeout=setTimeout(()=>ctl.abort('timeout'),25000);
   note('fireStatus',live?'Loading mapped fires…':'Loading daily snapshot…');
   try{
     let data;
     if(live){
       const q=new URLSearchParams({where:"attr_IncidentTypeCategory = 'WF'",geometry:[Math.max(-180,b.getWest()),Math.max(-90,b.getSouth()),Math.min(180,b.getEast()),Math.min(90,b.getNorth())].join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',outFields:fields,outSR:'4326',returnGeometry:'true',geometryPrecision:'5',maxAllowableOffset:String(Math.max(.00003,Math.min(.03,Math.abs(b.getEast()-b.getWest())/1600))),resultRecordCount:'700',f:'geojson'});
       data=await json(endpoint+'?'+q,ctl.signal);
     }else{
       if(snapshotCache?.day===day&&!force)data=snapshotCache.data;else{data=await json(cloud.bucket+'/perimeters/'+day+'.geojson',ctl.signal);if(data.snapshot_date!==day||!data.captured_at||String(data.captured_at).slice(0,10)!==day)throw Error('Snapshot date metadata does not match the selected day.');snapshotCache={day,data}}
     }
     if(mine!==seq||!active()||source()!==(live?'live':'snapshot'))return;
     captureTime=live?null:data.captured_at;features=data.features.filter(valid).filter(f=>live||insideView(f,b));layer.clearLayers();layer.addData(features);filterList();
     lastKey=key;lastLoad=Date.now();note('fireStatus',`${features.length.toLocaleString()}${live&&(features.length>=700||data.exceededTransferLimit)?'+':''} mapped perimeters in view${live?'': ' · captured '+stamp(captureTime)}${live&&features.length>=700?' · zoom in for more.':''}`);
   }catch(e){if(mine!==seq)return;features=[];layer.clearLayers();filterList();note('fireStatus',!live&&[403,404].includes(e.status)?'No accessible archived snapshot for '+day+'.':(live?'Current perimeters unavailable.':'Snapshot unavailable for '+day+'.')+' Refresh to retry.',true)}finally{clearTimeout(timeout)}
 }
 function schedule(force=false){clearTimeout(timer);if(active())timer=setTimeout(()=>load(force),force?0:450)}
 function change(){clearTimeout(timer);controller?.abort();++seq;lastKey='';features=[];layer.clearLayers();clearSelection();filterList();context();if(active())schedule(true);else note('fireStatus','Perimeters hidden.')}
 $('fireEnabled').onchange=change;$('fireMode').onchange=change;$('quickFire').onclick=()=>{$('fireEnabled').checked=!active();change();if(active())window.workspaceUI?.show('firesPane')};$('fireRefresh').onclick=()=>schedule(true);$('fireSearch').oninput=filterList;
 $('fireZoom').onclick=()=>{if(selected){const bounds=L.geoJSON(selected.feature).getBounds();if(bounds.isValid())map.fitBounds(bounds,{padding:[40,40],maxZoom:16})}};
 async function acquirePerimeter(study=false){
   if(!selected||!meta)return;const mine=++selectSeq,s=selected,oid=objectId(s.feature);selectionCtl?.abort();selectionCtl=new AbortController();const ctl=selectionCtl,timeout=setTimeout(()=>ctl.abort(),25000);$('fireAnalyze').disabled=true;$('fireStudy').disabled=true;note('fireAnalysisStatus','Preparing full perimeter geometry…');
   try{
     let f=s.feature;
     if(s.source==='live'){
       if(oid===null||oid===undefined)throw Error('The service did not expose an incident feature ID.');
       const q=new URLSearchParams({objectIds:String(oid),outFields:fields,outSR:'4326',returnGeometry:'true',f:'geojson'}),d=await json(endpoint+'?'+q,ctl.signal);
       f=d.features.find(valid);if(!f)throw Error('The incident geometry is no longer available.');if(String(objectId(f))!==String(oid))throw Error('The service returned a different feature. Refresh and select again.');
     }
     if(mine!==selectSeq)return;
     const count=(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates).reduce((a,p)=>a+p.reduce((b,r)=>b+r.length,0),0);
     if(count>50000)throw Error('Full perimeter exceeds the 50,000-vertex analysis limit. Draw a smaller custom region.');
     const info={name:name(f),source:s.source==='live'?'Current NIFC WFIGS':'NIFC snapshot '+s.day,timestamp:stamp(timestamp(f)),snapshot_captured_at:s.capture||null,id:objectId(f)??null};
     useFireGeometry(f.geometry,info,!study);if(study)window.strategyUI?.startPerimeterStudy();note('fireAnalysisStatus',study?'Perimeter selected for comparison zones.':'Perimeter selected. Run analysis in the Analysis panel.');
   }catch(e){if(mine===selectSeq){note('fireAnalysisStatus',e.message,true);if(study)window.objectiveUI?.studyFailed(e.message)}}finally{clearTimeout(timeout);if(mine===selectSeq){$('fireAnalyze').disabled=!meta;$('fireStudy').disabled=!meta}}
 }
 $('fireAnalyze').onclick=()=>acquirePerimeter(false);$('fireStudy').onclick=()=>acquirePerimeter(true);
 map.on('moveend',()=>schedule());setInterval(()=>{if(active()&&source()==='live')schedule(true)},300000);
 window.fireUI={clearSelection,dateChanged(){if(source()==='snapshot')change();else if(selected){$('fireAnalyze').disabled=!meta;$('fireStudy').disabled=!meta}}};
 context();schedule(true);
})();
