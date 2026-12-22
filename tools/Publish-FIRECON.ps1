param([string]$Date = "", [string]$Source = "", [switch]$CheckOnly, [switch]$CatalogOnly, [switch]$AdoptExisting, [switch]$SkipPerimeters)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Venv = Join-Path $env:LOCALAPPDATA 'FIRECON\OSNPublisher\venv'
if (-not (Test-Path (Join-Path $Venv 'Scripts\python.exe'))) {
    py -3 -m venv $Venv
    if ($LASTEXITCODE -ne 0) { throw 'Python installation required.' }
    & (Join-Path $Venv 'Scripts\python.exe') -m pip install rasterio numpy
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
}
$Python = Join-Path $Venv 'Scripts\python.exe'
$ArgsList = @((Join-Path $Root 'publish.py'))
if ($Source) { $ArgsList += @('--source', $Source) }
if ($Date) { $ArgsList += @('--date', $Date) }
if ($CheckOnly) { $ArgsList += '--check-only' }
if ($CatalogOnly) { $ArgsList += '--catalog-only' }
if ($AdoptExisting) { $ArgsList += '--adopt-existing' }
& $Python @ArgsList
if ($LASTEXITCODE -ne 0) { throw 'Publisher failed; inspect its output.' }

# Capture current NIFC perimeters once per UTC day, independently of raster dates.
# This is best effort: a perimeter-service outage never invalidates raster publication.
if (-not $CheckOnly -and -not $CatalogOnly -and -not $SkipPerimeters) {
    & $Python (Join-Path $Root 'archive_perimeters.py')
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Daily perimeter snapshot was not published. Raster publication is unaffected.' }
}
