param([string]$Time = '08:00')
$ErrorActionPreference = "Stop"
$Script = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'Publish-FIRECON.ps1'
$Name = 'FIRECON daily OSN publication'
$At = [datetime]::ParseExact($Time, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture)
$Action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + $Script + '"')
$Trigger = New-ScheduledTaskTrigger -Daily -At $At
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 12)
$Principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive
Register-ScheduledTask -TaskName $Name -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal
Write-Host "Scheduled daily upload at $Time while your Windows account is signed in. Keep this extracted folder in place."
