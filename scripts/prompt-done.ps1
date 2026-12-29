# Read-only shortcut for the Windows command hook. On any uncertainty the
# caller forwards the original input to the independent Node fallback.
param([string]$Json)
$ErrorActionPreference = 'Stop'
$doc = [System.Text.Json.JsonDocument]::Parse($Json)
try {
    $root = $doc.RootElement.GetProperty('cwd').GetString()
    $session = $doc.RootElement.GetProperty('session_id').GetString()
    $turn = $doc.RootElement.GetProperty('turn_id').GetString()
    if (![IO.Path]::IsPathFullyQualified($root) -or
        $session -cnotmatch '\A[A-Za-z0-9_-]{1,128}\z' -or
        $turn -cnotmatch '\A[A-Za-z0-9_-]{1,128}\z') { return $false }

    # Match promptMarker() in lib/prompt-guard.mjs. Both IDs are ASCII.
    $key = [Text.Encoding]::ASCII.GetBytes('["' + $session + '","' + $turn + '"]')
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($key)).ToLowerInvariant()
    foreach ($part in '.siloroot', 'state', 'trail') {
        $root = [IO.Path]::Combine($root, $part)
        if ([IO.File]::GetAttributes($root) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    }
    $file = [IO.FileInfo]::new([IO.Path]::Combine($root, "prompt-$hash.done"))
    if (!$file.Exists -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $file.Length -notin 2,9) { return $false }
    return [IO.File]::ReadAllText($file.FullName) -cin 'ok','recovered'
} finally {
    $doc.Dispose()
}
