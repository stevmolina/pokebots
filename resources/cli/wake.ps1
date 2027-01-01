# The Windows form of wake.sh, with the same arguments, output, exit codes and WAKE_* limits.
# It works in Windows PowerShell 5.1 and later.
param([string]$AgentId, [string]$RoutineId, [string]$Key, [string]$Payload, [string]$WaitId)
$ErrorActionPreference = 'Stop'
$idPattern = '^[A-Za-z0-9._:-]+$'
if ($AgentId -notmatch $idPattern -or $RoutineId -notmatch $idPattern -or -not $Key -or
  ($WaitId -and $WaitId -notmatch $idPattern)) {
  [Console]::Error.WriteLine('Usage: wake.ps1 <agentId> <routineId> <key> <payload> [waitId]. See docs/automation.md.')
  exit 2
}
Add-Type -AssemblyName System.Net.Http

$dir = if ($env:POKEBOTS_AUTOMATION_DIR) { $env:POKEBOTS_AUTOMATION_DIR } elseif ($env:OPENBOT_AUTOMATION_DIR) { $env:OPENBOT_AUTOMATION_DIR } else { $PSScriptRoot }
function Limit([string]$Value, [int]$Default) { if ($Value) { [int]$Value } else { $Default } }
$sendSeconds = Limit $env:WAKE_SEND_SECONDS 1800
$startSeconds = Limit $env:WAKE_START_SECONDS 1800
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseProxy = $false
$client = New-Object System.Net.Http.HttpClient $handler
$client.Timeout = [TimeSpan]::FromSeconds((Limit $env:WAKE_REQUEST_SECONDS 30))

# The status (0 without an answer) and the decoded JSON of one request.
function Request([string]$Path, [string]$Body) {
  try {
    $url = (Get-Content -Raw (Join-Path $dir 'url')).Trim() + $Path
    $method = if ($Body) { [System.Net.Http.HttpMethod]::Post } else { [System.Net.Http.HttpMethod]::Get }
    $message = New-Object System.Net.Http.HttpRequestMessage $method, $url
    $token = (Get-Content -Raw (Join-Path $dir 'token')).Trim()
    [void]$message.Headers.TryAddWithoutValidation('Authorization', "Bearer $token")
    if ($Body) {
      $message.Content = New-Object System.Net.Http.StringContent $Body, ([System.Text.Encoding]::UTF8), 'application/json'
    }
    $response = $client.SendAsync($message).GetAwaiter().GetResult()
    $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return @{ Status = [int]$response.StatusCode; Answer = ($text | ConvertFrom-Json) }
  } catch {
    return @{ Status = 0; Answer = $null }
  }
}

# Waits, then doubles the delay. False after the deadline.
function Pause-Until([DateTime]$Deadline, [int]$Longest) {
  $left = [int][Math]::Ceiling(($Deadline - [DateTime]::UtcNow).TotalSeconds)
  if ($left -le 0) { return $false }
  Start-Sleep -Seconds ([Math]::Min($script:delay, $left))
  $script:delay = [Math]::Min($script:delay * 2, $Longest)
  return $true
}

$wake = @{ idempotencyKey = $Key; payload = $Payload }
if ($WaitId) { $wake.waitId = $WaitId }
$body = $wake | ConvertTo-Json -Compress

$deadline = [DateTime]::UtcNow.AddSeconds($sendSeconds)
$script:delay = 1
while ($true) {
  $reply = Request "/v1/agents/$AgentId/routines/$RoutineId/run" $body
  if ($reply.Status -eq 202) { break }
  if (@(400, 403, 404, 413, 415) -contains $reply.Status -or
    ($reply.Status -eq 409 -and $reply.Answer.code -eq 'key-reused')) {
    [Console]::Error.WriteLine("refused: HTTP $($reply.Status) $($reply.Answer.error)")
    exit 6
  }
  # No answer, a restart, the hourly limit or an agent that takes no run now: the same key is safe.
  if (-not (Pause-Until $deadline 60)) {
    [Console]::Error.WriteLine("not accepted: HTTP $($reply.Status) $($reply.Answer.error). Send it again with the same key.")
    exit 5
  }
}
$delivery = $reply.Answer.deliveryId
Write-Output "queued: run $($reply.Answer.runId) delivery $(if ($delivery) { $delivery } else { 'none' })"
if (-not $delivery) {
  # The host ended the run with no turn: a chat watch, or a routine that skips at the usage limit.
  Write-Output "ended: $($reply.Answer.status)"
  if ($reply.Answer.status -eq 'succeeded') { exit 0 }
  exit 1
}

$deadline = [DateTime]::UtcNow.AddSeconds($startSeconds)
$script:delay = 1
while ($true) {
  $reply = Request "/v1/agents/$AgentId/deliveries/$delivery" ''
  if ($reply.Status -eq 200) {
    $state = $reply.Answer.status
    if ($state -eq 'completed') {
      Write-Output "ended: completed, turn $($reply.Answer.turnId)"
      exit 0
    }
    if (@('failed', 'interrupted', 'cancelled') -contains $state) {
      [Console]::Error.WriteLine("ended: $state $($reply.Answer.error)")
      exit 1
    }
    if ($state -eq 'running' -or $reply.Answer.turnId) {
      Write-Output "started: turn $($reply.Answer.turnId)"
      exit 0
    }
  } elseif ($reply.Status -eq 404) {
    [Console]::Error.WriteLine('ended: the delivery is gone')
    exit 1
  }
  if (-not (Pause-Until $deadline 15)) {
    [Console]::Error.WriteLine('not started yet: the delivery stays in the queue')
    exit 4
  }
}
