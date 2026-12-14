# Build de la version web de l'app (iPhone), servie par le backend sous /play. À refaire et à copier sur le
# Pi à chaque déploiement de l'app : app/build/web n'est pas versionné (voir le skill blindify-deploy).
#
# Usage : depuis app/, ./scripts/build_web.ps1

$ErrorActionPreference = "Stop"
$appDir = Split-Path -Parent $PSScriptRoot
$web = Join-Path $appDir "build\web"

Push-Location $appDir
# Même raison que build_release.ps1 : stderr d'un exécutable natif ne doit pas interrompre le script.
$ErrorActionPreference = "Continue"
try {
    # --no-web-resources-cdn : moteur d'affichage servi par le Pi, pas par Google (page blanche sans Internet).
    flutter build web --release --base-href /play/ --no-web-resources-cdn
    if ($LASTEXITCODE -ne 0) { throw "flutter build web a échoué (code $LASTEXITCODE)" }
} finally {
    $ErrorActionPreference = "Stop"
    Pop-Location
}

# Les fichiers gardent le même nom d'une version à l'autre : sans ce suffixe, Safari peut resservir
# l'ancienne app depuis son cache après un déploiement.
$version = [DateTime]::Now.ToString("yyyyMMddHHmmss")
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Edit-Fichier($nom, $avant, $apres) {
    $chemin = Join-Path $web $nom
    $texte = [IO.File]::ReadAllText($chemin)
    if (-not $texte.Contains($avant)) { throw "$nom : « $avant » introuvable (format de build Flutter changé ?)" }
    [IO.File]::WriteAllText($chemin, $texte.Replace($avant, $apres), $utf8)
}
Edit-Fichier "index.html" 'src="flutter_bootstrap.js"' "src=`"flutter_bootstrap.js?v=$version`""
Edit-Fichier "flutter_bootstrap.js" '"mainJsPath":"main.dart.js"' "`"mainJsPath`":`"main.dart.js?v=$version`""

Write-Host "OK - app/build/web prêt (v=$version)."
