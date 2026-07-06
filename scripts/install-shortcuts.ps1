# Creates CC Dash shortcuts: Start Menu (searchable / pin to taskbar) + Startup (launch at login).
# Points directly at electron.exe (a GUI app), so no terminal window ever appears.
# Safe to re-run (overwrites old shortcuts). To disable autostart: delete "CC Dash.lnk" in shell:startup.
$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$proj = Split-Path -Parent $root
$exe  = Join-Path $proj 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $exe)) { Write-Error "electron.exe not found - run npm install first"; exit 1 }

$ws = New-Object -ComObject WScript.Shell
$targets = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'CC Dash.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Startup'))  'CC Dash.lnk')
)
foreach ($lnk in $targets) {
  $s = $ws.CreateShortcut($lnk)
  $s.TargetPath = $exe
  $s.Arguments = '"' + $proj + '"'
  $s.WorkingDirectory = $proj
  $s.Description = 'Claude Code desktop dashboard widget'
  $s.Save()
  Write-Host "created: $lnk  ->  $exe"
}
