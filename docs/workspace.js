'use strict';
(()=>{
 const workspace=$('workspace'), compact=()=>matchMedia('(max-width:980px)').matches;
 let left=!compact(),right=!compact(), savedPanels=null;
 function panelState(){
  workspace.classList.toggle('left-off',!left);workspace.classList.toggle('right-off',!right);
  $('toggleLeft').setAttribute('aria-expanded',String(left));$('toggleRight').setAttribute('aria-expanded',String(right));
  const focused=!left&&!right;$('focusMap').setAttribute('aria-pressed',String(focused));note('focusText',focused?'Restore panels':'Map only');
  requestAnimationFrame(()=>map.invalidateSize({pan:false}));window.dispatchEvent(new Event('firecon-panelstate'));
 }
 function toggle(side){savedPanels=null;if(side==='left'){left=!left;if(left&&compact())right=false;}else{right=!right;if(right&&compact())left=false;}panelState()}
 $('toggleLeft').onclick=()=>toggle('left');$('toggleRight').onclick=()=>toggle('right');
 $('closeLeft').onclick=()=>{left=false;panelState();$('toggleLeft').focus()};
 $('closeRight').onclick=()=>{right=false;panelState();$('toggleRight').focus()};
 $('focusMap').onclick=()=>{if(left||right){savedPanels=[left,right];left=right=false}else{[left,right]=savedPanels||[!compact(),true];if(compact()&&left&&right)left=false;savedPanels=null}panelState()};
 function selectPane(id,open=true){
  const el=$(id);if(!el)return;const panel=el.closest('.panel');
  for(const tab of panel.querySelectorAll('[role=tab]')){const selected=tab.dataset.pane===id;tab.setAttribute('aria-selected',String(selected));$(tab.dataset.pane).hidden=!selected}
  if(open){if(panel.id==='leftPanel'){left=true;if(compact())right=false}else{right=true;if(compact())left=false}panelState()}
  panel.querySelector('.panel-body').scrollTop=0;window.guidedUI?.paneChanged(id);
 }
 for(const tab of document.querySelectorAll('[role=tab]'))tab.onclick=()=>selectPane(tab.dataset.pane);
 for(const list of document.querySelectorAll('[role=tablist]'))list.addEventListener('keydown',ev=>{const tabs=[...list.querySelectorAll('[role=tab]')],index=tabs.indexOf(document.activeElement);if(index<0||!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key))return;ev.preventDefault();const i=ev.key==='Home'?0:ev.key==='End'?tabs.length-1:(index+(ev.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[i].click();tabs[i].focus()});
 $('jumpCompare').onclick=()=>selectPane('comparePane');
 $('chooseFire').onclick=()=>{selectPane('firesPane');$('fireSearch').focus()};
 $('sendToSeries').onclick=()=>selectPane('seriesPane');
 $('clearWorkspace').onclick=()=>{
  if(window.strategyUI?.counts().total&&!confirm('Clear all analysis selections, comparison zones and results? Export zones first if you need to keep them.'))return;
  window.temporalUI?.cancelAreaSelection();window.fireUI?.clearSelection();window.strategyUI?.clearAll();window.objectiveUI?.reset();window.largestUI?.clear();
  $('clear').click();++pointSeq;note('point','Click map to inspect original pixel.');
  window.temporalUI?.resetMap();window.guidedUI?.step('spatial',1);window.guidedUI?.step('strategy',1);
  map.stop();fit();
 };
 $('quickFit').onclick=fit;
 $('quickNative').onclick=()=>$('zoomNative').click();
 $('aboutOpen').onclick=()=>$('aboutDialog').showModal();
 $('aboutClose').onclick=()=>$('aboutDialog').close();
 $('aboutDialog').addEventListener('click',e=>{if(e.target===$('aboutDialog'))$('aboutDialog').close()});
 let lastCompact=compact();window.addEventListener('resize',()=>{if(compact()!==lastCompact){lastCompact=compact();if(lastCompact&&left&&right)right=false;panelState()}});
 const pixelMerc=156543.03392804097;
 const sourceZoom=m=>Number.isFinite(m?.native_source_zoom)?m.native_source_zoom:Math.max(0,Math.ceil(Math.log2(pixelMerc/Math.max(...(m?.display_resolution||[1]).map(Math.abs)))));
 function resolution(){
  const zoom=map.getZoom(),lat=map.getCenter().lat,cos=Math.cos(lat*Math.PI/180),px=pixelMerc/2**zoom*cos;
  note('groundSample',`Zoom ${zoom} · ≈ ${fmt(px)} m / map pixel`);
  const pill=$('resolutionPill'),t=window.temporalUI?.activeMap();
  if(!meta){note('resolutionPill','Awaiting data');pill.dataset.mode='';note('sourceQuality','Raster preparation details appear here.');return;}
  const n=sourceZoom(meta), state=layer?.lastSampling||'';
  pill.dataset.mode=state;
  note('resolutionPill',state==='native'?'Native source sampling':state==='mixed'?'Mixed source / overview sampling':state==='overview'?'Internal overview sampling':'Adaptive raster sampling');
  note('sourceQuality',`Original grid: ${fmt(meta.resolution[0])} × ${fmt(meta.resolution[1])} CRS units (${meta.crs}). ${meta.overview_count} internal overviews. Original ground spacing: ≈ ${fmt(meta.source_ground_resolution_m)} m at raster center. Map grid: ≈ ${fmt(px)} m per pixel. Sampling is nearest-neighbor, with native cells at detail scale.`);

 }
 function period(){const a=$('periodStart').value,b=$('periodEnd').value;note('seriesPeriod',a&&b?`Period: ${a} to ${b}`:'Choose a published date range.');window.guidedUI?.syncSeriesDates()}
 window.workspaceUI={show:selectPane,resolution,period,explore(){left=true;right=false;selectPane('datesPane',false);panelState()},analysis(){right=true;if(compact())left=false;panelState()}};
 window.onFireconTile=(m,s)=>{note('streamStats',`${fmt(m.bytes/1048576)} MiB streamed · ${m.requests.toLocaleString()} byte ranges this session`);resolution()};
 $('zoomNative').onclick=()=>{if(!meta)return;const t=window.temporalUI?.activeMap(),z=t?.native_source_zooms?.length?Math.max(...t.native_source_zooms):sourceZoom(meta);const target=Number.isFinite(meta.source_ground_resolution_m)&&meta.source_ground_resolution_m>0?Math.ceil(Math.log2(pixelMerc*Math.cos(map.getCenter().lat*Math.PI/180)/meta.source_ground_resolution_m))+1:z;map.setView(map.getCenter(),Math.min(map.getMaxZoom(),Math.max(map.getZoom(),z,target)),{animate:false})};
 const choices={street:streets,satellite};
 let baseErrors=0;
 const describeBase=()=>note('baseStatus',$('baseStyle').value==='none'?'Offline background. FIRECON raster and analysis remain available.':$('baseStyle').value==='satellite'?'Esri satellite imagery · internet required.':'OpenStreetMap · internet required.');
 for(const b of Object.values(choices)){
  b.on('loading',()=>{if(map.hasLayer(b)){baseErrors=0;describeBase()}});
  b.on('tileerror',()=>{if(map.hasLayer(b)&&++baseErrors>=3)note('baseStatus','Background tiles could not load. Check internet or choose a different basemap.',true)});
 }
 $('baseStyle').onchange=()=>{for(const l of Object.values(choices))if(map.hasLayer(l))map.removeLayer(l);baseErrors=0;describeBase();const b=choices[$('baseStyle').value];if(b)b.addTo(map)};
 describeBase();
 map.on('zoomend moveend',resolution);map.on('mousemove',e=>note('mapLocation',`${e.latlng.lat.toFixed(5)}°, ${e.latlng.lng.toFixed(5)}°`));map.on('mouseout',()=>note('mapLocation','Move cursor over map'));
 panelState();resolution();period();
})();
