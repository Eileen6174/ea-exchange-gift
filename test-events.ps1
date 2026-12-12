Set-Location $PSScriptRoot
$dir = Join-Path $env:TEMP ("gift-test-"+[guid]::NewGuid())
New-Item -ItemType Directory $dir | Out-Null
$html=Get-Content dist/index.html -Raw -Encoding UTF8
$app=Get-Content dist/app.js -Raw -Encoding UTF8
$css=Get-Content dist/style.css -Raw -Encoding UTF8
$html=$html.Replace('<title>',"<style>$css</style><title>")
$test=Get-Content event-test.js -Raw -Encoding UTF8
$html=($html -replace '<script .*?</script>|<link .*?>','').Replace('</html>',"<script>$test</script><script>$app</script><script>verify().catch(e=>document.body.innerText='FAIL '+e.stack)</script></html>")
Set-Content (Join-Path $dir test.html) $html -Encoding UTF8
$output = & 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' --headless --no-first-run --disable-background-networking --disable-gpu "--user-data-dir=$dir/profile" --virtual-time-budget=60000 --dump-dom ([uri](Join-Path $dir test.html)).AbsoluteUri 2>&1 | ForEach-Object { "$_" }
$result = $output | Select-String '<body[^>]*>(PASS|FAIL)'
if (!$result -or $result.Line -notmatch '>PASS') {
  throw (($output | Select-String 'FAIL|Error:|at verify') -join "`n")
}
Write-Output $result.Line
exit 0
