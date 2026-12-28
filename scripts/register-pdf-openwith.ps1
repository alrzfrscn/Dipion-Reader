# Registers Dipion Reader in the per-user "Open with" list for .pdf files.
# Per-user only (HKCU): no administrator rights, no default-association takeover.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\register-pdf-openwith.ps1

$ErrorActionPreference = "Stop"

$candidates = @(
  (Join-Path $PSScriptRoot "..\src-tauri\target\release\dipion-reader.exe"),
  (Join-Path $PSScriptRoot "..\src-tauri\target\debug\dipion-reader.exe")
) | ForEach-Object { [System.IO.Path]::GetFullPath($_) }

$exe = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $exe) {
  Write-Error "No dipion-reader.exe found. Build the desktop app first: npm run tauri build"
  exit 1
}

$command = '"' + $exe + '" "%1"'

# The application entry that the modern "Select an app to open this .pdf file" dialog lists.
$appKey = "HKCU:\Software\Classes\Applications\dipion-reader.exe"
New-Item -Path "$appKey\SupportedTypes" -Force | Out-Null
New-ItemProperty -Path $appKey -Name "FriendlyAppName" -Value "Dipion Reader" -PropertyType String -Force | Out-Null
New-ItemProperty -Path "$appKey\SupportedTypes" -Name ".pdf" -Value "" -PropertyType String -Force | Out-Null
New-Item -Path "$appKey\shell\open\command" -Force | Out-Null
New-ItemProperty -Path "$appKey\shell\open\command" -Name "(Default)" -Value $command -PropertyType String -Force | Out-Null

# A ProgID the .pdf OpenWithProgids list can point at.
$progId = "HKCU:\Software\Classes\DipionReader.Document"
New-Item -Path "$progId\shell\open\command" -Force | Out-Null
New-ItemProperty -Path $progId -Name "(Default)" -Value "Dipion Reader Document" -PropertyType String -Force | Out-Null
New-ItemProperty -Path "$progId\shell\open\command" -Name "(Default)" -Value $command -PropertyType String -Force | Out-Null
New-Item -Path "$progId\DefaultIcon" -Force | Out-Null
New-ItemProperty -Path "$progId\DefaultIcon" -Name "(Default)" -Value ('"' + $exe + '",0') -PropertyType String -Force | Out-Null

# Offer Dipion Reader for .pdf files without changing the user's current default.
New-Item -Path "HKCU:\Software\Classes\.pdf\OpenWithProgids" -Force | Out-Null
New-ItemProperty -Path "HKCU:\Software\Classes\.pdf\OpenWithProgids" -Name "DipionReader.Document" -Value ([byte[]]@()) -PropertyType Binary -Force | Out-Null
New-Item -Path "HKCU:\Software\Classes\.pdf\OpenWithList" -Force | Out-Null
New-ItemProperty -Path "HKCU:\Software\Classes\.pdf\OpenWithList" -Name "dipion-reader.exe" -Value "" -PropertyType String -Force | Out-Null

# Tell Explorer the association list changed.
Add-Type -Namespace DipionReader -Name Shell32 -MemberDefinition @'
[DllImport("shell32.dll")]
public static extern void SHChangeNotify(int eventId, int flags, IntPtr item1, IntPtr item2);
'@
[DipionReader.Shell32]::SHChangeNotify(0x08000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "Registered Dipion Reader for .pdf files:"
Write-Host "  $exe"
Write-Host 'Right-click a .pdf -> Open with -> Choose another app -> Dipion Reader.'
