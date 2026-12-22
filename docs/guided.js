/* Guided, chart-first analysis UI. The existing raster/geometry tools remain intact. */
'use strict';
(()=>{
 const el=(tag,cls,t)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(t!==undefined)n.textContent=t;return n};
 const s=(tag,attrs={},t)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(t!==undefined)n.textContent=t;return n};
 const state={spatial:1,strategy:1};let current='Explore';
 const navIds={Explore:'workflowExplore',Spatial:'workflowAnalyze',Strategy:'workflowCompare',Largest:'workflowLargest'};
 function nav(which){current=which;for(const [k,id] of Object.entries(navIds))$(id).setAttribute('aria-pressed',String(k===which))}
 function close(d){if(d.open)d.close()}
 function open(d){if(!d.open)d.showModal();d.scrollTop=0}
 function step(which,n){
  if(n===3){const btn=$(which==='spatial'?'openSpatialResults':'strategyViewResults');if(!btn.disabled)btn.click();return}
  if(n===2&&$(which==='spatial'?'spatialContinue':'strategyContinue').disabled)return;if(which==='strategy'&&n===2)window.objectiveUI?.configure();
  state[which]=n;$(which+'SelectStep').hidden=n!==1;$(which+'ConfigStep').hidden=n!==2;
  if(which==='spatial')note('spatialConfigSummary',$('selectionText').textContent+' · raster '+(date||'not ready'));
  document.querySelectorAll('[data-guide="'+which+'"]').forEach(x=>{if(+x.dataset.step===n)x.setAttribute('aria-current','step');else x.removeAttribute('aria-current')});
  $('rightBody').scrollTop=0;
 }
 function update(){
  const spa=!!meta&&!!coords.length,sto=!$('strategyRunDaily').disabled;
  $('spatialContinue').disabled=!spa;$('strategyContinue').disabled=!sto;
  for(const [kind,ok,btn] of [['spatial',spa,'openSpatialResults'],['strategy',sto,'strategyViewResults']]){
   const b2=document.querySelector('[data-guide="'+kind+'"][data-step="2"]'),b3=document.querySelector('[data-guide="'+kind+'"][data-step="3"]');
   b2.disabled=!ok;b3.disabled=$(btn).disabled;
  }
 }
 const obs=new MutationObserver(update);for(const id of ['run','strategyRunDaily','strategyViewResults','openSpatialResults'])obs.observe($(id),{attributes:true,attributeFilter:['disabled']});
 function paneChanged(id){
  if(id==='spatialPane')nav('Spatial');else if(id==='strategyPane')nav('Strategy');else if(id==='largestPane')nav('Largest');else if(id==='seriesPane'||id==='exportPane')nav('Spatial')
 }
 function dateChanged(){note('workflowDate',date?'FIRECON observation · '+date:'Choose an observation date');update();if(state.spatial===2)note('spatialConfigSummary',$('selectionText').textContent+' · raster '+(date||'not ready'))}
 for(const b of document.querySelectorAll('[data-guide]'))b.onclick=()=>step(b.dataset.guide,+b.dataset.step);
 $('workflowExplore').onclick=()=>{window.workspaceUI.explore();nav('Explore')};
 $('workflowAnalyze').onclick=()=>{window.workspaceUI.show('spatialPane');step('spatial',1)};
 $('workflowCompare').onclick=()=>{window.workspaceUI.show('strategyPane');step('strategy',1)};
 $('workflowLargest').onclick=()=>window.workspaceUI.show('largestPane');$('fireLargest').onclick=$('workflowLargest').onclick;
 $('spatialContinue').onclick=()=>step('spatial',2);$('spatialBack').onclick=()=>step('spatial',1);
 $('strategyContinue').onclick=()=>step('strategy',2);$('strategyBack').onclick=()=>step('strategy',1);
 // Place charts before supporting numerical metrics. Existing controls and exports retain their original IDs and handlers.
 const panel=$('statsPanel'),profile=$('profileWrap'),hist=$('hist'),histTitle=hist.previousElementSibling.previousElementSibling,histHelp=hist.previousElementSibling,histTicks=hist.nextElementSibling;
 const cards=el('div','strategy-chart-grid');
 const histCard=el('article','strategy-report-card');histCard.append(histTitle,histHelp,hist,histTicks);histHelp.textContent='See the spread of values across your selection. Taller bars represent more cells or samples.';
 const percentile=el('article','strategy-report-card');percentile.append(el('h3','','Percentile distribution'),el('p','hint','The middle box holds half the values. Whiskers cover the 10th to 90th percentiles.'),s('svg',{id:'spatialPercentiles',viewBox:'0 0 550 160',role:'img','aria-label':'Percentile distribution and threshold'}));const share=el('div','spatial-share');share.id='spatialShare';percentile.append(share);
 cards.append(histCard,percentile);profile.classList.add('strategy-report-card');panel.insertBefore(profile,$('metrics'));panel.insertBefore(cards,$('metrics'));
 panel.querySelector('.result-intro .eyebrow').textContent='Analysis charts';
 panel.querySelector('.result-intro button').textContent='Explore time series';
 panel.querySelector('details.result-details').open=false;
 $('sendToSeries').addEventListener('click',()=>close($('spatialReport')));
 // Time-series results are also a chart-first dialog.
 function syncSeriesDates(){for(const [from,to] of [['periodStart','seriesStartDate'],['periodEnd','seriesEndDate']]){const a=$(from),b=$(to);if([...a.options].map(o=>o.value).join('|')!==[...b.options].map(o=>o.value).join('|'))b.replaceChildren(...[...a.options].map(o=>new Option(o.text,o.value)));b.disabled=!a.options.length;b.value=a.value}}
 for(const [from,to] of [['periodStart','seriesStartDate'],['periodEnd','seriesEndDate']])$(to).onchange=()=>{$(from).value=$(to).value;$(from).dispatchEvent(new Event('change'))};
 const seriesPanel=$('seriesPanel');$('seriesReportContents').append(seriesPanel);
 const sm=$('seriesMetrics');seriesPanel.insertBefore(sm,$('seriesChart').nextElementSibling.nextElementSibling);
 const seriesTable=seriesPanel.querySelector('.scrolltable');const seriesDetails=el('details','strategy-report-card');seriesDetails.append(el('summary','','Daily values'));seriesTable.before(seriesDetails);seriesDetails.append(seriesTable);
 function invalidateSpatial(){$('openSpatialResults').disabled=true;close($('spatialReport'));update()}
 function invalidateSeries(){$('openSeriesResults').disabled=true;close($('seriesReport'))}
 function renderPercentile(d){
  const svg=$('spatialPercentiles');svg.replaceChildren();const share=$('spatialShare');share.replaceChildren();
  if(!d.count||!Number.isFinite(d.min)||!Number.isFinite(d.max)){svg.append(s('text',{x:20,y:75,fill:'#a8bbc6'},'No valid values for this selection.'));return}
  let lo=d.min,hi=d.max;if(lo===hi){lo-=.5;hi+=.5}const x=v=>36+(v-lo)/(hi-lo)*478,y=76;
  for(let i=0;i<5;i++){const v=lo+(hi-lo)*i/4;svg.append(s('line',{x1:x(v),x2:x(v),y1:30,y2:121,stroke:'#344854'}),s('text',{x:x(v),y:143,fill:'#a8bbc6','font-size':11,'text-anchor':'middle'},fmt(v)))}
  svg.append(s('line',{x1:x(d.p10),x2:x(d.p90),y1:y,y2:y,stroke:'#92d8c9','stroke-width':3}),s('line',{x1:x(d.p10),x2:x(d.p10),y1:y-12,y2:y+12,stroke:'#92d8c9','stroke-width':2}),s('line',{x1:x(d.p90),x2:x(d.p90),y1:y-12,y2:y+12,stroke:'#92d8c9','stroke-width':2}),s('rect',{x:x(d.p25),width:Math.max(1,x(d.p75)-x(d.p25)),y:y-20,height:40,fill:'#529e91','fill-opacity':.4,stroke:'#92d8c9'}),s('line',{x1:x(d.median),x2:x(d.median),y1:y-20,y2:y+20,stroke:'#fff','stroke-width':2}),s('circle',{cx:x(d.mean),cy:y,r:5,fill:'#f3b766'}));
  if(d.threshold>=lo&&d.threshold<=hi){svg.append(s('line',{x1:x(d.threshold),x2:x(d.threshold),y1:25,y2:121,stroke:'#f3b766','stroke-dasharray':'4 4'}),s('text',{x:x(d.threshold),y:19,'text-anchor':'middle',fill:'#f3b766','font-size':11},'Threshold'))}
  const p=d.above_threshold_percent;if(Number.isFinite(p)){const bar=el('div','share-bar');const f=el('div','share-fill');f.style.width=p+'%';bar.append(f);share.append(el('strong','',fmt(p)+'% at or above '+fmt(d.threshold)),bar,el('p','hint','The amber portion meets the selected threshold. NoData is excluded.'))}
 }
 function showSpatial(d){$('openSpatialResults').disabled=false;note('spatialReportSub',d.date+' · '+(d.selection_info?.name||d.mode)+' · '+(d.mode==='region'?(d.sampled?'Overview sample':'Native cells'):'Native samples')+(d.unit?' · '+d.unit:''));renderPercentile(d);open($('spatialReport'));update()}
 function showSeries(r){$('openSeriesResults').disabled=false;note('seriesReportSub',r.start+' to '+r.end+' · '+(r.info?.name||'Fixed geometry')+' · '+r.rows.length+' observations');open($('seriesReport'))}
 $('openSpatialResults').onclick=()=>open($('spatialReport'));$('openSeriesResults').onclick=()=>open($('seriesReport'));
 $('spatialReportClose').onclick=()=>close($('spatialReport'));$('seriesReportClose').onclick=()=>close($('seriesReport'));
 // Transect picks are useful only when the user can immediately see the map.
 $('profile').addEventListener('click',()=>close($('spatialReport')));$('profileSegments').addEventListener('click',e=>{if(e.target.closest('button'))close($('spatialReport'))});
 const strategyDialog=$('strategyReport'),strategyCharts=strategyDialog.querySelector('.strategy-chart-grid'),temporal=$('strategyTemporalReport'),table= $('strategyResultTable').closest('details');
 function layoutStrategyReport(isTemporal){const metric=$('strategyMetric').parentNode;metric.hidden=!isTemporal;if(isTemporal)strategyCharts.before(temporal);else table.after(temporal);strategyDialog.scrollTop=0;update()}
 window.guidedUI={step,paneChanged,dateChanged,showSpatial,invalidateSpatial,showSeries,invalidateSeries,layoutStrategyReport,syncSeriesDates};
 // Drag or use arrow keys on the panel dividers. Keep a usable central map.
 const ws=$('workspace'),mq=matchMedia('(max-width:980px)');let drag=null;
 function panelWidth(side){return $(side==='left'?'leftPanel':'rightPanel').getBoundingClientRect().width}
 function maxWidth(side){const other=panelWidth(side==='left'?'right':'left');return Math.max(220,Math.min(660,ws.clientWidth-other-315))}
 function resizePanel(side,width,refresh=true){
  if(mq.matches)return;const lim=maxWidth(side),w=Math.round(Math.max(220,Math.min(lim,width)));ws.classList.add('manual-'+side);ws.style.setProperty('--custom-'+side,w+'px');const sep=$(side+'Splitter');sep.setAttribute('aria-valuemin','220');sep.setAttribute('aria-valuemax',String(lim));sep.setAttribute('aria-valuenow',String(w));if(refresh)requestAnimationFrame(()=>map.invalidateSize({pan:false}));
 }
 for(const side of ['left','right']){
  const sep=$(side+'Splitter');sep.setAttribute('aria-valuemin','220');sep.setAttribute('aria-valuemax','660');sep.setAttribute('aria-valuenow',String(Math.round(panelWidth(side))));
  sep.addEventListener('pointerdown',e=>{if(mq.matches||e.button!==0)return;e.preventDefault();sep.setPointerCapture(e.pointerId);drag={side,x:e.clientX,w:panelWidth(side),id:e.pointerId};ws.classList.add('panel-resizing')});
  sep.addEventListener('pointermove',e=>{if(drag?.id===e.pointerId&&drag.side===side)resizePanel(side,drag.w+(e.clientX-drag.x)*(side==='left'?1:-1),false)});
  function end(e){if(drag?.id!==e.pointerId)return;drag=null;ws.classList.remove('panel-resizing');window.settingsUI?.rememberPanel(side,panelWidth(side));map.invalidateSize({pan:false})}
  sep.addEventListener('pointerup',end);sep.addEventListener('pointercancel',end);sep.addEventListener('lostpointercapture',end);
  sep.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const sign=(e.key==='ArrowRight'?1:-1)*(side==='left'?1:-1);resizePanel(side,e.key==='Home'?220:e.key==='End'?maxWidth(side):panelWidth(side)+24*sign);window.settingsUI?.rememberPanel(side,panelWidth(side))})
 }
 const fitPanels=()=>{if(!mq.matches){for(const side of ['left','right'])if(ws.classList.contains('manual-'+side)&&panelWidth(side))resizePanel(side,panelWidth(side),false);requestAnimationFrame(()=>map.invalidateSize({pan:false}))}};window.addEventListener('resize',fitPanels);window.addEventListener('firecon-panelstate',fitPanels);syncSeriesDates();window.guidedUI.restorePanels=(prefs)=>{for(const side of ['left','right']){ws.classList.remove('manual-'+side);ws.style.removeProperty('--custom-'+side);const w=prefs?.[side];if(Number.isFinite(w)&&!mq.matches)resizePanel(side,w,false)}requestAnimationFrame(()=>map.invalidateSize({pan:false}))};
 dateChanged();update()
})();
