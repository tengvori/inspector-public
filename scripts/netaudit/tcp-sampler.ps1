# System-wide TCP sampler for the network audit: every 500 ms, each new (process, remote address, port) with a
# non-loopback remote is appended to a CSV, together with the DNS-cache names that resolve to that address.
# Runs until the flag file is removed. Windows only (Get-NetTCPConnection, Get-DnsClientCache).
param([string]$Out, [string]$Flag)
"time,process,pid,remote,port,state,names" | Out-File $Out -Encoding utf8
$seen = @{}
while (Test-Path $Flag) {
  $cache = @{}; foreach ($e in Get-DnsClientCache -ErrorAction SilentlyContinue) { if ($e.Data) { $cache[$e.Data] = (@($cache[$e.Data]) + $e.Entry | Sort-Object -Unique) -join ' ' } }
  foreach ($c in Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notmatch '^(127\.|::1$|0\.0\.0\.0|::$)' -and $_.State -in 'Established','SynSent' }) {
    $p = (Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).ProcessName; $k = "$p|$($c.RemoteAddress)|$($c.RemotePort)"
    if (-not $seen[$k]) { $seen[$k] = 1; "$(Get-Date -Format o),$p,$($c.OwningProcess),$($c.RemoteAddress),$($c.RemotePort),$($c.State),$($cache[$c.RemoteAddress])" | Out-File $Out -Append -Encoding utf8 }
  }
  Start-Sleep -Milliseconds 500
}
