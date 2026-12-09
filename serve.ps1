# Serves this folder over HTTP so the dashboard's Google Sheets fetches work.
# (Opening index.html directly via file:// blocks the fetch() calls in most browsers.)
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8731]
# Then open http://localhost:8731/ in a browser.

param(
  [int]$Port = 8731
)

$root = $PSScriptRoot
$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()
Write-Host "Serving '$root' at $prefix (Ctrl+C to stop)"

$mimeTypes = @{
  '.html' = 'text/html'; '.js' = 'application/javascript'; '.css' = 'text/css'
  '.json' = 'application/json'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'
  '.ico'  = 'image/x-icon'
}

try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $request = $context.Request
    $response = $context.Response
    try {
      $path = $request.Url.AbsolutePath
      if ($path -eq '/') { $path = '/index.html' }
      $filePath = Join-Path $root ($path.TrimStart('/'))
      if (Test-Path $filePath -PathType Leaf) {
        $ext = [System.IO.Path]::GetExtension($filePath)
        $contentType = $mimeTypes[$ext]
        if (-not $contentType) { $contentType = 'application/octet-stream' }
        $bytes = [System.IO.File]::ReadAllBytes($filePath)
        $response.ContentType = $contentType
        $response.ContentLength64 = $bytes.Length
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $response.StatusCode = 404
        $msg = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $path")
        $response.OutputStream.Write($msg, 0, $msg.Length)
      }
    } finally {
      $response.OutputStream.Close()
    }
  }
} finally {
  $listener.Stop()
}
