"""Controlled cross-origin browser test. No OSN credentials or real data."""
import argparse, tempfile, threading, io, json, re, os, time
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlsplit, parse_qs, unquote
from xml.sax.saxutils import escape
import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.shutil import copy
from rasterio.features import geometry_mask
from pyproj import Transformer
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]/'docs'
def fixture(folder):
    # 30m grid, centered near Colorado. Two dates with exact +5 change.
    lon,lat=-105.0,39.0
    x,y=Transformer.from_crs(4326,5070,always_xy=True).transform(lon,lat)
    shape=4096
    a=(np.indices((shape,shape),sparse=True)[0]%41+np.indices((shape,shape),sparse=True)[1]%37).astype('int16')
    a[:256,:256]=-9999
    for day,delta in [('20261029',0),('20261030',5)]:
        temp=folder/'stage.tif'
        v=np.where(a==-9999,a,a+delta).astype('int16')
        with rasterio.open(temp,'w',driver='GTiff',width=shape,height=shape,count=1,dtype='int16',crs='EPSG:5070',transform=from_origin(x-shape*15,y+shape*15,30,30),nodata=-9999,tiled=True,blockxsize=256,blockysize=256,compress='DEFLATE') as ds:
            ds.write(v,1);ds.scales=(0.5,);ds.offsets=(3.0,);ds.set_band_unit(1,"index")
        copy(temp,folder/f'Firecon_Westwide_{day}.tif',driver='COG',BLOCKSIZE=256,COMPRESS='DEFLATE',OVERVIEW_RESAMPLING='NEAREST',BIGTIFF='YES')
        temp.unlink()
    return lon,lat

def main(chrome):
  with tempfile.TemporaryDirectory() as td:
    data=Path(td);lon,lat=fixture(data);log=[];state={'ignore_range':False}
    # Full geometry: two disjoint polygons, one with a hole, near the COG center.
    def ring(a,b,c,d): return [[a,b],[c,b],[c,d],[a,d],[a,b]]
    geom={'type':'MultiPolygon','coordinates':[[ring(lon-.008,lat-.008,lon+.008,lat+.008),ring(lon-.003,lat-.003,lon+.003,lat+.003)],[ring(lon+.012,lat-.003,lon+.018,lat+.003)]]}
    fire={'type':'Feature','id':42,'geometry':geom,'properties':{'OBJECTID':42,'poly_IncidentName':'Fixture Fire','attr_POOState':'CO','poly_GISAcres':100,'poly_PolygonDateTime':1793318400000,'attr_PercentContained':20}}
    firedata={'type':'FeatureCollection','features':[fire]}
    global_fires=[fire]+[{'type':'Feature','id':j+100,'geometry':{'type':'Polygon','coordinates':[ring(lon-.005+j*.0002,lat-.005,lon-.003+j*.0002,lat-.003)]},'properties':{'OBJECTID':j+100,'poly_IncidentName':f'Global Fire {j:02d}','attr_POOState':'CO','poly_GISAcres':j*1000,'attr_IrwinID':f'fake-{j}','poly_PolygonDateTime':1793318400000}} for j in range(1,23)]
    global_fires.append({'type':'Feature','id':999,'geometry':global_fires[-1]['geometry'],'properties':{**global_fires[-1]['properties'],'OBJECTID':999,'poly_GISAcres':1}})
    snapshot={**firedata,'snapshot_date':'2026-10-30','captured_at':'2026-10-30T12:00:00Z'}
    class Bucket(BaseHTTPRequestHandler):
      def log_message(self,*a):pass
      def send_cors(self):
        self.send_header('Access-Control-Allow-Origin','*');self.send_header('Access-Control-Expose-Headers','Content-Range,Content-Length,ETag,Accept-Ranges')
      def do_GET(self):
        u=urlsplit(self.path);name=unquote(u.path).split('/')[-1]
        if u.path=='/nifc' or u.path=='/firehose/perimeters/2026-10-30.geojson':
          q=parse_qs(u.query);v=snapshot if u.path!='/nifc' else firedata
          if u.path=='/nifc' and q.get('returnIdsOnly')==['true']:
            v={'objectIds':[f['id'] for f in global_fires],'objectIdFieldName':'OBJECTID'}
          elif u.path=='/nifc' and 'objectIds' in q:
            ids=set(q['objectIds'][0].split(','));fs=[f for f in global_fires if str(f['id']) in ids]
            if q.get('returnGeometry')==['false']:v={'features':[{'attributes':f['properties']} for f in fs]}
            else:v={'type':'FeatureCollection','features':fs}
          b=json.dumps(v).encode();self.send_response(200);self.send_cors();self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b);return
        if u.path.startswith('/firehose/perimeters/'):
          self.send_response(404);self.send_cors();self.end_headers();return
        if u.path.rstrip('/')=='/firehose':
          params=parse_qs(u.query);prefix=params.get('prefix',[''])[0];files=sorted(f for f in data.glob('*.tif') if f.name.startswith(prefix))
          # Force pagination even for two files.
          i=int(params.get('continuation-token',['0'])[0]);f=files[i:i+1];more=i+1<len(files)
          xml='<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'+''.join(f'<Contents><Key>{escape(p.name)}</Key><ETag>test-{p.stat().st_size}</ETag><Size>{p.stat().st_size}</Size><LastModified>2026-12-18T00:00:00Z</LastModified></Contents>' for p in f)+f'<IsTruncated>{str(more).lower()}</IsTruncated>'+(f'<NextContinuationToken>{i+1}</NextContinuationToken>' if more else '')+'</ListBucketResult>'
          b=xml.encode();self.send_response(200);self.send_cors();self.send_header('Content-Type','application/xml');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b);return
        f=data/name
        if not f.is_file():self.send_error(404);return
        match=re.fullmatch(r'bytes=(\d+)-(\d+)',self.headers.get('Range',''))
        if not match or state['ignore_range']:
          log.append(('FULL',name));self.send_response(200);self.send_cors();self.send_header('Content-Length',str(f.stat().st_size));self.end_headers();return
        a,b=map(int,match.groups());b=min(b,f.stat().st_size-1)
        if a>b:self.send_error(416);return
        with f.open('rb') as h:h.seek(a);v=h.read(b-a+1)
        self.send_response(206);self.send_cors();self.send_header('Content-Range',f'bytes {a}-{b}/{f.stat().st_size}');self.send_header('Content-Length',str(len(v)));self.send_header('Content-Type','image/tiff');self.end_headers();self.wfile.write(v);log.append((len(v),name))
    bucket=ThreadingHTTPServer(('127.0.0.1',0),Bucket);port=bucket.server_address[1];threading.Thread(target=bucket.serve_forever,daemon=True).start()
    class Site(SimpleHTTPRequestHandler):
      def __init__(self,*a,**k):super().__init__(*a,directory=str(ROOT),**k)
      def log_message(self,*a):pass
      def do_GET(self):
        if self.path.startswith('/config.js'):
          d=f"window.FIRECON_CONFIG={{bucket:'http://127.0.0.1:{port}/firehose',dates:[],refreshSeconds:120,perimeterEndpoint:'http://127.0.0.1:{port}/nifc'}};".encode()
          self.send_response(200);self.send_header('Content-Type','application/javascript');self.send_header('Content-Length',str(len(d)));self.end_headers();self.wfile.write(d)
        else:super().do_GET()
    site=ThreadingHTTPServer(('127.0.0.1',0),Site);threading.Thread(target=site.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{site.server_address[1]}'
    with sync_playwright() as p:
      opts={'headless':True,'args':['--no-sandbox','--disable-gpu','--single-process','--no-zygote']}
      if chrome:opts['executable_path']=chrome
      browser=p.chromium.launch(**opts);page=browser.new_page(viewport={'width':1500,'height':940});errors=[]
      page.on('pageerror',lambda e:errors.append(str(e)))
      page.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
      page.goto(url,wait_until='domcontentloaded')
      try:page.wait_for_function("document.querySelector('#status').textContent==='Raster ready'",timeout=40000)
      except Exception:
        print('status',page.locator('#status').inner_text(),'connection',page.locator('#connection').inner_text(),'errors',errors);raise
      page.wait_for_function("document.querySelector('.leaflet-tile-pane canvas.leaflet-tile-loaded')",timeout=30000)
      assert page.locator('.version').inner_text()=='V2'
      assert page.locator('#dateSelect option').count()==2
      assert page.evaluate("colors.fire[0]==='#8f1735' && colors.fire.at(-1)==='#172554'")
      assert page.locator('#palette option[value=cividis]').count()==1
      print('PASS: CORS, paginated listing, startup, overview tiles')
      # Settings persist per browser; palette is in Settings rather than Layers.
      assert page.locator('#settingsDialog #palette').count()==1 and page.locator('#layersPane #palette').count()==0
      page.locator('#settingsOpen').click();page.locator('[data-theme-choice="light"]').click()
      page.select_option('#palette','cividis');page.select_option('#settingsBasemap','none')
      page.locator('#settingsOpacity').fill('67')
      page.locator('#settingsThreshold').fill('61');page.locator('#settingsPerimeter').fill('650');page.locator('#settingsCorridor').fill('230');page.locator('#settingsLargest').fill('18')
      # Done also saves any changed analysis defaults.
      assert page.evaluate("document.documentElement.dataset.theme")=='light'
      page.screenshot(path='/tmp/firecon_v2_official_settings_light.png')
      page.locator('#settingsDone').click()
      page.reload(wait_until='domcontentloaded')
      page.wait_for_function("document.querySelector('#status').textContent==='Raster ready'",timeout=40000)
      assert page.evaluate("document.documentElement.dataset.theme")=='light'
      assert page.locator('#palette').input_value()=='cividis'
      assert page.locator('#baseStyle').input_value()=='none' and page.locator('#opacity').input_value()=='67'
      assert page.locator('#threshold').input_value()=='61' and page.locator('#strategyRingWidth').input_value()=='650' and page.locator('#strategyBuffer').input_value()=='230' and page.locator('#largestN').input_value()=='18'
      assert page.evaluate("localStorage.getItem('firecon.preferences.v2')") is not None
      page.locator('#settingsOpen').click();page.once('dialog',lambda d:d.accept());page.locator('#settingsReset').click();page.locator('#settingsDone').click()
      page.reload(wait_until='domcontentloaded');page.wait_for_function("document.querySelector('#status').textContent==='Raster ready'",timeout=40000)
      assert page.evaluate("document.documentElement.dataset.theme")=='dark' and page.locator('#palette').input_value()=='fire'
      assert page.locator('#threshold').input_value()=='70'
      print('PASS: saved appearance and analysis defaults restored after reload; reset preferences')

      # Direct numerical checks use the same worker methods that power the UI.
      meta=page.evaluate("meta");assert meta['resolution']==[30,30] and meta['overview_count']>=2
      result=page.evaluate("""async ([lon,lat])=>await cloud.request('/api/point/2026-10-30?lon='+lon+'&lat='+lat)""",[lon,lat])
      with rasterio.open(data/'Firecon_Westwide_20261030.tif') as ds:
        xy=Transformer.from_crs(4326,5070,always_xy=True).transform(lon,lat);expect=float(next(ds.sample([xy]))[0])*ds.scales[0]+ds.offsets[0]
      assert result['value']==expect,(result,expect)
      with rasterio.open(data/'Firecon_Westwide_20261030.tif') as ds:
        xy=ds.transform*(100.5,100.5);ll=Transformer.from_crs(5070,4326,always_xy=True).transform(*xy)
      nd=page.evaluate("async ([lon,lat])=>cloud.request('/api/point/2026-10-30?lon='+lon+'&lat='+lat)",list(ll))
      assert nd['value'] is None,nd
      page.select_option('#dateSelect','2026-10-29');page.wait_for_function("document.querySelector('#mapDate').textContent.includes('2026-10-29')")
      page.select_option('#dateSelect','2026-10-30');page.wait_for_function("document.querySelector('#mapDate').textContent.includes('2026-10-30')")
      page.locator('#tabLayers').click();page.select_option('#baseStyle','none');page.locator('#zoomNative').click()
      try:page.wait_for_function("document.querySelector('#resolutionPill').textContent.includes('Native source')",timeout=18000)
      except Exception:
        print('zoom debug',page.evaluate("({zoom:map.getZoom(),center:map.getCenter(),meta:meta.native_source_zoom,last:layer.lastSampling,error:layer.lastError,tiles:Object.keys(layer._tiles),base:document.querySelector('#connection').textContent,pill:document.querySelector('#resolutionPill').textContent})"),'errors',errors,'requests',len(log));page.screenshot(path='/tmp/firecon_v2_zoomdebug.png');raise
      print('PASS: BigTIFF, scale/offset, NoData, exact native point, date switching and zoom detail')
      width=page.locator('#map').bounding_box()['width'];page.locator('#toggleLeft').click();page.wait_for_timeout(100);assert page.locator('#map').bounding_box()['width']>width
      page.locator('#toggleLeft').click()
      page.locator('#tabCompare').click();page.select_option('#temporalMode','change');page.locator('#applyTemporal').click()
      page.wait_for_function("document.querySelector('#mapDate').textContent==='Daily change'",timeout=30000)
      page.wait_for_function("document.querySelector('.leaflet-tile-pane canvas.leaflet-tile-loaded')",timeout=30000)
      page.select_option('#temporalMode','daily')
      r=page.evaluate("""async ([lon,lat])=>cloud.request('/api/analysis/2026-10-30/points',{body:JSON.stringify({coordinates:[[lon,lat],[lon+.002,lat]],threshold:30})})""",[lon,lat]);assert r['count']==2 and r['above_threshold_count']>=0
      r=page.evaluate("""async ([lon,lat])=>cloud.request('/api/analysis/2026-10-30/region',{body:JSON.stringify({coordinates:[[lon-.003,lat-.003],[lon+.003,lat-.003],[lon+.003,lat+.003],[lon-.003,lat+.003]],threshold:30})})""",[lon,lat]);assert r['count']>0 and not r['sampled']
      r=page.evaluate("""async ([lon,lat])=>cloud.request('/api/analysis/2026-10-30/line',{body:JSON.stringify({coordinates:[[lon-.003,lat],[lon+.003,lat]],threshold:30})})""",[lon,lat]);assert r['count']>10
      s0=page.evaluate("async ([lon,lat])=>cloud.request('/api/temporal/series',{body:JSON.stringify({start:'2026-10-29',end:'2026-10-29',mode:'points',coordinates:[[lon,lat]],threshold:30})})",[lon,lat])
      s1=page.evaluate("async ([lon,lat])=>cloud.request('/api/temporal/series',{body:JSON.stringify({start:'2026-10-30',end:'2026-10-30',mode:'points',coordinates:[[lon,lat]],threshold:30})})",[lon,lat])
      assert abs(s1['rows'][0]['mean']-s0['rows'][0]['mean']-2.5)<1e-8
      print('PASS: temporal display, points, polygon, transect, exact time-series difference')
      # Select and run a time series directly inside Trends, without using Spatial.
      page.locator('#tabSeries').click()
      assert page.locator('#runSeries').is_disabled()
      assert page.locator('#seriesSelectArea').inner_text()=='Select analysis area'
      page.locator('#seriesSelectArea').click()
      assert 'drag a rectangle' in page.locator('#seriesAreaStatus').inner_text()
      b=page.locator('#map').bounding_box();x=b['x']+b['width']*.42;y=b['y']+b['height']*.42
      page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+55,y+65,steps=10);page.mouse.up()
      page.wait_for_function("!document.querySelector('#runSeries').disabled")
      assert page.locator('#seriesPane').is_visible() and 'selected' in page.locator('#seriesAreaStatus').inner_text()
      page.select_option('#seriesStartDate','2026-10-29');page.select_option('#seriesEndDate','2026-10-30')
      page.locator('#runSeries').click();page.wait_for_function("document.querySelector('#seriesReport').open",timeout=60000)
      assert page.locator('#seriesChart circle').count()==2
      page.locator('#seriesReportClose').click()
      print('PASS: select rectangle and run series directly in Trends')

      # Check complete multipolygon with hole against independently rasterized GDAL reference.
      r=page.evaluate("async g=>cloud.request('/api/analysis/2026-10-30/region',{body:JSON.stringify({coordinates:g.coordinates[0][0].slice(0,3),geometry:g,threshold:20})})",geom)
      tr=Transformer.from_crs(4326,5070,always_xy=True)
      gproj={'type':'MultiPolygon','coordinates':[[[tr.transform(*pt) for pt in ring] for ring in poly] for poly in geom['coordinates']]}
      with rasterio.open(data/'Firecon_Westwide_20261030.tif') as ds:
        mask=geometry_mask([gproj],out_shape=ds.shape,transform=ds.transform,invert=True); vals=ds.read(1)[mask]; vals=vals[vals!=-9999]*ds.scales[0]+ds.offsets[0]
      assert r['count']==len(vals),(r['count'],len(vals))
      assert abs(r['mean']-float(vals.mean()))<1e-8
      assert abs(r['above_threshold_area_km2']-float((vals>=20).sum())*.0009)<1e-9
      page.locator('#tabFires').click();page.wait_for_function("document.querySelector('#fireList').textContent.includes('Fixture Fire')",timeout=30000)
      page.locator('#fireList button').first.click();page.locator('#fireAnalyze').click()
      page.wait_for_function("document.querySelector('#selectionText').textContent.includes('Fixture Fire')",timeout=30000)
      page.locator('#spatialContinue').click();page.locator('#run').click();page.wait_for_function("document.querySelector('#statsStatus').textContent.includes('Analysis complete')",timeout=30000)
      assert page.evaluate('report.geometry.type')=='MultiPolygon'
      assert page.locator('#spatialReport').is_visible()
      assert page.locator('#spatialPercentiles circle').count()==1
      page.screenshot(path='/tmp/firecon_v21_spatial.png');page.locator('#sendToSeries').click()
      page.select_option('#seriesStartDate','2026-10-29');page.select_option('#seriesEndDate','2026-10-30');page.locator('#runSeries').click()
      page.wait_for_function("document.querySelector('#seriesReport').open",timeout=60000)
      assert page.locator('#seriesChart circle').count()==2
      page.locator('#seriesReportClose').click()
      page.locator('#tabFires').click();page.select_option('#fireMode','snapshot')
      page.wait_for_function("document.querySelector('#fireStatus').textContent.includes('captured')",timeout=30000)
      page.locator('#tabDates').click();page.select_option('#dateSelect','2026-10-29')
      page.wait_for_function("document.querySelector('#fireStatus').textContent.includes('No accessible archived snapshot')",timeout=30000)
      page.locator('#tabDates').click();page.select_option('#dateSelect','2026-10-30')
      page.wait_for_function("document.querySelector('#fireStatus').textContent.includes('captured')",timeout=30000)
      page.locator('#tabFires').click();page.wait_for_function("document.querySelector('.leaflet-tile-pane canvas.leaflet-tile-loaded')",timeout=30000);page.wait_for_timeout(500);page.screenshot(path='/tmp/firecon_v2_fires.png');page.locator('#aboutOpen').click();assert page.locator('#aboutDialog').is_visible();assert 'not configured' in page.locator('#analyticsNotice').inner_text();page.locator('#aboutClose').click()
      print('PASS: exact multipolygon with hole and area threshold, fire selection, date-matched snapshots and missing-date handling, analytics disabled by default')
      # V2 strategy set, exact common class counts, buffer construction, and paired date comparisons.
      # Direct native worker result is compared against the same independent GDAL mask.
      r2=page.evaluate("async g=>{const p=await cloud.strategyPlan('2026-10-30',[g],cloud.rec('2026-10-30').revision).promise;return cloud.strategyJob('2026-10-30',g,20,[15,25,35],p.level,cloud.rec('2026-10-30').revision,{}).promise}",geom)
      assert r2['count']==len(vals) and r2['sampling_level']==0,(r2['count'],len(vals))
      expected=[int((vals<15).sum()),int(((vals>=15)&(vals<25)).sum()),int(((vals>=25)&(vals<35)).sum()),int((vals>=35).sum())]
      assert r2['class_counts']==expected,(r2['class_counts'],expected)
      large={'type':'Polygon','coordinates':[ring(lon-.4,lat-.4,lon+.4,lat+.4)]}
      shared=page.evaluate("async ([g,h])=>{const p=await cloud.strategyPlan('2026-10-30',[g,h],cloud.rec('2026-10-30').revision).promise;const q=await cloud.strategyJob('2026-10-30',g,20,[15,25,35],p.level,cloud.rec('2026-10-30').revision,{}).promise;return {p,q}}",[geom,large])
      assert shared['p']['level']>0 and shared['q']['sampling_level']==shared['p']['level'] and shared['q']['sampled']
      page.locator('#workflowCompare').click()
      assert page.locator('#strategyObjectiveChooser').is_visible() and not page.locator('#strategyAddTools').is_visible()
      page.screenshot(path='/tmp/firecon_v2_official_objectives.png')
      page.locator('[data-objective="lines"]').click()
      assert page.locator('#strategyLine').is_visible() and not page.locator('#strategyPolygon').is_visible()
      assert page.locator('#strategyKind').input_value()=='Control line'
      page.locator('#objectiveChange').click();page.locator('[data-objective="pods"]').click()
      assert page.locator('#strategyPolygon').is_visible() and not page.locator('#strategyLine').is_visible()
      page.locator('#objectiveChange').click();page.locator('[data-objective="season"]').click()
      assert page.locator('#strategyPeriod').evaluate('(e)=>e.open')
      page.locator('#objectiveChange').click();page.locator('[data-objective="custom"]').click()
      # Draw a real rectangle using Leaflet Draw, then remove it before importing the fixture.
      page.locator('#strategyName').fill('Draw test')
      page.locator('#strategyRectangle').click()
      bounds=page.locator('#map').bounding_box()
      x=bounds['x']+bounds['width']*.4;y=bounds['y']+bounds['height']*.45
      page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+80,y+65,steps=12);page.mouse.up()
      page.wait_for_function("document.querySelectorAll('.strategy-zone-card').length===1",timeout=10000)
      assert page.locator('.strategy-zone-card input[type=text]').input_value()=='Draw test'
      page.locator('.strategy-zone-card button.danger-text').click()
      page.wait_for_function("document.querySelectorAll('.strategy-zone-card').length===0")
      imports={'type':'FeatureCollection','features':[{'type':'Feature','properties':{'name':'POD Alpha','kind':'POD'},'geometry':geom},{'type':'Feature','properties':{'name':'Control Ridge','kind':'Control line'},'geometry':{'type':'LineString','coordinates':[[lon-.009,lat],[lon+.009,lat]]}}]}
      page.locator('#strategyImport').set_input_files({'name':'test.geojson','mimeType':'application/geo+json','buffer':json.dumps(imports).encode()})
      page.wait_for_function("document.querySelectorAll('.strategy-zone-card').length===2",timeout=30000)
      # Quick fire study through the new guided objective: three new zones only, not prior custom areas.
      page.locator('#objectiveChange').click();page.locator('[data-objective="fire"]').click()
      assert not page.locator('#strategyAddTools').is_visible()
      page.locator('#objectiveChooseFire').click();page.locator('#fireList button').first.click()
      page.wait_for_function("!document.querySelector('#strategyStudyBox').hidden",timeout=30000)
      page.locator('#strategyRingWidth').fill('100')
      page.screenshot(path='/tmp/firecon_v2_official_fire_study.png')
      page.locator('#strategyAnalyzePerimeter').click()
      page.wait_for_function("document.querySelector('#strategyReport').open",timeout=90000)
      assert page.locator('#strategyResultTable tbody tr').count()==3
      assert page.locator('#strategyResultTable tbody .error').count()==0
      page.locator('#strategyReportClose').click()
      assert page.locator('.strategy-zone-card').count()==5
      page.locator('#objectiveChange').click();page.locator('[data-objective="custom"]').click()
      page.locator('#strategyContinue').click();page.locator('#strategyThreshold').fill('20')
      page.locator('#strategyAdvancedCuts summary').click();page.locator('#strategyBreak1').fill('15');page.locator('#strategyBreak2').fill('25');page.locator('#strategyBreak3').fill('35')
      page.locator('#strategyRunDaily').click()
      page.wait_for_function("document.querySelector('#strategyReport').open",timeout=90000)
      assert page.locator('#strategyResultTable tbody tr').count()==5
      assert page.locator('#strategyDistribution .distribution-row').count()==5
      assert page.locator('#strategyResultTable tbody .error').count()==0
      page.screenshot(path='/tmp/firecon_v2_strategy_report.png')
      with page.expect_download() as info:page.locator('#strategyCSV').click()
      import csv
      with open(info.value.path(),newline='',encoding='utf-8') as h: daily=list(csv.DictReader(h))
      assert len(daily)==5 and all(int(row['valid_cells'])==sum(int(row['class_count_'+str(i)]) for i in range(1,5)) for row in daily)
      with page.expect_download() as info:page.locator('#strategyReportGeometry').click()
      exported=json.loads(Path(info.value.path()).read_text())
      assert len(exported['features'])==5
      assert exported['features'][1]['properties']['firecon_buffer_radius_m']==150
      # Check derived rings have no overlapping raster cell centers, and the polygon core+inner reconstruct incident.
      masks=[]
      for f in exported['features'][2:]:
        g=f['geometry'];polys=[g['coordinates']] if g['type']=='Polygon' else g['coordinates'];pg={'type':'MultiPolygon','coordinates':[[[tr.transform(*pt) for pt in ring] for ring in poly] for poly in polys]}
        with rasterio.open(data/'Firecon_Westwide_20261030.tif') as ds:masks.append(geometry_mask([pg],out_shape=ds.shape,transform=ds.transform,invert=True))
      assert not any((masks[i]&masks[j]).any() for i in range(3) for j in range(i+1,3))
      assert np.array_equal(masks[0]|masks[1],mask)
      page.locator('#strategyReportClose').click()
      if not page.locator('#strategyPeriod').evaluate('(e)=>e.open'):page.locator('#strategyPeriod summary').click()
      page.locator('#strategyStart').fill('2026-10-29');page.locator('#strategyEnd').fill('2026-10-30')
      page.locator('#strategyRunSeason').click();page.wait_for_function("document.querySelector('#strategyReport').open",timeout=90000)
      assert page.locator('#strategyHeatmap .heat-cell').count()==10
      with page.expect_download() as info:page.locator('#strategyCSV').click()
      with open(info.value.path(),newline='',encoding='utf-8') as h: seasonal=list(csv.DictReader(h))
      assert len(seasonal)==10
      for z in {row['zone_id'] for row in seasonal}:
        pair=[row for row in seasonal if row['zone_id']==z]
        assert abs(float(pair[1]['mean'])-float(pair[0]['mean'])-2.5)<1e-7,pair
      page.screenshot(path='/tmp/firecon_v2_strategy_temporal.png')
      page.locator('#strategyReportClose').click()
      page.locator('#tabStrategies').click();page.screenshot(path='/tmp/firecon_v2_strategy_workspace.png')
      print('PASS: objective-based tools, one-click perimeter analysis, common grid, exact bins, import and line buffer, disjoint perimeter study, daily & seasonal comparisons, CSV/GeoJSON exports')
      page.locator('#workflowLargest').click()
      page.locator('#largestN').fill('20');page.locator('#largestThreshold').fill('20')
      page.locator('#largestRun').click()
      page.wait_for_function("document.querySelector('#largestReport').open",timeout=120000)
      assert page.locator('#largestBars .overview-row').count()==20
      assert 'Global Fire 22' in page.locator('#largestBars .overview-row').first.inner_text()
      assert 'Global Fire 03' in page.locator('#largestBars .overview-row').last.inner_text()
      assert page.locator('#largestTable tbody tr').count()==20
      assert page.locator('#largestScatter circle').count()==20
      assert 'duplicate stable incident' in page.locator('#largestReportNotice').inner_text()
      page.screenshot(path='/tmp/firecon_v21_largest.png')
      with page.expect_download() as info:page.locator('#largestCSV').click()
      import csv as csvlib
      with open(info.value.path(),newline='',encoding='utf-8') as handle:res=list(csvlib.DictReader(handle))
      assert len(res)==20 and float(res[0]['reported_acres'])==22000 and all(r['raster_date']=='2026-10-30' for r in res)
      assert len(set(r['sampling_level'] for r in res))==1
      assert all(int(r['count'])>0 for r in res)
      page.locator('#largestReportClose').click()
      page.locator('#largestSource').select_option('snapshot');page.locator('#largestRun').click()
      page.wait_for_function("document.querySelector('#largestReport').open",timeout=30000)
      assert page.locator('#largestBars .overview-row').count()==1
      page.locator('#largestReportClose').click()
      # Drag both panel dividers and verify the central map remains visible.
      old_left=page.locator('#leftPanel').bounding_box()['width']
      old_right=page.locator('#rightPanel').bounding_box()['width']
      for side,direction in [('left',1),('right',-1)]:
        box=page.locator('#'+side+'Splitter').bounding_box();x=box['x']+box['width']/2;y=box['y']+box['height']/2
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+55*direction,y,steps=10);page.mouse.up()
      assert page.locator('#leftPanel').bounding_box()['width']>old_left
      assert page.locator('#rightPanel').bounding_box()['width']>old_right
      saved_panels=page.evaluate("JSON.parse(localStorage.getItem('firecon.preferences.v2')).panels");assert saved_panels['left']>old_left and saved_panels['right']>old_right
      print('PASS: guided chart popup, top 20 beyond map viewport, stable ID dedup, CSV, date-matched snapshot, and both draggable panels')

      # GeoTIFF written in browser, validated independently by GDAL.
      result=page.evaluate("""async ([lon,lat])=>Array.from(new Uint8Array(await cloud.request('/api/download/2026-10-30.tif?lon='+lon+'&lat='+lat+'&side_km=0.3')))""",[lon,lat])
      with rasterio.io.MemoryFile(bytes(result)) as mf:
        with mf.open() as ds:assert ds.crs.to_epsg()==5070 and ds.width==10 and ds.height==10 and ds.res[0]==30 and np.isfinite(ds.read(1)).any(),(ds.profile,ds.read(1))
      assert not errors,errors
      assert not any(a=='FULL' for a,b in log)
      print('PASS: georeferenced export and no full-file requests',len(log),'requests',sum(a for a,b in log),'bytes')
      page.locator('#tabDates').click();page.locator('#workflowAnalyze').click();page.locator('#spatialContinue').click();page.locator('#run').click();page.wait_for_function("document.querySelector('#statsStatus').textContent.includes('Analysis complete')",timeout=30000);page.wait_for_timeout(350);page.screenshot(path=str(Path(tempfile.gettempdir())/'firecon_v2.png'))
      page.set_viewport_size({'width':420,'height':860});page.wait_for_timeout(200)
      assert page.locator('#spatialReport').bounding_box()['width']<=420
      page.screenshot(path='/tmp/firecon_v21_mobile_charts.png');page.locator('#spatialReportClose').click()
      page.locator('#focusMap').click();page.wait_for_timeout(200)
      assert page.locator('#map').bounding_box()['width']>=419
      page.locator('#toggleLeft').click();assert page.locator('#leftPanel').is_visible()
      page.locator('#closeLeft').click();assert not page.locator('#leftPanel').is_visible()
      page.wait_for_timeout(200);page.screenshot(path='/tmp/firecon_v2_mobile.png')
      print('PASS: narrow screen and map-only panel controls')
      # On mobile the Trends panel releases the map for drawing and returns after selection.
      page.locator('#toggleRight').click();page.locator('#tabSeries').click()
      page.locator('#seriesSelectArea').click();assert not page.locator('#rightPanel').is_visible()
      page.wait_for_timeout(200);b=page.locator('#map').bounding_box();x=b['x']+b['width']*.35;y=b['y']+b['height']*.4
      page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+45,y+50,steps=8);page.mouse.up()
      page.wait_for_function("!document.querySelector('#runSeries').disabled")
      assert page.locator('#seriesPane').is_visible()
      # Put a temporal product on-screen, then globally clear. Preserve date and preferences.
      page.set_viewport_size({'width':1500,'height':900});page.wait_for_timeout(250)
      page.locator('#toggleLeft').click();page.locator('#tabCompare').click();page.select_option('#temporalMode','change');page.locator('#applyTemporal').click()
      page.wait_for_function("document.querySelector('#mapDate').textContent==='Daily change'",timeout=30000)
      before=page.evaluate("({date,prefs:fireconPrefs.snapshot()})")
      page.once('dialog',lambda d:d.accept());page.locator('#clearWorkspace').click()
      page.wait_for_function("coords.length===0 && strategyUI.counts().total===0 && !temporalUI.active()")
      assert page.evaluate("({date,prefs:fireconPrefs.snapshot()})")==before
      assert page.locator('#runSeries').is_disabled() and page.locator('#largestResults').is_disabled()
      assert page.locator('#download').is_disabled() and page.locator('#strategyViewResults').is_disabled()
      assert page.locator('#fireDetails').evaluate('(e)=>e.hidden')
      page.wait_for_timeout(600)
      assert page.evaluate("map.getBounds().contains(L.latLngBounds([[meta.bounds[1],meta.bounds[0]],[meta.bounds[3],meta.bounds[2]]]))")
      print('PASS: mobile Trends drawing and global Clear resets analysis, daily map and extent while retaining date and preferences')

      page.set_viewport_size({'width':1500,'height':900});page.reload(wait_until='domcontentloaded');page.wait_for_function("document.querySelector('#status').textContent==='Raster ready'",timeout=30000)
      for side in ['left','right']:
        actual=page.locator('#'+side+'Panel').bounding_box()['width'];assert abs(actual-saved_panels[side])<=3,(side,actual,saved_panels)
      print('PASS: saved panel widths restored after reload')
      state['ignore_range']=True
      bad=browser.new_page(viewport={'width':1000,'height':800})
      bad.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
      bad.goto(url,wait_until='domcontentloaded')
      try:bad.wait_for_function("document.querySelector('#connection').textContent.includes('full-file download blocked')",timeout=20000)
      except Exception:
        print('blocked response diagnostic:',bad.locator('#connection').inner_text(),bad.locator('#status').inner_text(),log[-3:]);raise
      print('PASS: rejects a server that ignores Range without reading the full file')
      browser.close()
    site.shutdown();bucket.shutdown()
if __name__=='__main__':
  ap=argparse.ArgumentParser();ap.add_argument('--chromium');args=ap.parse_args();main(args.chromium)
