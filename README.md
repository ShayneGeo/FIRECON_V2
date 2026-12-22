# FIRECON V2 | Wildfire environment explorer

Public strategy-comparison release of FIRECON. A map-first scientific workspace with independent collapsible data and analysis panels, daily FIRECON observations, temporal products, wildfire perimeters, spatial and time-series statistics, and native-scale GeoTIFF export. The website is entirely browser-based: public HTTP range reads, no visitor sign-in, no running desktop server, and no credentials in the frontend. The optional Windows publisher runs when new data or perimeter snapshots need to be published.

## Quick start for the existing FIRECON site

- Extract the ZIP and copy the **contents** of the FIRECON_V2_Official_Standalone folder into the existing GitHub repository (or a new FIRECON_V2 repository). Commit to main. Select main /docs in Settings → Pages.
- V2 already points to the existing public firehose OSN bucket. No raster re-upload, server, new credentials, or publisher changes are necessary to view the previously published observations. Keep your current publishing workflow for new dates.
- Open the deployed site and hard-refresh. The header should show V2.
- Choose **Explore map**, **Analyze an area**, **Compare strategies**, or **Largest wildfires** from the workflow bar.

## Guided workflow and charts (V2)

- The top workflow bar provides four entry points. **Explore map** focuses on the map and date/layer panel. **Analyze an area** guides you through selecting a geometry and configuring a threshold. **Compare strategies** lets you choose an objective, then guides you through the relevant geometry and analysis settings. **Largest wildfires** runs a regional or feed-wide comparison without selecting each fire manually.
- For custom comparisons, click Continue to settings after drawing, importing or selecting zones. One-click perimeter studies go straight to charts. Run analysis to open a chart-first results dialog. Use the Results button or View charts to reopen it. A detailed metrics table is expandable. Click a named fire or a transect sample to return to the map. Time-series dates can be set right in the analysis panel.
- Grab the vertical handles between the map and each side panel to resize them on desktop (or use the arrow keys on a focused handle). Close either side panel or click Map only to maximize the map. Mobile uses collapsible overlay panels and stacked result charts.
- Brief tooltips and explanatory text give context for the plots and analysis steps. In Trends, click Select analysis area and drag a rectangle directly on the map, or reuse any existing Spatial selection. On narrow screens, Trends temporarily collapses during drawing and reopens when the drawing ends. The top-bar Clear button clears unsaved analysis selections, reports, export previews and comparison zones (confirm if zones exist), returns to the selected daily raster and fits its full extent. It preserves the selected date, saved preferences and layer visibility.

## Largest wildfire analysis

The **Largest wildfires** button compares 1–50 ranked wildfire perimeter records (default 20), independent of the current map viewport. Select the entire geographic bounding envelope of the raster, or the entire available perimeter feed. This is not a worldwide wildfire inventory: the configured public NIFC/WFIGS feed and captured OSN snapshots define the universe. Even within the raster bounding envelope some perimeters can have no valid FIRECON coverage.

1. Choose the FIRECON observation date in Dates. Choose a count, scope, current or selected-date archived perimeter source, and score threshold.
2. For live perimeters, the app obtains the complete matching feature ID list and retrieves reported acreage and available incident identifiers in batches. Where stable incident identifiers exist, the largest reported-area feature for each ID is retained. Without such IDs, records are ranked separately by OBJECTID; duplicate incident records can remain. The reported-acreage fallback is GIS acreage, auto-calculated acreage, then incident size. Records without positive acreage or a feature identifier are omitted and disclosed. Ranking uses the reported size, not geometry-derived size.
3. Retrieve the full polygon(s) for the selected records. Each fire is analyzed on the same bounded overview grid selected by the coarsest necessary level, or native cells when all can fit. Geometry errors and missing values are reported without quietly substituting fires. A cancelled run discards partial results. Large runs can take time depending on polygon complexity and network speed.
4. The results dialog includes ranked bars for threshold share, mean, median, P90, acreage or valid coverage; common score-distribution bars; a log-acreage versus mean-score plot; and an expandable detailed table. Click a fire label or scatter point to locate it and begin an individual analysis.
5. Export CSV and retrieved geometries. Current perimeter date may not match the selected raster. Archived mode requires the exact captured date and does not fall back to current data. All computations are browser-local and use bounded range requests; no secret credentials or server are needed. Counts and area estimates on overview grids are approximate. This is descriptive analysis, not an operational recommendation.

## Personal settings (saved in your browser)

Click **Settings** in the top bar. Choose Dark, Light or System theme and the daily color spectrum (moved out of Layers). FIRECON also remembers your preferred basemap, raster opacity and, optionally, desktop panel widths. These appearance changes apply immediately and persist when you reopen the site in the same browser and origin. A different computer, browser profile or site origin may have different preferences. Private browsing or browser storage restrictions may prevent persistence.

Under Analysis defaults, set the preferred threshold, largest-fire count, perimeter belt distance and line corridor buffer. Click Save analysis defaults or Done. These values are applied to the analysis tools on the next page load; changing defaults does not modify already-run analyses or current session inputs. Reset preferences restores the original appearance and future analysis defaults. No sign-in, access keys, tracking, or external service is used for settings. Preferences contain only display/analysis defaults and panel widths, not analysis dates, selected fires, geometries or raster cells.

## Strategy comparison workspace

Click **Compare strategies** and answer **What would you like to compare?** The first step is objective-based, not a list of GIS tools.

- **Conditions around a wildfire:** Click Choose a wildfire, then click an incident on the map or in the Fires list. The full geometry is loaded automatically. Enter a distance on either side (500 m default), optionally enable directional exterior sectors, then click Analyze this perimeter. The app constructs the available core/inner/exterior zones and automatically runs the selected raster date using the current threshold on *only the new perimeter zones*. Existing zones are kept. Alternatively click Preview and add zones instead, then continue to analysis to change the settings or compare with the other zones.
- **Control or contingency lines:** Choose a management line type, draw or import one or more line features, set the buffer radius for each, then continue. Add another line for a comparison.
- **PODs or management areas:** Draw or import one or more polygons, then continue.
- **Seasonal trends:** Draw or import fixed areas/corridors, then choose the start/end dates and run the temporal comparison.
- **Custom comparison:** Mix polygons, buffered lines and perimeter zones using the original tools. Change objective at any time; previously created zones are retained. The readiness indicator shows how many included zones are ready. Use the checkboxes to choose which ones will be analyzed.

The detailed options remain available in their relevant workflow. See these original scientific controls and limitations:

1. Add named PODs, fire perimeters, control lines, contingency lines or custom zones. Draw on the map or import WGS84 GeoJSON (Polygon, MultiPolygon, LineString or MultiLineString; not shapefiles). Line buffers create corridors with the chosen radius on **each side** of the line; retain the original line for transect analysis.
2. From the Fires panel select an incident and click Compare perimeter zones. Alternatively use a drawn spatial selection or click Study on an imported or drawn polygon strategy zone. Choose a belt width and generate the interior core, inner edge, and exterior belt. Optionally divide the exterior belt into NE/NW/SE/SW bounding quadrants relative to the perimeter center of mass. These are descriptive spatial sectors, not predicted spread directions. A narrow perimeter may have no interior core. Interior holes can contribute to exterior belts.
3. Keep up to 16 zones, rename them, toggle inclusion, change corridor radii, fit to the map and save the set as GeoJSON. Zone geometry overlap is allowed; do not add overlapping zone areas or counts. Buffer boundaries are approximate local geographic buffers; validate them in a GIS for precision use. Import limit: 20 MiB and 50,000 vertices per geometry. Work is browser-local; save a GeoJSON to restore the geometry set later.
4. Enter a common analysis threshold and three strictly increasing score cuts. Run the selected day. The report contains score-bin proportions, percentile distributions (P10–P90 whiskers, P25–P75 box, median line and mean dot), threshold exceedance, valid-cell coverage and area, mean, median, spread and a common-grid indicator. Scores use source units and bins are not official fire-danger classes. The default daily palette is corrected (red to blue as scores increase); Cividis, Viridis, Magma and the reversed spectrum are available. A final operational color convention should be reviewed with domain and accessibility experts.
5. Choose a start and end date, then compare every published day or the first published observation in each 7-day or 30-day interval. The latter are sampled observations, not period means. The results report includes temporal trajectories and a zone-by-date heatmap. Missing dates remain missing. The same fixed geometries are analyzed throughout the period; this is not a historical moving-perimeter analysis. Up to 366 intervals and 720 zone-date calculations per run.
6. Export results CSV (including source revisions, thresholds, cuts and grid metadata) and the comparison geometries. Click zone names in the results table to return to the map. The original spatial, transect, time-series and GeoTIFF tools remain available; the transect now labels threshold-crossing sampled intervals and links to the map.

**Scientific comparability:** within each observation all selected zones use the same raster grid and overview level. Small analyses read the native grid; if a zone exceeds the bounded window limits, all zones on that date use the common necessary overview. The report explicitly labels this as approximate. Overviews are nearest-neighbor samples, so percentages and valid-area estimates are sensitive to sampling. Source grid changes across dates are flagged; never assume a temporal trajectory is exact pixel-for-pixel change. NoData is excluded from score statistics and thresholds; the report includes coverage. These tools support exploratory comparison, not operational fire spread prediction or a recommendation about the effectiveness of a proposed strategy.

## 1. Confirm the public data connection

Configured endpoint: `https://umn1.osn.mghpcc.org`  
Bucket: `firehose` (anonymous read access approved).

After uploading the first representative raster to the bucket root, run in PowerShell from the extracted package:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Test-OSN.ps1 -Date 20261030
```
The response should be HTTP **206 Partial Content**, 32,768 bytes, a valid `Content-Range`, `Access-Control-Allow-Origin: *` or the actual GitHub Pages origin (such as `https://shaynegeo.github.io`), and an `Access-Control-Expose-Headers` value that includes `Content-Range` (or a wildcard acceptable to the anonymous browser request). Repeat for October 29 if uploaded.

If range requests or CORS fail, email OSN support (help@osn.mghpcc.org) with the bucket name and endpoint, not credentials. Request anonymous browser GET/HEAD support, the actual GitHub Pages origin (such as `https://shaynegeo.github.io`), request header `Range`, and response exposure of `Content-Range`, `Content-Length`, `Accept-Ranges` and `ETag`. Public read access alone is not proof of browser CORS access. If anonymous bucket listing is disabled, the publisher supplies a small `catalog.json` fallback. OSN controls its own storage service; GitHub Pages cannot change server CORS.

**Security:** The frontend contains only the public URL, never write or read keys. Rotate previously exposed read and write key pairs with OSN and revoke the old keys. Configure the new RW key pair locally using `aws configure --profile firehose`; never commit your AWS credentials or paste them into chat. All objects stored in this anonymous bucket should be intentionally public and approved for release. Do not place private research or personal files in this bucket.

## 2. Deploy on GitHub Pages

1. Extract the ZIP.
2. Keep your existing desktop application as a separate backup. Copy the contents of the extracted FIRECON_V2_Official_Standalone folder into your FIRECON GitHub repository. Ensure the repository contains `docs/index.html`, `docs/cloud.js`, `docs/engine.js`, `docs/config.js`, and the entire `docs/vendor/` folder. Remove or archive obsolete local-only application scripts from the deployed docs directory, but do not remove data from OSN.
3. Commit and push to the `main` branch. In repository Settings → Pages, select **Deploy from a branch**, `main`, `/docs`. The included `docs/.nojekyll` allows direct static deployment.
4. Open https://shaynegeo.github.io/FIRECON_V1/ after the Pages build, and hard-refresh with Ctrl+F5 if the previous version is cached.

No rasters belong in GitHub. No GitHub Actions or Node build is necessary. Leaflet, Leaflet.draw, geotiff.js and proj4js are bundled. Satellite imagery uses the same Esri World Imagery background as FEE; street imagery uses OpenStreetMap. Both require internet and provider availability; None is available for raster-only viewing.

## 3. Prepare efficient COGs and automate publication

A raw GeoTIFF, even if it accepts byte ranges, may not be suitable for interactive browser rendering. The input must be north-up, PixelIsArea, single-band, internally tiled and have suitably reduced internal overviews for large dimensions. Supported projected CRS definitions include EPSG:5070 (the current Westwide source), EPSG:3857, standard WGS84 UTM and NAD83 UTM; EPSG:4326 is supported for viewing/analysis but not metric square exports. The app rejects large strips, inadequately reduced overviews, unsupported CRS and unsupported masks rather than reading a huge source.

Inspect the existing source rasters locally (read-only):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Publish-FIRECON.ps1 -CheckOnly
```
If the existing root objects are valid COGs, open the public application directly. If not, prepare and upload one first:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Publish-FIRECON.ps1 -Date 20261030
```
The Python publisher uses Rasterio/GDAL to produce tiled COGs with nearest-neighbor internal overviews, preserving the source grid, band 1, and ordinary scale/offset and NoData. For independent masks or multiple bands, it normalizes band 1 to physical Float64 values and uses NaN for invalid cells; the output size may be larger. It uses temporary local disk space and may take significant time for the 6.7-billion-cell rasters. Unsupported orientation or CRS is reported instead of silently reprojecting. A compatible existing local COG is reused without conversion.

Files are published under immutable `cog/<source-hash>/Firecon_Westwide_YYYYMMDD.tif` keys, after a local stability check. The application prefers the newest prepared COG for a date over raw root objects. The publisher saves a lightweight local state file, skips files it has already successfully published, checks the final size, updates `catalog.json` with object names/revisions, and does not delete any object or original file. Old immutable object revisions and raw duplicates occupy your 10 TB; review storage periodically and remove old products only after confirming replacements and retention requirements.

If you know a root object was uploaded directly from exactly the same local file, the optional `-AdoptExisting` flag skips retransmitting a same-size, browser-ready root COG and records it in publisher state. Size is a sanity check, not a content checksum for preexisting objects; use this option only when you have confirmed their identity. If the only required operation is creating the catalog for existing objects:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Publish-FIRECON.ps1 -CatalogOnly
```
Run the publisher without a date filter to scan all matching daily files in the default source folder:
`%USERPROFILE%\OneDrive\Pictures\Desktop\FIRECON`.
Use `-Source "D:\MyRasterFolder"` to specify another local folder. The script presumes AWS CLI and Python 3 are installed, and uses your local `firehose` profile. OneDrive source files must be marked available locally, and should be written under a temporary name and renamed upon completion. No visitor uses your keys.

Optional daily upload scheduling: choose a time after daily raster generation and run:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-DailyUpload.ps1 -Time "08:00"
```
This creates a local Windows scheduled task under your interactive account; the machine must be awake and signed in to publish new files. It does not need to remain running for visitors to view already-published dates. Keep the extracted folder in place. Edit or remove the task through Windows Task Scheduler.

## 4. Wildfire perimeters and visitor analytics

### The Fires tab

Current perimeters use the public NIFC WFIGS Interagency Perimeters Current service based on the visible map extent, with automatic refresh every five minutes. Current geometries and feature timestamps are **not** historical daily perimeters. A FIRECON raster date from October, for example, may be viewed with today's incident perimeters, but the map and panel explicitly identify them as current. The current feed may omit incidents or contain delayed updates.

Select an incident on the map or search the list in the Fires tab. The display geometry is simplified for responsive panning; Analyze perimeter requests the full feature by ID, preserves polygon holes and disjoint multipolygon parts, and uses the selected daily raster. It never treats the displayed simplified geometry as authoritative. Analysis uses a fixed perimeter throughout a time series, not changing daily boundaries; results include selection identity and perimeter update time. Grid-cell counts, valid coverage, threshold exceedance, and approximate area at threshold for EPSG:5070 are distinct from NIFC-reported mapped acres. Perimeters above 50,000 vertices require a smaller user-defined analysis selection.

### Daily archived snapshots

Choose **Selected-date archived snapshot** in the Fires tab to view the matching UTC-day snapshot, when available. Objects live under `perimeters/YYYY-MM-DD.geojson` in the existing public bucket. No snapshot is shown for missing dates; it is never replaced with current geometry. Snapshots are actual captures of the current NIFC service, not reconstructions or a complete historical reporting archive.

A normal `Publish-FIRECON.ps1` run also attempts to archive today's NIFC current perimeters once, after successful raster publication. It does not affect the existing COG/catalog workflow if the perimeter request fails. To skip this step use `-SkipPerimeters`. To capture perimeters separately (AWS CLI profile configured locally):
```powershell
py -3 .\tools\archive_perimeters.py
```
Archives are written only if the full response can fit within the 23 MiB snapshot policy. If the service changes during capture, or the UTC date changes, the script rejects the capture and can be rerun. Existing snapshots are not replaced. A single daily scheduled publisher is sufficient to attempt each new snapshot; an additional independent scheduled capture is optional. Actual capture timing depends on your computer and service availability; no backdating is attempted.

### Optional visitor counts

Visitor analytics are disabled until configured. GitHub Pages does not store a global visit counter. V2 supports the hosted [GoatCounter](https://www.goatcounter.com/) service without storing API tokens or personal identifiers in the FIRECON code.

1. Create a GoatCounter account and choose a public site code for FIRECON.
2. In `docs/config.js`, set `analyticsSite: 'your-site-code'` (only the code, never a password or access token).
3. Commit the configuration to GitHub Pages. The private analytics dashboard will then show recorded visits.
4. Optional public counter: enable **Allow adding visitor counts on your website** in GoatCounter settings and set `publicVisitorCount: true` in the same configuration. The total will appear in the About dialog. It may be cached for several hours. Ad blockers and repeated visits mean counts are estimates, not exact people.

No analytics account is created by the package. When configured, About discloses the analytics service. No analytics network requests are made when disabled.

## 5. Performance and scientific semantics

- Discovery paginates S3 listing for date-prefixed root and prepared COG objects; it polls every 120 seconds, opens only selected dates, and supports thousands of daily records within the configured 30,000-object-per-prefix listing guard. If listing is unavailable, the publisher's small public catalog is used; the two representative dates are the last-resort fallback. Refresh checks immediately; date changes do not redownload the catalog. No site rebuild is needed for new days.
- The dedicated browser worker requests only verified 206 byte ranges. It checks the advertised Content-Range and the returned body size, rejects unbounded/multi-range requests and blocks a 200 full-file response. A single range is limited to 16 MiB. Header/overview reads and data windows still consume bandwidth; first access depends on network speed, file layout and compression. The interface reports cumulative range bytes and requests.
- Map images are 256×256 canvas tiles, with a three-tile computation queue and at most six HTTP range requests in flight. Offscreen queued tasks are cancelled; shared reads already in flight may complete safely. Original COG files are never downloaded in full as a fallback. The browser worker maintains a bounded source/block cache (up to 32 open source descriptors, about 3 MiB compressed range-cache budget per source, 64 MiB decoded block cache and 96 cached numerical map tiles). Actual memory includes metadata, canvas tiles, decoder temporaries and browser overhead. Caches are session-local, not a persistent shared tile service. Close zoom uses original source blocks; nearby tiles and clicks reuse decoded blocks. Broad scales use the appropriate internal overviews. Raster sampling is nearest-neighbor to an XYZ Web Mercator grid; the displayed cell grid may not align exactly with the original source. At zooms finer than a native cell the app enlarges the same samples, it creates no additional information.
- A single selected day is active by default. Temporal maps compute a maximum of 30 published observations per request, with eight modes (daily, change, mean, population standard deviation, threshold persistence and rolling 7/14/30 day means). Long temporal map windows may be slower; use regional time series for up to 366 published dates. Temporal map values are per-pixel valid-observation estimates on a common display grid; missing calendar dates are not interpolated. Change uses both endpoints. Persistence divides threshold hits by valid observations; minimum coverage uses the actual selected published days. Source units must agree, and compatible source semantics are assumed. Daily point, region, and TIFF exports remain tied to the selected observation date, including while a temporal map is displayed.
- Pixel inspection reads the original raster value and reports the native row/column. Scale/offset and explicit NoData are applied; an independent mask needs a matched mask overview or the normalization tool. Region analysis uses original cell centers for small windows; for a large region it chooses a suitably reduced internal overview and labels counts/distributions/extremes approximate. Analysis caps are 1 million cells per source window and 64 source blocks per window to avoid large browser reads. Polygon geometry area/perimeter and transect distances are spherical estimates; the projected polygon edge is densified. Threshold exceedance is a sample/cell fraction, not an area-weighted fraction. Transects return up to 600 samples and multi-point analysis up to 500 user points; repeated cells are possible. Histograms, percentiles, standard deviation, valid coverage, threshold counts, CSV and GeoJSON remain available.
- Square export is browser-generated Float32 GeoTIFF in the native projected CRS. The export grid has equal projected x/y cell dimensions and exact requested side in projection units, using nearest-neighbor source values; it is not necessarily aligned to the original grid. The maximum is 1 million output pixels or 64 source blocks. Geographic (EPSG:4326) source square export is unavailable. For larger or exact native-grid research exports, use desktop GIS tools.
- Default color range and threshold are exploratory. They are not official fire-danger classes or operational recommendations.

## 6. Verification

The included `tests/browser_test.py` starts a temporary CORS-enabled range server and uses generated 30 m EPSG:5070 COGs. It never uses your OSN credentials or real fire data. Tests cover public discovery, pagination, native data, temporal mode, polygon/multipolygon geometry with holes, current and archived perimeter UI, common-grid strategy sampling, exact native class-bin counts, geometry import, objective-based workflows and automatic perimeter analysis, disjoint perimeter belts, persisted browser preferences and reset, two-date zonal comparison, CSV and GeoJSON downloads, guided result dialogs, 20-fire ranked batch analysis with stable-ID deduplication, date-matched snapshot analysis, desktop drag dividers, mobile panel controls, and a GDAL-readable GeoTIFF export. Running locally requires Python packages `rasterio numpy pyproj playwright` and Chromium (e.g. `python -m playwright install chromium`); `python tests/browser_test.py` then runs the tests.

The regression tests use controlled synthetic COGs and perimeter responses, not the real OSN data or live WFIGS service. The test verifies geometry with holes against an independent GDAL raster mask. The production services and configured analytics account were not exercised in this development environment. Public deployment is contingent on the Step 1 CORS/range test and COG compatibility. Windows Task Scheduler and actual 3 GB upload/zoom latency have not been verified. Check these with the first two dates before publishing a full archive. The local desktop application can remain your independent analysis fallback.
