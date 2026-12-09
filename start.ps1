[CmdletBinding()]
param(
    [switch]$Development,
    [ValidateRange(1024, 65535)][int]$Port = 5173
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
$priorPort = $env:DOMINO_PORT
try {
    if (-not (Test-Path -LiteralPath 'node_modules')) { throw 'Run .\setup.ps1 first.' }
    $env:DOMINO_PORT = [string]$Port
    if ($Development) {
        & npm.cmd run dev
    } else {
        if (-not (Test-Path -LiteralPath 'dist\index.html')) {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) { throw 'The application build failed.' }
        }
        & npm.cmd start
    }
    if ($LASTEXITCODE -ne 0) { throw "Domino Studio stopped with exit code $LASTEXITCODE." }
} finally {
    $env:DOMINO_PORT = $priorPort
    Pop-Location
}
