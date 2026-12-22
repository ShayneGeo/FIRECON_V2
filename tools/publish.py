"""Prepare and publish immutable, browser-friendly COGs using the local AWS CLI profile.
No credentials are read or embedded in this program. Only public research rasters should be published.
"""
import argparse, hashlib, json, math, os, re, shutil, subprocess, tempfile, time
from pathlib import Path
import rasterio
from rasterio.shutil import copy
from rasterio.enums import MaskFlags
import numpy as np

ENDPOINT='https://umn1.osn.mghpcc.org'
BUCKET='firehose'
NAME=re.compile(r'Firecon_Westwide_(\d{8})\.tif$',re.I)
DEFAULT=Path.home()/'OneDrive'/'Pictures'/'Desktop'/'FIRECON'

def aws(profile,*args,output=True):
    cmd=['aws','--profile',profile,'--endpoint-url',ENDPOINT,*map(str,args)]
    if output:
        return subprocess.check_output(cmd,text=True,encoding='utf-8')
    subprocess.run(cmd,check=True)

def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(8*1024*1024),b''):h.update(chunk)
    return h.hexdigest()

def browser_ready(src):
    with rasterio.open(src) as ds:
        code=ds.crs.to_epsg() if ds.crs else None
        supported=code in (5070,3857,4326) or (code and (32601<=code<=32660 or 32701<=code<=32760 or 26901<=code<=26923))
        masks=ds.mask_flag_enums[0]
        return (supported and ds.count==1 and ds.transform.b==0 and ds.transform.d==0 and ds.transform.a>0 and ds.transform.e<0
                and ds.is_tiled and max(ds.block_shapes[0])<=1024
                and ds.tags(ns='IMAGE_STRUCTURE').get('LAYOUT')=='COG'
                and ds.tags(ns='IMAGE_STRUCTURE').get('COMPRESSION','NONE') in ('DEFLATE','LZW','NONE')
                and (max(ds.width,ds.height)<=4096 or (ds.overviews(1) and max(ds.width,ds.height)/max(ds.overviews(1))<=4096))
                and not (MaskFlags.per_dataset in masks or MaskFlags.alpha in masks)
                and ds.tags().get('AREA_OR_POINT','Area')!='Point')

def prepare(src,out):
    if browser_ready(src):return src
    stage=out.with_suffix('.stage.tif')
    try:
        with rasterio.open(src) as ds:
            if not ds.crs or ds.crs.to_epsg() is None:raise ValueError('Source needs a supported EPSG CRS.')
            code=ds.crs.to_epsg()
            if not (code in (5070,3857,4326) or 32601<=code<=32660 or 32701<=code<=32760 or 26901<=code<=26923):raise ValueError(f'Unsupported CRS {code}; reproject to EPSG:5070 first.')
            if ds.transform.b!=0 or ds.transform.d!=0 or ds.transform.a<=0 or ds.transform.e>=0 or ds.tags().get('AREA_OR_POINT','Area')=='Point':raise ValueError('Prepare a north-up PixelIsArea raster first.')
            mask=ds.mask_flag_enums[0]
            normalized=ds.count!=1 or MaskFlags.per_dataset in mask or MaskFlags.alpha in mask
            # Independent masks or multiband files are normalized to one physical-value band.
            # Float64 preserves numeric scale/offset on masked sources; may require significant disk space.
            if normalized:
                profile=dict(driver='GTiff',width=ds.width,height=ds.height,count=1,dtype='float64',crs=ds.crs,transform=ds.transform,nodata=np.nan,tiled=True,blockxsize=512,blockysize=512,compress='DEFLATE',predictor=3,BIGTIFF='YES')
                with rasterio.open(stage,'w',**profile) as target:
                    if ds.units[0]:target.set_band_unit(1,ds.units[0])
                    if ds.descriptions[0]:target.set_band_description(1,ds.descriptions[0])
                    for _,win in target.block_windows(1):
                        v=ds.read(1,window=win,masked=True).astype('float64').filled(np.nan)
                        v=v*ds.scales[0]+ds.offsets[0];target.write(v,1,window=win)
        inp=stage if stage.exists() else src
        print(f'Preparing tiled COG with internal nearest-neighbor overviews: {src.name}',flush=True)
        copy(inp,out,driver='COG',BLOCKSIZE=512,COMPRESS='DEFLATE',RESAMPLING='NEAREST',OVERVIEW_RESAMPLING='NEAREST',OVERVIEWS='IGNORE_EXISTING',BIGTIFF='IF_SAFER',NUM_THREADS='2')
        if not browser_ready(out):raise RuntimeError('Prepared COG failed browser-readiness checks.')
        return out
    finally:stage.unlink(missing_ok=True)

def objects(profile):
    r=json.loads(aws(profile,'s3api','list-objects-v2','--bucket',BUCKET,'--output','json'))
    return {o['Key']:o for o in r.get('Contents',[])}

def catalog(profile,all_objects,work):
    rows=[]
    for key,o in all_objects.items():
        if NAME.fullmatch(key.rsplit('/',1)[-1]):
            rows.append(dict(key=key,revision=f"{o.get('ETag','')}|{o.get('LastModified','')}|{o.get('Size',0)}",modified=o.get('LastModified',''),size=o.get('Size',0)))
    path=work/'catalog.json'
    path.write_text(json.dumps({'version':1,'objects':rows},separators=(',',':')),encoding='utf-8')
    aws(profile,'s3','cp',path,f's3://{BUCKET}/catalog.json','--content-type','application/json','--cache-control','no-cache',output=False)
    print(f'Published catalog with {len(rows)} objects.')

def main():
    p=argparse.ArgumentParser();p.add_argument('--source',type=Path,default=DEFAULT);p.add_argument('--profile',default='firehose');p.add_argument('--date',help='Optional YYYYMMDD or YYYY-MM-DD to publish one date only');p.add_argument('--work',type=Path,default=Path(os.environ.get('LOCALAPPDATA',str(Path.home())))/'FIRECON'/'OSNPublisher');p.add_argument('--min-age',type=int,default=120);p.add_argument('--adopt-existing',action='store_true',help='Trust a same-size, browser-ready root object you explicitly uploaded from this local file.');p.add_argument('--check-only',action='store_true',help='Inspect local TIFF readiness without uploading.');p.add_argument('--catalog-only',action='store_true',help='Publish a small manifest of existing bucket objects.');a=p.parse_args()
    a.work.mkdir(parents=True,exist_ok=True)
    if a.catalog_only:catalog(a.profile,objects(a.profile),a.work);return
    if not a.source.is_dir():raise FileNotFoundError(a.source)
    files=sorted((f for f in a.source.iterdir() if f.is_file() and NAME.fullmatch(f.name) and (not a.date or NAME.fullmatch(f.name)[1]==a.date.replace('-',''))),reverse=True)
    if not files:print('No matching files.');return
    if a.check_only:
        for f in files:
            try:
                with rasterio.open(f) as ds:print(f'{f.name}: {ds.width}x{ds.height}, CRS {ds.crs}, tile {ds.block_shapes[0]}, overviews {ds.overviews(1)}, COG layout {ds.tags(ns="IMAGE_STRUCTURE").get("LAYOUT")}, browser-ready {browser_ready(f)}')
            except Exception as e:print(f'{f.name}: ERROR {e}')
        return
    all_objects=objects(a.profile);statepath=a.work/'state.json'
    try:state=json.loads(statepath.read_text(encoding='utf-8'))
    except (OSError,ValueError):state={}
    failures=0
    for f in files:
        try:
            st=f.stat()
            if time.time()-st.st_mtime<a.min_age:print('Still settling:',f.name);continue
            tag=[st.st_size,st.st_mtime_ns];old=state.get(str(f.resolve()),{})
            if old.get('stat')==tag and old.get('key') in all_objects:continue
            if shutil.disk_usage(a.work).free<max(2*1024**3,st.st_size):raise RuntimeError('Low free disk space in publisher work folder.')
            if a.adopt_existing and f.name in all_objects and all_objects[f.name].get('Size')==st.st_size and browser_ready(f):
                key=f.name;print('Adopting explicitly confirmed existing COG:',f.name)
            else:
                digest=sha(f);key=f'cog/{digest[:20]}/{f.name}'
            if key not in all_objects:
                if (f.stat().st_size,f.stat().st_mtime_ns)!=(st.st_size,st.st_mtime_ns):raise RuntimeError('Source changed during hashing; retry when finished.')
                with tempfile.TemporaryDirectory(dir=a.work) as tmp:
                    out=prepare(f,Path(tmp)/f.name)
                    if (f.stat().st_size,f.stat().st_mtime_ns)!=(st.st_size,st.st_mtime_ns):raise RuntimeError('Source changed during preparation; retry later.')
                    aws(a.profile,'s3','cp',out,f's3://{BUCKET}/{key}','--content-type','image/tiff','--metadata',f'source-sha256={digest}',output=False)
                    # The object becomes visible only after the multipart upload completes.
                    head=json.loads(aws(a.profile,'s3api','head-object','--bucket',BUCKET,'--key',key,'--output','json'))
                    if head['ContentLength']!=out.stat().st_size:raise RuntimeError('Uploaded size mismatch.')
                print('Published:',f.name,flush=True)
            state[str(f.resolve())]={'stat':tag,'key':key}
            t=statepath.with_suffix('.tmp');t.write_text(json.dumps(state),encoding='utf-8');t.replace(statepath)
        except Exception as e:
            failures+=1;print('FAILED',f.name,':',e,flush=True)
    catalog(a.profile,objects(a.profile),a.work)
    if failures:raise SystemExit(1)

if __name__=='__main__': main()
