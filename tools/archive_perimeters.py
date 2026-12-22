"""Capture today's UTC NIFC WFIGS current polygons, once daily. No historical backfill."""
import argparse
import datetime as dt
import json
from pathlib import Path
import subprocess
import tempfile
import urllib.parse
import urllib.request

ENDPOINT = "https://umn1.osn.mghpcc.org"
BUCKET = "firehose"
QUERY = ("https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/"
         "WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query")
FIELDS = ("poly_IncidentName,attr_IncidentName,attr_IncidentTypeCategory,poly_GISAcres,"
          "poly_Acres_AutoCalc,attr_IncidentSize,poly_PolygonDateTime,poly_DateCurrent,"
          "attr_ModifiedOnDateTime_dt,attr_PercentContained,attr_POOState,OBJECTID")
MAX_BYTES = 23 * 1024 * 1024

def aws(profile, *args):
    return subprocess.check_output(["aws", "--profile", profile, "--endpoint-url", ENDPOINT, *args], text=True)

def query(**params):
    request = urllib.request.Request(QUERY + "?" + urllib.parse.urlencode(params),
                                    headers={"User-Agent": "FIRECON-perimeter-archive/1"})
    with urllib.request.urlopen(request, timeout=45) as response:
        raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise RuntimeError("NIFC response exceeded snapshot size limit")
    data = json.loads(raw)
    if "error" in data:
        raise RuntimeError(str(data["error"]))
    return data

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", default="firehose")
    args = parser.parse_args()
    started = dt.datetime.now(dt.timezone.utc)
    day = started.date().isoformat()
    key = f"perimeters/{day}.geojson"
    existing = json.loads(aws(args.profile, "s3api", "list-objects-v2", "--bucket", BUCKET, "--prefix", key, "--output", "json"))
    if any(obj["Key"] == key for obj in existing.get("Contents", [])):
        print("Daily perimeter snapshot already published:", day)
        return
    ids = query(where="attr_IncidentTypeCategory = 'WF'", returnIdsOnly="true", f="json").get("objectIds")
    if not isinstance(ids, list) or len(ids) > 10000:
        raise RuntimeError("Invalid or unexpectedly large feature ID list")
    features = []
    for i in range(0, len(ids), 30):
        batch = ids[i:i+30]
        data = query(objectIds=",".join(map(str, batch)), outFields=FIELDS,
                     outSR="4326", returnGeometry="true", f="geojson")
        fs = data.get("features")
        if not isinstance(fs, list) or data.get("exceededTransferLimit"):
            raise RuntimeError("Incomplete NIFC response; refusing to publish partial snapshot")
        received = {f.get("properties", {}).get("OBJECTID", f.get("id")) for f in fs}
        if set(map(str, received)) != set(map(str, batch)):
            raise RuntimeError("NIFC features changed during capture; retry later")
        if any(f.get("geometry", {}).get("type") not in ("Polygon", "MultiPolygon") for f in fs):
            raise RuntimeError("Unexpected geometry in NIFC response")
        features.extend(fs)
    captured = dt.datetime.now(dt.timezone.utc)
    if captured.date() != started.date():
        raise RuntimeError("UTC date changed during capture; rerun to archive today's snapshot")
    obj = dict(type="FeatureCollection", snapshot_date=day, captured_at=captured.isoformat(),
               capture_started_at=started.isoformat(), source=QUERY, features=features)
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > MAX_BYTES:
        raise RuntimeError("Full geometry exceeds browser snapshot limit; no incomplete snapshot published")
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / f"{day}.geojson"
        path.write_bytes(raw)
        print(aws(args.profile, "s3", "cp", str(path), f"s3://{BUCKET}/{key}",
                  "--content-type", "application/geo+json", "--cache-control", "public,max-age=3600"))
    print(f"Archived {len(features)} perimeters on {day} UTC ({len(raw):,} bytes).")

if __name__ == "__main__":
    main()
