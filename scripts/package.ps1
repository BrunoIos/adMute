$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'manifest.json') -Raw | ConvertFrom-Json
$releaseRoot = Join-Path $projectRoot 'release'
$packageRoot = Join-Path $releaseRoot ('AdMute-' + $manifest.version)
New-Item -ItemType Directory -Path $packageRoot -Force | Out-Null
foreach ($item in @('manifest.json', 'background.js', 'src', 'popup', 'icons', 'ad-break.png', 'help.html', 'README.md')) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $item) -Destination $packageRoot -Recurse -Force
}
$archive = Join-Path $releaseRoot ('AdMute-' + $manifest.version + '.zip')
Compress-Archive -LiteralPath $packageRoot -DestinationPath $archive -Force
Write-Output ('Pacote criado: ' + $archive)
