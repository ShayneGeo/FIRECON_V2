/* Browser-local UI preferences only. No credentials, location, raster data, or analysis geometry. */
'use strict';
(()=>{
 const key='firecon.preferences.v2',defaults=Object.freeze({theme:'dark',palette:'fire',basemap:'satellite',opacity:80,threshold:70,largest:20,perimeter:500,corridor:150,rememberPanels:true,panels:{left:null,right:null}});
 let storageAvailable=true,stored={};
 try{const raw=localStorage.getItem(key);if(raw)stored=JSON.parse(raw)||{}}catch{storageAvailable=false}
 const choices={theme:['dark','light','system'],palette:['fire','reverse','cividis','viridis','magma','exceedance'],basemap:['satellite','street','none']};
 function bounded(v,min,max,otherwise,integer=false){return typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v))?v:otherwise}
 function sanitize(input){
  const out={...defaults,panels:{...defaults.panels}};
  for(const [k,opts] of Object.entries(choices))if(opts.includes(input?.[k]))out[k]=input[k];
  out.opacity=bounded(input?.opacity,0,100,defaults.opacity);
  out.threshold=typeof input?.threshold==='number'&&Number.isFinite(input.threshold)?input.threshold:defaults.threshold;
  out.largest=bounded(input?.largest,1,50,defaults.largest,true);out.perimeter=bounded(input?.perimeter,30,20000,defaults.perimeter);out.corridor=bounded(input?.corridor,15,10000,defaults.corridor);
  out.rememberPanels=typeof input?.rememberPanels==='boolean'?input.rememberPanels:defaults.rememberPanels;
  if(out.rememberPanels)for(const side of ['left','right'])out.panels[side]=bounded(input?.panels?.[side],220,660,null);
  return out
 }
 let prefs=sanitize(stored);
 const media=matchMedia('(prefers-color-scheme: light)');
 function theme(){document.documentElement.dataset.theme=prefs.theme==='system'?(media.matches?'light':'dark'):prefs.theme}
 function commit(){try{localStorage.setItem(key,JSON.stringify(prefs));storageAvailable=true}catch{storageAvailable=false}theme();return storageAvailable}
 function patch(delta){prefs=sanitize({...prefs,...delta});return commit()}
 function reset(){prefs=sanitize({});try{localStorage.removeItem(key);storageAvailable=true}catch{storageAvailable=false}theme();return storageAvailable}
 function snapshot(){return {...prefs,panels:{...prefs.panels}}}
 window.fireconPrefs={get:k=>k==='panels'?{...prefs.panels}:prefs[k],patch,reset,snapshot,available:()=>storageAvailable,theme};
 media.addEventListener?.('change',theme);theme()
})();
