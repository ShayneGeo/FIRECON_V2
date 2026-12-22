/* Task-based entry to the existing strategy engine. Changing an objective never deletes zones. */
'use strict';
(()=>{
 const specs={
  fire:{title:'Conditions around a wildfire',help:'Select one fire. FIRECON will create the comparison zones automatically.'},
  lines:{title:'Compare control or contingency lines',help:'Draw or import a line. Repeat for another proposed line; each is automatically buffered.'},
  pods:{title:'Compare PODs or management areas',help:'Draw or import an area, then add another. A single area can also be analyzed.'},
  season:{title:'Explore seasonal trends',help:'Draw or import the fixed areas or corridors you want to follow through time. Choose dates in the next step.'},
  custom:{title:'Custom comparison set',help:'Mix areas, corridors and perimeter zones. Select the zones you want to include.'}
 };
 let active=null,awaitFire=false,counts={included:0,total:0,working:false};
 const toggle=(id,show)=>$(id).hidden=!show;
 function update(included=counts.included,total=counts.total,working=counts.working){
  counts={included,total,working};
  toggle('objectiveResumeZones',total>0);
  const message=working?'Analysis in progress.':included===0?'Add a zone before continuing.':included===1?'1 zone ready. Add another for a side-by-side comparison, or continue with one.':included+' zones ready. Continue to compare them.';
  note('objectiveReadiness',message);$('strategyContinue').textContent=active==='season'?'Choose dates':'Continue to analysis';
  $('objectiveChange').disabled=working;$('objectiveChooseFire').disabled=working;
  note('objectiveFireQuickContext','Quick analysis uses the selected raster date'+(date?' ('+date+')':'')+' and threshold ≥ '+$('strategyThreshold').value+'. Only the newly created perimeter zones enter this quick run.');
 }
 function activate(key,fromStudy=false){
  if(!specs[key])return;
  awaitFire=false;
  if(!fromStudy&&active!==key)window.strategyUI?.discardStudy();
  active=key;toggle('strategyObjectiveChooser',false);toggle('strategyObjectiveWork',true);toggle('objectiveFirePick',key==='fire');toggle('strategyAddTools',key!=='fire');
  toggle('strategyAreaTools',['pods','season','custom'].includes(key));toggle('strategyLineTools',['lines','season','custom'].includes(key));toggle('strategyKindGroup',['lines','custom','season'].includes(key));toggle('strategyUsePerimeter',key==='custom');
  const kind=$('strategyKind');for(const option of kind.options)option.hidden=key==='lines'&&!['Control line','Contingency line'].includes(option.value);
  kind.value=key==='lines'?'Control line':key==='pods'?'POD':'Custom zone';
  note('objectiveTitle',specs[key].title);note('objectiveHelp',specs[key].help);
  note('strategyImportLabel',key==='lines'?'Import line GeoJSON':key==='pods'?'Import area GeoJSON':'Import WGS84 GeoJSON');
  note('objectiveFireStatus','Pick a fire on the map or from the Fires list.');
  if(key==='fire'&&!fromStudy)toggle('strategyStudyBox',false);
  if(key==='season')$('strategyPeriod').open=true;
  window.guidedUI?.step('strategy',1);update();
 }
 function chooser(){
  if(counts.working)return;awaitFire=false;active=null;window.strategyUI?.discardStudy();toggle('strategyObjectiveChooser',true);toggle('strategyObjectiveWork',false);note('strategyMessage',counts.total?'Your existing zones are retained. Choose an objective or resume your comparison.':'Choose an objective to get started.');update()
 }
 function configure(){
  if(!active)activate('custom');
  if(active==='season'){$('strategyPeriod').open=true;$('strategyRunDaily').classList.remove('primary')}
  else $('strategyRunDaily').classList.add('primary');
 }
 function ensureForSelection(mode){if(!active||active==='fire'||(active==='lines'&&mode==='region')||(active==='pods'&&mode==='line'))activate('custom')}
 for(const b of document.querySelectorAll('[data-objective]'))b.onclick=()=>activate(b.dataset.objective);
 $('objectiveChange').onclick=chooser;$('objectiveResumeZones').onclick=()=>activate('custom');
 $('objectiveChooseFire').onclick=()=>{
  awaitFire=true;note('objectiveFireStatus','Choose a fire on the map or from the Fires list. We will bring its full perimeter here.');
  if(!$('fireEnabled').checked){$('fireEnabled').checked=true;$('fireEnabled').dispatchEvent(new Event('change'))}
  window.workspaceUI?.show('firesPane')
 };
 $('strategyThreshold').addEventListener('input',()=>update());
 window.objectiveUI={reset:chooser,activate,update,configure,ensureForSelection,takeFireSelection(){if(!awaitFire||active!=='fire')return false;awaitFire=false;note('objectiveFireStatus','Loading full perimeter…');return true},studyReady(){awaitFire=false;toggle('objectiveFirePick',false);note('objectiveFireStatus','Perimeter loaded.');update()},studyClosed(){toggle('objectiveFirePick',active==='fire');note('objectiveFireStatus','Choose another fire, or use the zones below.');update()},studyFailed(message){awaitFire=false;if(active==='fire'){toggle('objectiveFirePick',true);note('objectiveFireStatus',message+' Choose a fire to try again.',true)}},get objective(){return active}};
 const initial=window.strategyUI?.counts();if(initial)update(initial.included,initial.total,initial.working);chooser()
})();
