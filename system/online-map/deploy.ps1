<#
Сайт, карта и админ-панель TotemCraft: выкладка, откат, пароль. Windows, PowerShell 5.1. ИИ для этого не нужен.

  powershell -ExecutionPolicy Bypass -File <путь>\repo\system\online-map\deploy.ps1            выложить то, что закоммичено в git
  ... deploy.ps1 -Check       что выложено и работает ли сайт (ничего не меняет)
  ... deploy.ps1 -Rollback    вернуть прошлую версию файлов (места и заявки не трогает)
  ... deploy.ps1 -Password    новая ссылка для пароля админ-панели, если забыт

Адрес сервера: файл deploy_site.conf рядом с папкой repo, одна строка root@АДРЕС (в git его нет).
Ключ: %USERPROFILE%\.ssh\totemcraft_deploy. Всю работу на сервере делает release.sh.
#>
param([switch]$Check, [switch]$Rollback, [switch]$Password, [string]$Conf = '')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = (Resolve-Path (Join-Path $Here '..\..')).Path
if (-not $Conf) { $Conf = Join-Path (Split-Path -Parent $Repo) 'deploy_site.conf' }
$Key = Join-Path $env:USERPROFILE '.ssh\totemcraft_deploy'
$Ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
$Scp = Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe'
$Rel = 'system/online-map'
function Fail([string]$text) { Write-Host "ОШИБКА: $text" -ForegroundColor Red; exit 1 }

if (-not (Test-Path $Key)) { Fail "нет ключа $Key" }
if (-not (Test-Path $Conf)) { Fail "нет файла $Conf. Впишите в него одну строку: root@АДРЕС_СЕРВЕРА_САЙТА" }
$Target = Get-Content $Conf -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') } | Select-Object -First 1
if ($Target -notmatch '^\w+@[\w.:-]+$') { Fail "в $Conf нужна строка вида root@1.2.3.4" }
$Opts = @('-i', $Key, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', '-o', 'LogLevel=ERROR')

$Action = 'deploy'
if ($Check) { $Action = 'check' } elseif ($Rollback) { $Action = 'rollback' } elseif ($Password) { $Action = 'password' }
$Version = (& git -C $Repo log -1 --format=%h -- $Rel)
if (-not $Version) { Fail 'не нашёл git или папку repo' }
if ($Action -eq 'deploy') {
    $dirty = & git -C $Repo status --porcelain -- $Rel
    if ($dirty) { $dirty | ForEach-Object { Write-Host "  $_" }; Fail 'есть незакоммиченные правки, сначала коммит' }
    Write-Host "Выкладываю версию $Version" -ForegroundColor Cyan
}
# На сервер уходит ровно то, что лежит в git, а не то, что случайно осталось в папке
$Id = [guid]::NewGuid().ToString('N')
$Tar = Join-Path $env:TEMP "tcsite_$Id.tar"
& git -C $Repo -c core.autocrlf=false archive --format=tar -o $Tar HEAD $Rel
if ($LASTEXITCODE -ne 0) { Fail 'git не собрал архив' }
$Dir = "/tmp/tcsite_$Id"
& $Scp @Opts -q $Tar "${Target}:$Dir.tar"
$sent = $LASTEXITCODE; Remove-Item $Tar -ErrorAction SilentlyContinue
if ($sent -ne 0) { Fail 'сервер недоступен или ключ не подходит' }
$cmd = "mkdir -m 700 $Dir && tar --warning=no-timestamp -xf $Dir.tar -C $Dir && cd $Dir/$Rel && find . -name '*.sh' -exec sed -i 's/\r//' {} + && bash release.sh $Action site $Version; rc=`$?; cd /; rm -r $Dir $Dir.tar; exit `$rc"
$out = @(& $Ssh @Opts $Target $cmd 2>&1 | ForEach-Object { "$_" })
$out | Where-Object { $_ -notmatch '^(STATUS|ROLLBACK|TESTS)_' } | ForEach-Object { Write-Host "  $_" }
if ($out -contains 'STATUS_OK') { Write-Host 'Готово, сайт работает.' -ForegroundColor Green; exit 0 }
if ($out -contains 'TESTS_FAIL') { Fail 'тесты не прошли, на сайте ничего не изменилось' }
if ($out -contains 'ROLLBACK_OK') { Fail 'новая версия не заработала, сайт сам вернулся к прошлой и работает' }
Fail 'что-то не работает, смотрите строки выше. Откат: deploy.ps1 -Rollback'
