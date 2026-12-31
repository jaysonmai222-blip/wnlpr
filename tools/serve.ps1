# Shows AEVUM on this computer only, at http://localhost:8123. Nothing is sent anywhere.
# Keep the same port: the browser keeps your records under this address.
param([int]$Port = 8123, [switch]$NoBrowser)

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.woff2' = 'font/woff2'; '.txt' = 'text/plain; charset=utf-8'
}
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  Write-Host "AEVUM could not start. It may already be open in another window: http://localhost:$Port"
  Write-Host $_.Exception.Message
  exit 1
}
Write-Host "AEVUM is open at http://localhost:$Port"
Write-Host 'Close this window to stop it.'
if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }

while ($listener.IsListening) {
  $context = $listener.GetContext()
  $response = $context.Response
  try {
    $name = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
    if ($name -eq '') { $name = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $name))
    $inside = $file.StartsWith($root.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar)
    if ($inside -and [IO.File]::Exists($file)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $type = $types[[IO.Path]::GetExtension($file).ToLower()]
      if ($type) { $response.ContentType = $type } else { $response.ContentType = 'application/octet-stream' }
      $response.Headers.Add('Cache-Control', 'no-cache')
      $response.ContentLength64 = $bytes.Length
      if ($context.Request.HttpMethod -ne 'HEAD') { $response.OutputStream.Write($bytes, 0, $bytes.Length) }
    } else { $response.StatusCode = 404 }
  } catch { Write-Host $_.Exception.Message }
  finally { try { $response.Close() } catch { } }
}
