/* Settings bind the existing view controls to local preferences. */
'use strict';
(()=>{
 const prefs=window.fireconPrefs;let syncing=false;
 const formatStatus=(ok,text='Saved on this browser.')=>note('settingsStatus',ok?text:'Browser storage is unavailable. Changes apply only to this session.',!ok);
 function setThemeButtons(){const theme=prefs.get('theme');for(const b of document.querySelectorAll('[data-theme-choice]'))b.setAttribute('aria-pressed',String(b.dataset.themeChoice===theme))}
 function previewPalette(){
  const p=$('palette').value||prefs.get('palette'),selected=$('palette').selectedOptions[0];
  $('settingsPalettePreview').style.background='linear-gradient(to right,'+(colors[p]||colors.fire).join(',')+')';note('layerPaletteName',selected?.textContent||p);
  note('settingsPaletteHint',p==='exceedance'?'Threshold highlight shows only cells at or above the highlight threshold set under Layers. Other analytical charts use the FIRECON spectrum.':'Changes the daily map and new comparison charts, not the underlying raster values.');
 }
 function syncOpacity(v){$('settingsOpacity').value=v;note('settingsOpacityLabel',v+'%');$('opacity').value=v;note('opText',v+'%')}
 function fillDefaults(){for(const [pref,id] of [['threshold','settingsThreshold'],['largest','settingsLargest'],['perimeter','settingsPerimeter'],['corridor','settingsCorridor']])$(id).value=prefs.get(pref)}
 function applyStartupAnalysis(){for(const id of ['threshold','strategyThreshold','largestThreshold','mapThreshold','maskThreshold'])$(id).value=prefs.get('threshold');$('largestN').value=prefs.get('largest');$('strategyRingWidth').value=prefs.get('perimeter');$('strategyBuffer').value=prefs.get('corridor');window.objectiveUI?.update()}
 function applyAppearance(){
  syncing=true;
  try{setThemeButtons();$('palette').value=prefs.get('palette');previewPalette();$('palette').dispatchEvent(new Event('change'));
   $('baseStyle').value=prefs.get('basemap');$('settingsBasemap').value=prefs.get('basemap');$('baseStyle').dispatchEvent(new Event('change'));
   syncOpacity(prefs.get('opacity'));$('opacity').dispatchEvent(new Event('input'));$('settingsRememberPanels').checked=prefs.get('rememberPanels')
  }finally{syncing=false}
 }
 function openSettings(){setThemeButtons();previewPalette();$('settingsBasemap').value=$('baseStyle').value;syncOpacity($('opacity').value);fillDefaults();$('settingsRememberPanels').checked=prefs.get('rememberPanels');formatStatus(prefs.available(),'Preferences are stored locally.');$('settingsDialog').showModal();$('settingsDialog').scrollTop=0}
 const closeSettings=()=>$('settingsDialog').close();
 $('settingsOpen').onclick=openSettings;$('layerSettings').onclick=openSettings;$('settingsClose').onclick=closeSettings;$('settingsDone').onclick=()=>{if(saveDefaults(false))closeSettings()};
 for(const b of document.querySelectorAll('[data-theme-choice]'))b.onclick=()=>{formatStatus(prefs.patch({theme:b.dataset.themeChoice}));setThemeButtons()};
 $('palette').addEventListener('change',()=>{previewPalette();if(!syncing)formatStatus(prefs.patch({palette:$('palette').value}))});
 $('settingsBasemap').onchange=()=>{$('baseStyle').value=$('settingsBasemap').value;$('baseStyle').dispatchEvent(new Event('change'))};
 $('baseStyle').addEventListener('change',()=>{$('settingsBasemap').value=$('baseStyle').value;if(!syncing)formatStatus(prefs.patch({basemap:$('baseStyle').value}))});
 $('settingsOpacity').oninput=()=>{$('opacity').value=$('settingsOpacity').value;$('opacity').dispatchEvent(new Event('input'))};
 $('opacity').addEventListener('input',()=>{syncOpacity($('opacity').value);if(!syncing)formatStatus(prefs.patch({opacity:Number($('opacity').value)}))});
 function saveDefaults(explicit=true){
  const fields=[['threshold','settingsThreshold',-Infinity,Infinity,false],['largest','settingsLargest',1,50,true],['perimeter','settingsPerimeter',30,20000,false],['corridor','settingsCorridor',15,10000,false]],delta={};
  for(const [k,id,lo,hi,int] of fields){const raw=$(id).value,v=Number(raw);if(raw.trim()===''||!Number.isFinite(v)||v<lo||v>hi||(int&&!Number.isInteger(v))){note('settingsStatus','Enter a valid '+$(id).previousElementSibling.textContent.toLowerCase()+'.',true);$(id).focus();return false}delta[k]=v}
  if(explicit||Object.entries(delta).some(([key,value])=>prefs.get(key)!==value))formatStatus(prefs.patch(delta),'Analysis defaults saved for the next page load.');fillDefaults();return true
 }
 $('settingsSaveDefaults').onclick=()=>saveDefaults();
 $('settingsRememberPanels').onchange=()=>{const remember=$('settingsRememberPanels').checked,panels=remember?{left:width('left'),right:width('right')}:{};formatStatus(prefs.patch({rememberPanels:remember,panels}));if(!remember)window.guidedUI?.restorePanels({})};
 function width(side){const v=$(side+'Panel').getBoundingClientRect().width;return v>=220&&v<=660?v:null}
 $('settingsReset').onclick=()=>{
  if(!confirm('Restore FIRECON preferences to their defaults? Your loaded imagery and session analysis zones will not be deleted.'))return;
  const ok=prefs.reset();applyAppearance();fillDefaults();window.guidedUI?.restorePanels({});formatStatus(ok,'Preferences restored. Analysis defaults apply next time you load FIRECON.')
 };
 window.settingsUI={previewPalette,rememberPanel(side,w){if(!prefs.get('rememberPanels')||!Number.isFinite(w)||w<220||w>660)return;prefs.patch({panels:{...prefs.get('panels'),[side]:w}})}};
 // Apply stored preferences before the first catalog response can overwrite defaults.
 applyStartupAnalysis();applyAppearance();fillDefaults();if(prefs.get('rememberPanels'))window.guidedUI?.restorePanels(prefs.get('panels'))
})();
