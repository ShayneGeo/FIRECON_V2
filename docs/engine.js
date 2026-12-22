/* FIRECON V2: bounded public range reads and numerical computation in a dedicated worker. */
'use strict';
importScripts('vendor/geotiff/geotiff.js','vendor/proj4/proj4.js');
proj4.defs('EPSG:5070','+proj=aea +lat_1=29.5 +lat_2=45.5 +lat_0=23 +lon_0=-96 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs');
const R=6378137, HALF=Math.PI*R, MPP=2*HALF/256;
const MAX_WINDOW=1024*1024, MAX_BLOCKS=64, MAX_HTTP=16*1024*1024, MAX_SOURCES=32, MAX_RAW=96;
let sources=new Map(), rawTiles=new Map(), decoded=new Map(), decodedBytes=0, active=new Map(), network=0, netWait=[], metrics={requests:0,bytes:0};
let latestTileGroup=0;
const aborted=s=>{if(s?.aborted)throw new DOMException('Cancelled','AbortError')};
function touch(m,k,v,limit){m.delete(k);m.set(k,v);while(m.size>limit)m.delete(m.keys().next().value);return v}
async function netSlot(signal){
 aborted(signal);
 if(network>=6) await new Promise((resolve,reject)=>{const job={resolve,reject,signal};netWait.push(job);if(signal)signal.addEventListener('abort',()=>{let i=netWait.indexOf(job);if(i>=0){netWait.splice(i,1);reject(new DOMException('Cancelled','AbortError'))}},{once:true})});
 else network++;
 if(signal?.aborted){release();aborted(signal)}
}
function release(){while(netWait.length){const j=netWait.shift();if(!j.signal?.aborted){j.resolve();return}}network--}
function fail(t){throw Error(t)}
class StrictClient {
 constructor(url){this.url=url;this.lastError=null}
 async request({headers,signal}={}){
  const range=new Headers(headers).get('Range'),m=/^bytes=(\d+)-(\d+)$/.exec(range||'');
  if(!m)fail('Only finite single byte ranges are permitted.');
  const a=Number(m[1]),b=Number(m[2]);if(b<a||b-a+1>MAX_HTTP)fail('Requested range exceeds 16 MiB; prepare a tiled COG.');
  await netSlot(signal);
  const ctl=new AbortController(),kill=()=>ctl.abort();signal?.addEventListener('abort',kill,{once:true});
  const timer=setTimeout(kill,45000);
  try{
   let r;try{r=await fetch(this.url,{headers:{Range:range},credentials:'omit',signal:ctl.signal,cache:'no-store'})}catch(e){if(signal?.aborted)aborted(signal);fail('Public raster request failed. Check internet, HTTPS, and bucket CORS.')}
   if(r.status!==206){r.body?.cancel().catch(()=>{});fail(r.status===200?'Server ignored Range; full-file download blocked.':`Public raster returned HTTP ${r.status}.`)}
   const cr=r.headers.get('Content-Range'),p=/^bytes\s+(\d+)-(\d+)\/(\d+)$/.exec(cr||'');
   if(!p||+p[1]!==a||+p[2]!==Math.min(b,+p[3]-1)){r.body?.cancel().catch(()=>{});fail('Content-Range missing or invalid. OSN must expose Content-Range to GitHub Pages.')}
   const expected=+p[2]-a+1;if(expected<1||expected>MAX_HTTP){r.body?.cancel().catch(()=>{});fail('Unexpected partial response size.')}
   const data=new Uint8Array(expected),reader=r.body.getReader();let n=0;
   try{while(true){const v=await reader.read();if(v.done)break;if(n+v.value.length>expected){await reader.cancel();fail('Range response exceeded advertised length.')}data.set(v.value,n);n+=v.value.length}}
   finally{reader.releaseLock()}
   if(n!==expected)fail('Truncated HTTP range response.');
   metrics.requests++;metrics.bytes+=n;
   return {ok:true,status:206,getHeader:key=>r.headers.get(key),getData:async()=>data.buffer};
  }catch(e){this.lastError=e?.message||String(e);throw e}finally{clearTimeout(timer);signal?.removeEventListener('abort',kill);release()}
 }
}
function defEPSG(code){
 if(code===4326||code===3857||code===5070)return 'EPSG:'+code;
 if((code>=32601&&code<=32660)||(code>=32701&&code<=32760)){const name='EPSG:'+code;proj4.defs(name,`+proj=utm +zone=${code%100} ${code>=32700?'+south':''} +datum=WGS84 +units=m +no_defs`);return name}
 if(code>=26901&&code<=26923){const name='EPSG:'+code;proj4.defs(name,`+proj=utm +zone=${code%100} +datum=NAD83 +units=m +no_defs`);return name}
 fail('Unsupported raster CRS (EPSG:'+code+'). Prepare an EPSG:5070, 3857, 4326, or standard UTM COG.');
}
const limit=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
function wgsDist(a,b){const rad=Math.PI/180,dlat=(b[1]-a[1])*rad,dlon=(b[0]-a[0])*rad,k=Math.sin(dlat/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dlon/2)**2;return 2*6371008.8*Math.asin(Math.min(1,Math.sqrt(k)))}
function sourceKey(rec){return rec.url+'|'+rec.revision}
function levelInfo(im,origin,baseW,baseH,res,mask=null){
 return {im,mask,w:im.getWidth(),h:im.getHeight(),ox:origin[0],oy:origin[1],rx:res[0]*baseW/im.getWidth(),ry:res[1]*baseH/im.getHeight()};
}
async function openSource(rec,signal){
 const k=sourceKey(rec);
 if(sources.has(k)){const s=touch(sources,k,sources.get(k),MAX_SOURCES);return s}
 // Each opened source stores at most 3 MiB of compressed range blocks.
 const client=new StrictClient(rec.url);
 const promise=(async()=>{
  // Shared metadata opens are not cancelled by an individual off-screen tile.
  const signal=undefined;
  const tiff=await GeoTIFF.fromCustomClient(client,{allowFullFile:false,maxRanges:0,blockSize:65536,cacheSize:48},signal);
  const im=await tiff.getImage(0),dir=im.getFileDirectory(),geo=im.getGeoKeys(),w=im.getWidth(),h=im.getHeight();
  if(!im.isTiled||im.getTileWidth()>1024||im.getTileHeight()>1024)fail('Source is not efficiently tiled. Run the included COG preparation tool.');
  if(im.getSamplesPerPixel()!==1)fail('FIRECON expects single-band rasters. Prepare band 1 as a COG.');
  if(geo.GTRasterTypeGeoKey===2)fail('PixelIsPoint rasters are not supported; prepare a PixelIsArea COG.');
  if(dir.ModelTransformation)fail('Rotated or matrix-transformed rasters need COG normalization first.');
  const code=Number(geo.ProjectedCSTypeGeoKey||geo.GeographicTypeGeoKey),crs=defEPSG(code),res=im.getResolution(),origin=im.getOrigin();
  if(!(res[0]>0&&res[1]<0))fail('Unsupported raster orientation. Prepare a north-up COG.');
  const project=proj4('EPSG:3857',crs),lonlat=proj4('EPSG:4326',crs),native=levelInfo(im,origin,w,h,res);
  const levels=[native], masks=[]; const count=await tiff.getImageCount();
  if(count>40)fail('Unexpectedly many TIFF directories.');
  for(let i=1;i<count;i++){aborted(signal);const z=await tiff.getImage(i),d=z.getFileDirectory(),type=Number(d.NewSubfileType||0);if(type&4){masks.push(z);continue}
    if((type&1)&&z.isTiled&&z.getWidth()<=w&&z.getHeight()<=h&&z.getTileWidth()<=1024&&z.getTileHeight()<=1024)levels.push(levelInfo(z,origin,w,h,res))}
  // Do not silently ignore independent GDAL mask bands. Match by resolution.
  if(masks.length){for(const l of levels){l.mask=masks.find(m=>m.getWidth()===l.w&&m.getHeight()===l.h);if(!l.mask)fail('A TIFF mask has no matching overview. Use the included COG preparation tool.');}}
  levels.sort((a,b)=>Math.abs(a.rx)-Math.abs(b.rx));
  if(Math.max(w,h)>4096&&(levels.length<2||Math.max(levels.at(-1).w,levels.at(-1).h)>4096))fail('Large raster lacks sufficiently reduced internal overviews. Run the included COG preparation tool.');
  const md=im.getGDALMetadata(0)||{},read=(name,def)=>{const found=Object.keys(md).find(k=>k.toLowerCase()===name);return found===undefined?def:Number(md[found])};
  const scale=read('scale',1),offset=read('offset',0),nodata=im.getGDALNoData();
  if(!Number.isFinite(scale)||!Number.isFinite(offset))fail('Invalid scale or offset metadata.');
  const unit=String(md.UNITTYPE||md.unittype||md.unit||'');
  const xmin=origin[0],xmax=xmin+w*res[0], ymax=origin[1],ymin=ymax+h*res[1];
  const pts=[];for(let i=0;i<=32;i++){const f=i/32;pts.push([xmin+(xmax-xmin)*f,ymin],[xmin+(xmax-xmin)*f,ymax],[xmin,ymin+(ymax-ymin)*f],[xmax,ymin+(ymax-ymin)*f])}
  const ll=pts.map(p=>lonlat.inverse(p)).filter(p=>p.every(Number.isFinite));if(!ll.length)fail('Could not calculate raster bounds.');
  const bounds=[Math.min(...ll.map(p=>p[0])),Math.min(...ll.map(p=>p[1])),Math.max(...ll.map(p=>p[0])),Math.max(...ll.map(p=>p[1]))];
  const center=lonlat.inverse([(xmin+xmax)/2,(ymin+ymax)/2]),ground=wgsDist(center,lonlat.inverse([(xmin+xmax)/2+res[0],(ymin+ymax)/2]));
  const nativeZoom=Math.ceil(Math.log2(MPP*Math.cos(center[1]*Math.PI/180)/ground));
  const s={rec,tiff,client,im,levels,native,crs,code,project,lonlat,scale,offset,nodata,unit,ground,bounds};
  const coarse=levels.at(-1),suggested_min=0,suggested_max=100;
  s.meta={date:rec.date,revision:rec.revision,width:w,height:h,crs,resolution:[Math.abs(res[0]),Math.abs(res[1])],bounds,unit,display_width:coarse.w,display_height:coarse.h,display_overviews:levels.length-1,display_resolution:[Math.abs(coarse.rx),Math.abs(coarse.ry)],native_source_zoom:nativeZoom,source_ground_resolution_m:ground,suggested_min,suggested_max,tiled:true,overview_count:levels.length-1};
  return s;
 })();
 touch(sources,k,promise,MAX_SOURCES);
 try{return await promise}catch(e){if(sources.get(k)===promise)sources.delete(k);throw Error(client.lastError||e?.message||String(e))}
}
function blocks(l,w){let tw=l.im.getTileWidth(),th=l.im.getTileHeight();return (Math.ceil(w[2]/tw)-Math.floor(w[0]/tw))*(Math.ceil(w[3]/th)-Math.floor(w[1]/th))}
function windowFor(l,xmin,ymin,xmax,ymax){return [limit(Math.floor((xmin-l.ox)/l.rx),0,l.w),limit(Math.floor((ymax-l.oy)/l.ry),0,l.h),limit(Math.ceil((xmax-l.ox)/l.rx)+1,0,l.w),limit(Math.ceil((ymin-l.oy)/l.ry)+1,0,l.h)]}
function fits(l,w){return (w[2]-w[0])*(w[3]-w[1])<=MAX_WINDOW&&blocks(l,w)<=MAX_BLOCKS}
function decodedBlock(s,l,x,y){
 const key=sourceKey(s.rec)+`|${l.w}x${l.h}|${x},${y}`;
 if(decoded.has(key)){const d=decoded.get(key);decoded.delete(key);decoded.set(key,d);return d.promise}
 const tw=l.im.getTileWidth(),th=l.im.getTileHeight(),w=[x,y,Math.min(l.w,x+tw),Math.min(l.h,y+th)],width=w[2]-w[0],height=w[3]-w[1],bytes=width*height*8;
 const promise=(async()=>{
  const raw=await l.im.readRasters({window:w,samples:[0],interleave:true});
  const mask=l.mask?await l.mask.readRasters({window:w,samples:[0],interleave:true}):null,vals=new Float64Array(raw.length);
  for(let i=0;i<raw.length;i++){const v=Number(raw[i]);vals[i]=(!Number.isFinite(v)||v===s.nodata||(mask&&!mask[i]))?NaN:v*s.scale+s.offset}
  return {vals,width,height};
 })().catch(e=>{throw Error(s.client.lastError||e?.message||String(e))});
 const item={promise,bytes};decoded.set(key,item);decodedBytes+=bytes;
 while(decodedBytes>64*1024*1024&&decoded.size>1){const k=decoded.keys().next().value,d=decoded.get(k);decoded.delete(k);decodedBytes-=d.bytes}
 promise.catch(()=>{if(decoded.get(key)===item){decoded.delete(key);decodedBytes-=bytes}});
 return promise;
}
async function readWindow(s,l,w,signal){
 if(w[2]<=w[0]||w[3]<=w[1])return new Float64Array();
 if(!fits(l,w))fail('Selection would read too many source blocks. Zoom in or use a smaller region.');
 const ww=w[2]-w[0],hh=w[3]-w[1],out=new Float64Array(ww*hh),tw=l.im.getTileWidth(),th=l.im.getTileHeight();
 // Cache decoded source blocks so many close-zoom XYZ tiles and point clicks reuse a single read.
 for(let y=Math.floor(w[1]/th)*th;y<w[3];y+=th)for(let x=Math.floor(w[0]/tw)*tw;x<w[2];x+=tw){
  aborted(signal);const b=await decodedBlock(s,l,x,y);aborted(signal);
  const xa=Math.max(x,w[0]),xb=Math.min(x+b.width,w[2]),ya=Math.max(y,w[1]),yb=Math.min(y+b.height,w[3]);
  for(let r=ya;r<yb;r++){const from=(r-y)*b.width+xa-x;out.set(b.vals.subarray(from,from+xb-xa),(r-w[1])*ww+xa-w[0])}
 }
 return out;
}
function xyTile(z,x,y){const span=2*HALF/2**z;return [-HALF+x*span,HALF-y*span,span]}
async function tileValues(rec,z,x,y,signal){
 const key=sourceKey(rec)+`|${z}/${x}/${y}`;
 if(rawTiles.has(key))return touch(rawTiles,key,rawTiles.get(key),MAX_RAW);
 const s=await openSource(rec,signal),[left,top,span]=xyTile(z,x,y),step=span/256;
 const posX=new Float64Array(65536),posY=new Float64Array(65536);let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
 for(let r=0,i=0;r<256;r++){if(r%32===0)aborted(signal);for(let c=0;c<256;c++,i++){const p=s.project.forward([left+(c+.5)*step,top-(r+.5)*step]);posX[i]=p[0];posY[i]=p[1];if(Number.isFinite(p[0])&&Number.isFinite(p[1])){xmin=Math.min(xmin,p[0]);ymin=Math.min(ymin,p[1]);xmax=Math.max(xmax,p[0]);ymax=Math.max(ymax,p[1])}}}
 const values=new Float32Array(65536);values.fill(NaN);
 if(!Number.isFinite(xmin))return {values,level:0};
 const pixel=Math.max((xmax-xmin)/255,(ymax-ymin)/255);
 // Never magnify a reduced overview when source pixels are appropriate.
 let idx=0;for(let i=1;i<s.levels.length;i++)if(Math.max(Math.abs(s.levels[i].rx),Math.abs(s.levels[i].ry))<=pixel*1.05)idx=i;
 let l=s.levels[idx],w=windowFor(l,xmin,ymin,xmax,ymax);
 // At broad scales, allow a coarser overview rather than excessive downloads; show actual level.
 while(!fits(l,w)&&idx+1<s.levels.length){l=s.levels[++idx];w=windowFor(l,xmin,ymin,xmax,ymax)}
 if(!fits(l,w))fail('Too many blocks at this scale. Prepare a COG with more overviews.');
 const data=await readWindow(s,l,w,signal),ww=w[2]-w[0];
 for(let i=0;i<values.length;i++){const c=Math.floor((posX[i]-l.ox)/l.rx),r=Math.floor((posY[i]-l.oy)/l.ry);if(c>=w[0]&&c<w[2]&&r>=w[1]&&r<w[3])values[i]=data[(r-w[1])*ww+c-w[0]]}
 const result={values,level:idx,spacing:Math.max(Math.abs(l.rx),Math.abs(l.ry))};aborted(signal);return touch(rawTiles,key,result,MAX_RAW);
}
function colorize(vals,lo,hi,colors,mask){
 const rgb=colors.map(c=>[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)]),out=new Uint8ClampedArray(vals.length*4);
 for(let i=0;i<vals.length;i++){let v=vals[i];if(!Number.isFinite(v)||(mask&&v<lo))continue;const f=limit((v-lo)/(hi-lo),0,1)*(rgb.length-1),a=Math.min(rgb.length-2,Math.floor(f)),t=f-a;for(let c=0;c<3;c++)out[i*4+c]=rgb[a][c]+(rgb[a+1][c]-rgb[a][c])*t;out[i*4+3]=255}
 return out;
}
async function renderTile(p,signal){
 let vals,level=0,someOverview=false,someNative=false;
 if(!p.temporal){const a=await tileValues(p.records[0],p.z,p.x,p.y,signal);vals=a.values;level=a.level}
 else{
  const n=p.records.length,mean=new Float64Array(65536),m2=new Float64Array(65536),count=new Uint16Array(65536),hits=new Uint16Array(65536);
  let first=null,last=null;
  for(const rec of p.records){aborted(signal);const t=await tileValues(rec,p.z,p.x,p.y,signal);someOverview||=t.level>0;someNative||=t.level===0;
   if(p.mode==='change'){if(first===null)first=t.values;last=t.values;continue}
   for(let i=0;i<65536;i++){const v=t.values[i];if(!Number.isFinite(v))continue;const k=++count[i],d=v-mean[i];mean[i]+=d/k;m2[i]+=d*(v-mean[i]);if(v>=p.threshold)hits[i]++}
  }
  vals=new Float32Array(65536);vals.fill(NaN);
  for(let i=0;i<65536;i++){if(p.mode==='change'){if(Number.isFinite(first[i])&&Number.isFinite(last[i]))vals[i]=last[i]-first[i];continue}
   const k=count[i];if(!k||k/n*100<p.min_coverage||(p.mode==='std'&&k<2))continue;vals[i]=p.mode==='std'?Math.sqrt(m2[i]/k):p.mode==='persistence'?hits[i]/k*100:mean[i]}
  level=someOverview?1:0;
 }
 const rgba=colorize(vals,p.lo,p.hi,p.colors,p.mask);return {rgba,level,mixed:someOverview&&someNative,metrics};
}
function q(a,p){const x=(a.length-1)*p,i=Math.floor(x);return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(x-i)}
function summarize(v,threshold){
 const a=v.filter(Number.isFinite);if(!a.length)return {count:0,above_threshold_count:0,above_threshold_percent:null};
 let mean=0,m2=0,hit=0;for(let i=0;i<a.length;i++){const d=a[i]-mean;mean+=d/(i+1);m2+=d*(a[i]-mean);if(a[i]>=threshold)hit++}
 a.sort((x,y)=>x-y);const lo=a[0],hi=a.at(-1),span=hi-lo||1,edges=Array.from({length:25},(_,i)=>lo+span*i/24),counts=Array(24).fill(0);for(const x of a)counts[Math.min(23,Math.floor((x-lo)/span*24))]++;
 return {count:a.length,mean,median:q(a,.5),min:lo,max:hi,std:Math.sqrt(m2/a.length),range:hi-lo,p05:q(a,.05),p10:q(a,.1),p25:q(a,.25),p75:q(a,.75),p90:q(a,.9),p95:q(a,.95),iqr:q(a,.75)-q(a,.25),above_threshold_count:hit,above_threshold_percent:hit/a.length*100,histogram:{edges,counts}};
}
async function point(s,lon,lat,signal){
 const p=s.lonlat.forward([lon,lat]),l=s.native,col=Math.floor((p[0]-l.ox)/l.rx),row=Math.floor((p[1]-l.oy)/l.ry);
 if(!(col>=0&&col<l.w&&row>=0&&row<l.h))return {value:null,row:null,column:null};
 const a=await readWindow(s,l,[col,row,col+1,row+1],signal);return {row,column:col,value:Number.isFinite(a[0])?a[0]:null}
}
function inside(x,y,p){let yes=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j];if(((a[1]>y)!==(b[1]>y))&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])yes=!yes}return yes}
function geoArea(points){let sum=0;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];sum+=(b[0]-a[0])*Math.PI/180*(2+Math.sin(a[1]*Math.PI/180)+Math.sin(b[1]*Math.PI/180))}return Math.abs(sum*6371008.8**2/2)/1e6}
function geoline(a,b,f){const rad=Math.PI/180;let u=[Math.cos(a[1]*rad)*Math.cos(a[0]*rad),Math.cos(a[1]*rad)*Math.sin(a[0]*rad),Math.sin(a[1]*rad)],v=[Math.cos(b[1]*rad)*Math.cos(b[0]*rad),Math.cos(b[1]*rad)*Math.sin(b[0]*rad),Math.sin(b[1]*rad)],om=Math.acos(limit(u.reduce((acc,x,i)=>acc+x*v[i],0),-1,1));if(om<1e-10)return a;const s=Math.sin(om);let p=u.map((x,i)=>(x*Math.sin((1-f)*om)+v[i]*Math.sin(f*om))/s);return [Math.atan2(p[1],p[0])/rad,Math.atan2(p[2],Math.hypot(p[0],p[1]))/rad]}
function projectRegion(s,g){
  const polys=g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:null;
  if(!Array.isArray(polys)||!polys.length)fail('Select a valid polygon or multipolygon.');
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity,area=0,perimeter=0,vertices=0,projected=0;
  const rings=polys.map(poly=>{
   if(!Array.isArray(poly)||!poly.length)fail('Invalid perimeter polygon.');
   return poly.map((ring,k)=>{
    if(!Array.isArray(ring)||ring.length<4)fail('Invalid perimeter ring.');
    vertices+=ring.length;if(vertices>50000)fail('Perimeter exceeds 50,000 vertices. Draw a smaller analysis region.');
    if(ring.some(pt=>!Array.isArray(pt)||pt.length<2||!Number.isFinite(pt[0])||!Number.isFinite(pt[1])||Math.abs(pt[0])>180||Math.abs(pt[1])>90))fail('Invalid perimeter coordinates.');
    const pts=ring.slice();if(pts[0][0]===pts.at(-1)[0]&&pts[0][1]===pts.at(-1)[1])pts.pop();
    if(pts.length<3)fail('Invalid perimeter ring.');
    area+=(k===0?1:-1)*geoArea(pts);
    const out=[];
    for(let j=0;j<pts.length;j++){
     const a=pts[j],b=pts[(j+1)%pts.length],d=wgsDist(a,b),n=Math.min(128,Math.max(1,Math.ceil(d/5000)));perimeter+=d;
     if(Math.abs(a[0]-b[0])>180)fail('Antimeridian-crossing analysis geometry is unsupported.');
     for(let h=0;h<n;h++){const q=s.lonlat.forward([a[0]+(b[0]-a[0])*h/n,a[1]+(b[1]-a[1])*h/n]);if(!q.every(Number.isFinite))fail('Geometry cannot be projected.');out.push(q);xmin=Math.min(xmin,q[0]);xmax=Math.max(xmax,q[0]);ymin=Math.min(ymin,q[1]);ymax=Math.max(ymax,q[1]);if(++projected>100000)fail('Projected geometry is too complex.')}
    }return out;
   });
  });
 return {rings,xmin,xmax,ymin,ymax,area,perimeter};
}
function requiredLevel(s,geometry){
 const {xmin,xmax,ymin,ymax}=projectRegion(s,geometry);
 for(let i=0;i<s.levels.length;i++){const l=s.levels[i];if(fits(l,windowFor(l,xmin,ymin,xmax,ymax)))return i}
 fail('Zone requires too many blocks. Choose a smaller area.');
}
async function analyze(p,signal){
 const s=await openSource(p.rec,signal),coords=p.coordinates,mode=p.mode,t=p.threshold;
 if(!Array.isArray(coords)||!coords.length||coords.length>5000||!Number.isFinite(t))fail('Invalid selection or threshold.');
 let result={date:p.rec.date,revision:p.rec.revision,unit:s.unit,mode,threshold:t,coordinates:coords},values=[];
 if(mode==='region'){
  const g=p.geometry||{type:'Polygon',coordinates:[[...coords,coords[0]]]};
  const {rings,xmin,xmax,ymin,ymax,area,perimeter}=projectRegion(s,g);
  let i=p.level===undefined?0:p.level;if(!Number.isInteger(i)||i<0||i>=s.levels.length)fail('Invalid requested sampling level.');let l=s.levels[i],w=windowFor(l,xmin,ymin,xmax,ymax);while(!fits(l,w)&&i+1<s.levels.length){l=s.levels[++i];w=windowFor(l,xmin,ymin,xmax,ymax)}
  if(!fits(l,w))fail('Region requires too many blocks. Choose a smaller area.');if(p.level!==undefined&&i!==p.level)fail('Zone does not fit the common sampling grid.');
  const a=await readWindow(s,l,w,signal);let selected=0,vmin=Infinity,vmax=-Infinity,locmin=null,locmax=null,ww=w[2]-w[0];
  // Active-edge scanline: even/odd rings exclude holes, and spans across polygons are unioned.
  const starts=new Map(),ends=new Map(),active=new Set(),events=(m,r,e)=>{if(!m.has(r))m.set(r,[]);m.get(r).push(e)};
  rings.forEach((poly,k)=>poly.forEach(ring=>ring.forEach((p,j)=>{
   const q=ring[(j+1)%ring.length];if(p[1]===q[1])return;
   const lo=Math.min(p[1],q[1]),hi=Math.max(p[1],q[1]);
   const first=Math.max(w[1],Math.floor((hi-l.oy)/l.ry-.5)+1),last=Math.min(w[3]-1,Math.floor((lo-l.oy)/l.ry-.5));
   if(first>last)return;const edge={k,p,q};events(starts,first,edge);events(ends,last+1,edge);
  })));
  for(let r=w[1];r<w[3];r++){
   aborted(signal);for(const e of ends.get(r)||[])active.delete(e);for(const e of starts.get(r)||[])active.add(e);
   const y=l.oy+(r+.5)*l.ry,byPoly=new Map();
   for(const {k,p,q} of active){if(!byPoly.has(k))byPoly.set(k,[]);byPoly.get(k).push(p[0]+(y-p[1])*(q[0]-p[0])/(q[1]-p[1]))}
   const spans=[];for(const xs of byPoly.values()){xs.sort((a,b)=>a-b);for(let j=0;j+1<xs.length;j+=2){const start=Math.max(w[0],Math.ceil((xs[j]-l.ox)/l.rx-.5)),end=Math.min(w[2],Math.ceil((xs[j+1]-l.ox)/l.rx-.5));if(start<end)spans.push([start,end])}}
   spans.sort((a,b)=>a[0]-b[0]);let previous=w[0];
   for(const [start,end] of spans){for(let c=Math.max(start,previous);c<end;c++){const x=l.ox+(c+.5)*l.rx;selected++;const v=a[(r-w[1])*ww+c-w[0]];if(!Number.isFinite(v))continue;values.push(v);if(v<vmin){vmin=v;locmin=[x,y]}if(v>vmax){vmax=v;locmax=[x,y]}}previous=Math.max(previous,end)}
  }
  Object.assign(result,{geometry:g,selection_info:p.selectionInfo||undefined,sampled:i>0,selected_cells:selected,sample_spacing_factor:Math.abs(l.rx/s.native.rx),sampling_level:i,grid_resolution:[Math.abs(l.rx),Math.abs(l.ry)],source_crs:s.crs,grid_origin:[l.ox,l.oy],area_km2:Math.max(0,area),perimeter_km:perimeter/1000,valid_percent:selected?100*values.length/selected:0,minimum_location:locmin?s.lonlat.inverse(locmin):null,maximum_location:locmax?s.lonlat.inverse(locmax):null});
  if(s.code===5070){const cellArea=Math.abs(l.rx*l.ry)/1e6;result.valid_area_km2=values.length*cellArea;result.above_threshold_area_km2=values.filter(v=>v>=t).length*cellArea}

 }else if(mode==='line'||mode==='points'){
  let pts=coords.map(p=>({lon:p[0],lat:p[1]}));
  if(mode==='line'){
   if(coords.length<2)fail('Draw a transect first.');let dist=[0];for(let i=1;i<coords.length;i++)dist.push(dist.at(-1)+wgsDist(coords[i-1],coords[i]));const length=dist.at(-1),n=Math.min(600,Math.max(2,Math.ceil(length/Math.max(s.ground,1))+1));if(!length)fail('Transect length is zero.');
   pts=[];let seg=0;for(let i=0;i<n;i++){const d=length*i/(n-1);while(seg<dist.length-2&&dist[seg+1]<d)seg++;const den=dist[seg+1]-dist[seg],a=geoline(coords[seg],coords[seg+1],den?(d-dist[seg])/den:0);pts.push({lon:a[0],lat:a[1],distance_km:d/1000})}
   Object.assign(result,{length_km:length/1000,spacing_m:length/(n-1)})
  }
  if(pts.length>600)fail('Maximum 600 samples.');
  // Group by native TIFF block: one decoded source block for many points.
  const l=s.native,tw=l.im.getTileWidth(),th=l.im.getTileHeight(),groups=new Map();
  for(const p of pts){const xy=s.lonlat.forward([p.lon,p.lat]),c=Math.floor((xy[0]-l.ox)/l.rx),r=Math.floor((xy[1]-l.oy)/l.ry);p.value=null;if(c<0||c>=l.w||r<0||r>=l.h)continue;const x=Math.floor(c/tw)*tw,y=Math.floor(r/th)*th,k=x+','+y;if(!groups.has(k))groups.set(k,{x,y,points:[]});groups.get(k).points.push({p,c,r})}
  if(groups.size>600)fail('Too many native blocks.');
  for(const g of groups.values()){aborted(signal);const w=[g.x,g.y,Math.min(g.x+tw,l.w),Math.min(g.y+th,l.h)],a=await readWindow(s,l,w,signal),ww=w[2]-w[0];for(const {p,c,r} of g.points){const v=a[(r-g.y)*ww+c-g.x];if(Number.isFinite(v)){p.value=v;values.push(v)}}}
  Object.assign(result,{sampled:false,requested_samples:pts.length,samples:pts,valid_percent:pts.length?100*values.length/pts.length:0})
 }else fail('Unsupported analysis mode.');
 if(p.bins!==undefined){
  const b=p.bins;if(!Array.isArray(b)||b.length!==3||!b.every(Number.isFinite)||!(b[0]<b[1]&&b[1]<b[2]))fail('Three increasing class breaks required.');
  const bins=[0,0,0,0];for(const v of values){if(Number.isFinite(v))bins[v<b[0]?0:v<b[1]?1:v<b[2]?2:3]++}
  result.class_breaks=b;result.class_counts=bins;
 }
 return {...result,...summarize(values,t)};
}
function squarePlan(s,p){
 if(s.code===4326)fail('Metric square export requires a projected raster.');
 const side=Number(p.side_km)*1000;if(!Number.isFinite(side)||side<10||side>500000)fail('Choose a square side of 0.01–500 km.');
 const c=s.lonlat.forward([Number(p.lon),Number(p.lat)]),n=Math.max(1,Math.round(side/Math.max(Math.abs(s.native.rx),Math.abs(s.native.ry)))),res=side/n;
 const xmin=c[0]-side/2,ymax=c[1]+side/2,xy=[[xmin,ymax],[xmin+side,ymax],[xmin+side,ymax-side],[xmin,ymax-side],[xmin,ymax]],w=windowFor(s.native,xmin,ymax-side,xmin+side,ymax);
 return {side_km:side/1000,width:n,height:n,resolution_m:res,coordinates:xy.map(x=>s.lonlat.inverse(x)),downloadable:n*n<=MAX_WINDOW&&fits(s.native,w),xmin,ymax,w};
}
async function squareExport(s,p,signal){
 const plan=squarePlan(s,p);if(!plan.downloadable)fail('Square exceeds the browser export limit (1 million pixels or 64 source blocks). Choose a smaller square.');
 const l=s.native,w=plan.w,data=await readWindow(s,l,w,signal),n=plan.width,res=plan.resolution_m,vals=new Float32Array(n*n);vals.fill(NaN);
 for(let r=0;r<n;r++)for(let c=0;c<n;c++){const x=plan.xmin+(c+.5)*res,y=plan.ymax-(r+.5)*res,col=Math.floor((x-l.ox)/l.rx),row=Math.floor((y-l.oy)/l.ry);if(col>=w[0]&&col<w[2]&&row>=w[1]&&row<w[3])vals[r*n+c]=data[(row-w[1])*(w[2]-w[0])+col-w[0]]}
 return GeoTIFF.writeArrayBuffer(vals,{width:n,height:n,ModelPixelScale:[res,res,0],ModelTiepoint:[0,0,0,plan.xmin,plan.ymax,0],GTModelTypeGeoKey:1,GTRasterTypeGeoKey:1,ProjectedCSTypeGeoKey:s.code,GeogCitationGeoKey:s.crs,GDAL_NODATA:'nan\0',BitsPerSample:[32],SampleFormat:[3],SamplesPerPixel:[1],StripByteCounts:[4*n*n]});
}
async function processMessage(msg,signal){
 const p=msg.data;
 if(msg.op==='tile')return renderTile(p,signal);
 if(msg.op==='info')return (await openSource(p.rec,signal)).meta;
 if(msg.op==='analysis')return analyze(p,signal);
 const s=await openSource(p.rec,signal);
 if(msg.op==='strategyPlan'){
  if(!Array.isArray(p.geometries)||!p.geometries.length||p.geometries.length>16)fail('Choose 1–16 zones.');
  const levels=p.geometries.map(g=>requiredLevel(s,g)),level=Math.max(...levels),l=s.levels[level];
  return {level,resolution:[Math.abs(l.rx),Math.abs(l.ry)],crs:s.crs,origin:[l.ox,l.oy],unit:s.unit,revision:p.rec.revision,native:level===0};
 }
 if(msg.op==='stretch'){
  const l=s.levels.at(-1);if(!fits(l,[0,0,l.w,l.h]))fail('Coarsest overview too large for automatic stretch. Set the display range manually.');
  const a=await readWindow(s,l,[0,0,l.w,l.h],signal),v=[];const stride=Math.max(1,Math.floor(a.length/20000));for(let i=0;i<a.length;i+=stride)if(Number.isFinite(a[i]))v.push(a[i]);if(!v.length)fail('No valid overview samples.');v.sort((a,b)=>a-b);const lo=q(v,.02),hi=q(v,.98);return {lo,hi:hi===lo?lo+1:hi};
 }
 if(msg.op==='point')return {...await point(s,p.lon,p.lat,signal),unit:s.unit,date:p.rec.date};
 if(msg.op==='square')return squarePlan(s,p);
 if(msg.op==='export')return squareExport(s,p,signal);
 fail('Unknown computation.');
}
self.onmessage=async e=>{
 const m=e.data;if(m.op==='cancel'){active.get(m.id)?.abort();return}
 const ctl=new AbortController();active.set(m.id,ctl);
 try{const value=await processMessage(m,ctl.signal);aborted(ctl.signal);const transfers=value instanceof ArrayBuffer?[value]:value?.rgba?[value.rgba.buffer]:[];self.postMessage({id:m.id,value},transfers)}
 catch(e){self.postMessage({id:m.id,error:e?.message||String(e),cancelled:ctl.signal.aborted})}
 finally{active.delete(m.id)}
};
