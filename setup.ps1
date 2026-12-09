[CmdletBinding()]
param([switch]$InstallChromium, [string]$Registry)

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw 'Install Node.js LTS 22.12 or newer, then reopen PowerShell.'
    }
    $nodeVersion = [version]((& node.exe --version).TrimStart('v'))
    if ($nodeVersion -lt [version]'22.12.0') { throw 'Node.js 22.12 or newer is required.' }

    $install = if (Test-Path -LiteralPath 'package-lock.json') { 'ci' } else { 'install' }
    $npmArguments = @($install, '--no-fund', '--no-audit')
    if ($Registry) { $npmArguments += @('--registry', $Registry) }
    & npm.cmd @npmArguments
    if ($LASTEXITCODE -ne 0) { throw 'npm could not install the pinned packages. Check registry connectivity and proxy settings.' }

    if ($InstallChromium) {
        & npm.cmd exec -- playwright install chromium
        if ($LASTEXITCODE -ne 0) { throw 'Chromium installation failed. The app can also use Chrome or Edge already installed locally.' }
    }
    $tools = Join-Path $PSScriptRoot '.tools\ffmpeg\bin'
    foreach ($mediaTool in @('ffmpeg', 'ffprobe')) {
        $exe = $mediaTool + '.exe'
        $configured = [Environment]::GetEnvironmentVariable($mediaTool.ToUpperInvariant() + '_PATH')
        if ($configured -and (Test-Path -LiteralPath $configured)) { continue }
        if (Test-Path -LiteralPath (Join-Path $tools $exe)) { continue }
        if (Get-Command $exe -ErrorAction SilentlyContinue) { continue }
        Write-Host "$exe is needed for exports or verification. See the FFmpeg section in README.md."
    }

    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'The application build failed.' }
    Write-Host 'Setup complete. Run .\start.ps1 to start Domino Studio.'
} finally {
    Pop-Location
}
