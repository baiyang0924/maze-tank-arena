param([ValidateSet('start','stop','test','tournament')][string]$Action='start')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root
$entry=Join-Path $root 'server\main.mjs'
$bundledNode=Join-Path $root 'runtime\node.exe'
$node=$bundledNode
if (!(Test-Path -LiteralPath $node)) { $node=(Get-Command node -ErrorAction Stop).Source }
$logdir=Join-Path $root 'docs\evidence'
$stateDir=Join-Path $root '.data'
[IO.Directory]::CreateDirectory($stateDir) | Out-Null
[IO.Directory]::CreateDirectory($logdir) | Out-Null
$stateFile=Join-Path $stateDir 'service.json'
$portFile=Join-Path $stateDir 'service-port.txt'
function Open-Result([string]$target) {
  if($env:ARENA_NO_OPEN -ne '1') {Start-Process -FilePath $target}
}
function Get-ServiceProcess($record) {
  if(!$record) {return $null}
  try {
    $process=Get-Process -Id $record.pid -ErrorAction Stop
    if($process.Path -ne $node -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $record.created) {return $null}
    if($node -ne $bundledNode) {
      # 多份源码检出可能共用系统 Node；按完整入口路径继续验证归属。
      $command=(Get-CimInstance Win32_Process -Filter ('ProcessId='+$process.Id)).CommandLine
      if($command -notmatch ([regex]::Escape($entry)+'"?\s*$')) {return $null}
    }
    return $process
  } catch {}
  return $null
}
function Get-ArenaRelease([int]$port) {
  try {
    $info=Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/info" -TimeoutSec 2
    if($info.app -eq 'tank-trouble-arena') {return $info.release}
  } catch {}
}
function Owns-Listener($process,[int]$port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $port -OwningProcess $process.Id -ErrorAction SilentlyContinue)
}
function Test-PortAvailable([int]$port) {
  $probe=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Any,$port)
  try {$probe.ExclusiveAddressUse=$true;$probe.Start();return $true}
  catch [Net.Sockets.SocketException] {return $false}
  finally {$probe.Stop()}
}
function Start-ServiceAt([int]$port,[string]$release) {
  $errLog=Join-Path $stateDir "service-$port-error.log"
  $originalPort=$env:PORT
  try {
    $env:PORT=$port.ToString()
    $process=Start-Process -FilePath $node -ArgumentList ('"'+$entry+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $stateDir "service-$port.log") -RedirectStandardError $errLog -PassThru
  } finally {$env:PORT=$originalPort}
  $ok=$false
  try {
    for($i=0;$i -lt 30;$i++) {
      if($process.HasExited) {break}
      if((Get-ArenaRelease $port) -eq $release) {
        $ok=Owns-Listener $process $port
        if($ok) {return $process}
      }
      Start-Sleep -Milliseconds 160
    }
    throw "新版游戏启动失败，端口 $port。详情见 $errLog"
  } finally {if(!$ok -and !$process.HasExited) {$process.Kill()}}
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
    # 各副本在同一把锁内选端口，多个启动窗口不能同时认领同一个空位。
    $mutex=New-Object Threading.Mutex($false,'Local\MazeTankArenaPortSelection')
    try {$owns=$mutex.WaitOne(10000)} catch [Threading.AbandonedMutexException] {$owns=$true}
    if(!$owns) {throw '另一个启动窗口仍在处理，请稍等片刻再打开。'}
    $record=$null
    if(Test-Path -LiteralPath $stateFile) {
      try {$record=Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json} catch {}
    }
    $process=Get-ServiceProcess $record
    if($Action -eq 'stop') {
      if($process) {
        # 校验过运行路径和启动时间后，同时关闭该服务创建的临时公网通道。
        & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F | Out-Null
        $null=$process.WaitForExit(5000)
        Remove-Item -LiteralPath $stateFile -ErrorAction SilentlyContinue
        Write-Host '游戏服务已停止。已结束的比赛和录像已保留。'
      } else {Write-Host '本项目启动的游戏服务已经停止。'}
    } else {
      $release=(Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
      $explicitPort=![string]::IsNullOrEmpty($env:PORT)
      $port=8787
      if($explicitPort) {
        if(![int]::TryParse($env:PORT,[ref]$port) -or $port -lt 1 -or $port -gt 65535) {throw 'PORT 必须是 1 到 65535 之间的端口号。'}
      } elseif(Test-Path -LiteralPath $portFile) {
        $savedPort=0
        if([int]::TryParse((Get-Content -Raw -LiteralPath $portFile),[ref]$savedPort) -and $savedPort -gt 0 -and $savedPort -le 65535) {$port=$savedPort}
      }
      $reuse=$false
      if($process -and $record.url -match '^http://127\.0\.0\.1:(\d{1,5})/?$') {
        $oldPort=[int]$Matches[1]
        if($oldPort -gt 0 -and $oldPort -le 65535) {
          $reuse=(Owns-Listener $process $oldPort) -and (Get-ArenaRelease $oldPort) -eq $release
          if($reuse -and $explicitPort -and $port -ne $oldPort) {
            if(!(Test-PortAvailable $port)) {throw "指定端口 $port 已被占用，本目录的游戏仍在端口 $oldPort。"}
            throw "本目录的游戏正在端口 $oldPort 运行，切换至指定的端口 $port 前请先停止本目录的游戏。"
          }
          if(!$explicitPort) {$port=$oldPort}
        }
      }
      if(!$reuse) {
        $first=$port
        while($true) {
          if(Test-PortAvailable $port) {
            try {$newProcess=Start-ServiceAt $port $release;break}
            catch {if(Test-PortAvailable $port) {throw}}
          }
          if($explicitPort) {throw "指定端口 $port 已被占用或无法绑定，本次未启动游戏。"}
          $port=if($port -eq 65535){1}else{$port+1}
          if($port -eq $first) {throw '没有找到可用端口。'}
        }
        $pending=Join-Path $stateDir 'service-next.json'
        try {
          @{pid=$newProcess.Id;created=$newProcess.StartTime.ToUniversalTime().Ticks.ToString();url="http://127.0.0.1:$port";release=$release} | ConvertTo-Json | Set-Content -LiteralPath $pending -Encoding ASCII
          if([IO.File]::Exists($stateFile)) {
            $backup=if($process) {"service-previous-"+$process.Id+'-'+$record.created+'.json'} else {'service-replaced.json'}
            [IO.File]::Replace($pending,$stateFile,(Join-Path $stateDir $backup))
          } else {[IO.File]::Move($pending,$stateFile)}
        } catch {
          if(!$newProcess.HasExited) {$newProcess.Kill()}
          throw
        }
      }
      Set-Content -LiteralPath $portFile -Value $port -Encoding ASCII
      $url="http://127.0.0.1:$port"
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
