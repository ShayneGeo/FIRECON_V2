param([string]$Date = '20261030', [string]$ObjectKey = '', [string]$Origin = 'https://shaynegeo.github.io')
$ErrorActionPreference = "Stop"
$Key = if ($ObjectKey) { $ObjectKey } else { "Firecon_Westwide_$($Date.Replace('-','')).tif" }
$Url = "https://umn1.osn.mghpcc.org/firehose/$Key"
Write-Host "Testing public 32 KiB range without credentials"
curl.exe --silent --show-error --max-time 30 --max-filesize 32768 --range 0-32767 --header "Origin: $Origin" --dump-header - --output NUL $Url
Write-Host "Expected: 206 Partial Content, Content-Range, Access-Control-Allow-Origin (matching the site or *), and Access-Control-Expose-Headers including Content-Range."
