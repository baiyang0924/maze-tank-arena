param([ValidateSet('start','stop','test','tournament')][string]$Action='start')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root
$node=Join-Path $root 'runtime\node.exe'
if (!(Test-Path -LiteralPath $node)) { $node=(Get-Command node -ErrorAction Stop).Source }
$logdir=Join-Path $root 'docs\evidence'
$stateDir=Join-Path $root '.data'
[IO.Directory]::CreateDirectory($stateDir) | Out-Null
[IO.Directory]::CreateDirectory($logdir) | Out-Null
$stateFile=Join-Path $stateDir 'service.json'
$arenaPort=if($env:PORT){[int]$env:PORT}else{8787}
$url="http://127.0.0.1:$arenaPort"
function Open-Result([string]$target) {
  if($env:ARENA_NO_OPEN -ne '1') {Start-Process -FilePath $target}
}
function Get-ServiceProcess {
  if(!(Test-Path -LiteralPath $stateFile)) {return $null}
  try {
    $record=Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    $process=Get-Process -Id $record.pid -ErrorAction Stop
    if($process.Path -eq $node -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.created) {return $process}
  } catch {}
  return $null
}
function Is-Arena([string]$address) {
  try { return (Invoke-RestMethod -Uri ($address+'/api/info') -TimeoutSec 2).app -eq 'tank-trouble-arena' } catch { return $false }
}
$mutex=$null
$owns=$false
try {
  if($Action -eq 'test') {
    & $node (Join-Path $root 'scripts\run-tests.mjs')
    if($LASTEXITCODE -ne 0) {throw '测试存在失败，详细位置已写入 docs\evidence\测试结果.log。'}
    Write-Host '本次测试通过。结果和截图在 docs\evidence。'
  } elseif($Action -eq 'tournament') {
    & $node (Join-Path $root 'scripts\tournament.mjs')
    if($LASTEXITCODE -ne 0) {throw '有比赛未能判定，详情见 data\tournaments 下最新报告。'}
    $reportDir=[IO.File]::ReadAllText((Join-Path $root 'data\tournaments\latest.txt'))
    Open-Result (Join-Path $reportDir 'report.html')
  } else {
    $mutex=New-Object Threading.Mutex($false,('Local\MazeTankArenaService'+$arenaPort))
    try {$owns=$mutex.WaitOne(10000)} catch [Threading.AbandonedMutexException] {$owns=$true}
    if(!$owns) {throw '另一个启动窗口仍在处理，请稍等片刻再打开。'}
    $process=Get-ServiceProcess
    if($Action -eq 'stop') {
      if($process) {
        # 校验过运行路径和启动时间后，同时关闭该服务创建的临时公网通道。
        & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F | Out-Null
        $null=$process.WaitForExit(5000)
        Remove-Item -LiteralPath $stateFile -ErrorAction SilentlyContinue
        Write-Host '游戏服务已停止。已结束的比赛和录像已保留。'
      } else {Write-Host '本项目启动的游戏服务已经停止。'}
    } else {
      if($process) {$record=Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json;$url=$record.url}
      if(!(Is-Arena $url)) {
        if($process) {throw '原服务仍在运行但没有回应。请双击“停止游戏”后重新打开。'}
        $entry=Join-Path $root 'server\main.mjs'
        $process=Start-Process -FilePath $node -ArgumentList ('"'+$entry+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logdir '启动.log') -RedirectStandardError (Join-Path $logdir '服务错误.log') -PassThru
        $ok=$false
        for($i=0;$i -lt 30;$i++) {
          if($process.HasExited) {break}
          if(Is-Arena $url) {$ok=$true;break}
          Start-Sleep -Milliseconds 160
        }
        if(!$ok) {
          if(!$process.HasExited){Stop-Process -Id $process.Id}
          throw "游戏没有成功启动。端口 $arenaPort 可能被其他程序占用，详细原因在 docs\evidence\服务错误.log。"
        }
        @{pid=$process.Id;created=$process.StartTime.ToUniversalTime().Ticks.ToString();url=$url} | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding ASCII
      }
      Write-Host "游戏已就绪。浏览器地址 $url"
      Open-Result $url
    }
  }
} catch {
  Write-Host ("没有完成："+$_.Exception.Message) -ForegroundColor Yellow
  exit 1
} finally {
  if($owns) {$mutex.ReleaseMutex()}
  if($mutex) {$mutex.Dispose()}
}
