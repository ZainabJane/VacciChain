# PowerShell script to test security headers on VacciChain frontend and backend
# Usage: .\scripts\test-security-headers.ps1 [-FrontendUrl <url>] [-BackendUrl <url>] [-Environment <name>]
# Default URLs: http://localhost:3000 and http://localhost:4000
#
# Verifies the production header policy (CSP, HSTS, framing, MIME sniffing,
# referrer and permissions policies) across every SPA route and the backend API.
# Exits non-zero if any required header is missing or misconfigured.
# Covers every response class served by the public edge:
#   - HTML (frontend document)
#   - API (backend JSON endpoint)
#   - Error (404 / 500 responses)
#   - Redirect (3xx responses)
#   - Health (backend /health)
#
# Also detects conflicting headers (e.g. duplicate X-Frame-Options or
# X-Content-Type-Options emitted by both the proxy and the application).
#
# Deployed environments (staging / production) are tested by passing their
# public URLs, e.g.:
#   .\scripts\test-security-headers.ps1 -Environment staging `
#       -FrontendUrl https://staging.vaccichain.example `
#       -BackendUrl https://api.staging.vaccichain.example

param(
    [string]$FrontendUrl = "http://localhost:3000",
    [string]$BackendUrl = "http://localhost:4000",
    [switch]$SkipHsts
    [string]$Environment = "local"
)

Write-Host "🔒 VacciChain Security Headers Test" -ForegroundColor Cyan
Write-Host "====================================" -ForegroundColor Cyan
Write-Host "Environment: $Environment" -ForegroundColor Cyan
Write-Host "Frontend:    $FrontendUrl"
Write-Host "Backend:     $BackendUrl"
Write-Host ""

# SPA routes that must all serve the production header policy
$SpaRoutes = @(
    "/",
    "/login",
    "/register",
    "/dashboard",
    "/vaccinations",
    "/vaccinations/new",
    "/records",
    "/verify",
    "/wallet",
    "/settings",
    "/not-found-route"
)

# Directives the production CSP must contain (wallet integrations included)
$RequiredCspDirectives = @(
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
)

# Directives that must NOT appear in the production CSP
$ForbiddenCspDirectives = @(
    "unsafe-eval",
    "unsafe-inline",
    "*"
)

# Wallet / Stellar endpoints that must be reachable from the browser
$RequiredCspHosts = @(
    "horizon.stellar.org",
    "soroban-testnet.stellar.org",
    "soroban.stellar.org"
)

$script:Failures = New-Object System.Collections.Generic.List[string]

function Add-Failure {
    param([string]$Message)
    $script:Failures.Add($Message) | Out-Null
    Write-Host "  ✗ $Message" -ForegroundColor Red
}

function Get-ResponseHeaders {
# Headers that must never be emitted more than once (proxy + app conflict)
$SingleValueHeaders = @(
    "X-Frame-Options",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "X-XSS-Protection",
    "Content-Security-Policy",
    "Permissions-Policy",
    "Strict-Transport-Security"
)

# Fetch a response without throwing on non-2xx status codes
function Get-Response {
    param(
        [string]$Url,
        [string]$Method = "Get",
        [int]$TimeoutSec = 15
    )

    try {
        $response = Invoke-WebRequest -Uri $Url -Method $Method -UseBasicParsing `
            -MaximumRedirection 0 -TimeoutSec $TimeoutSec -ErrorAction Stop
        return $response
    } catch {
        # Invoke-WebRequest throws on 3xx/4xx/5xx; the response is still available
        if ($_.Exception.Response) {
            return $_.Exception.Response
        }
        return $null
    }
}

# Normalize a header value (may be a string or a string array) into a single string
function Get-HeaderValue {
    param(
        $Response,
        [string]$HeaderName
    )

    if (-not $Response) { return $null }
    $value = $Response.Headers[$HeaderName]
    if ($null -eq $value) { return $null }
    if ($value -is [array]) { return ($value -join ", ") }
    return [string]$value
}

# Check a single header on a response; returns $true when present and matching
function Test-Header {
    param(
        $Response,
        [string]$Url,
        [string]$Method = "Head"
    )

    try {
        $response = Invoke-WebRequest -Uri $Url -Method $Method -UseBasicParsing -ErrorAction Stop
        return $response.Headers
    } catch {
        # Some servers reject HEAD on SPA routes; fall back to GET.
        if ($Method -eq "Head") {
            try {
                $response = Invoke-WebRequest -Uri $Url -Method Get -UseBasicParsing -ErrorAction Stop
                return $response.Headers
            } catch {
                return $null
            }
        }
        return $null
    if (-not $Response) {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "ERROR - Could not connect to $Url" -ForegroundColor Red
        return $false
    }

    $header = Get-HeaderValue -Response $Response -HeaderName $HeaderName

    if ($header) {
        Write-Host "✓ " -ForegroundColor Green -NoNewline
        Write-Host "${HeaderName}: $header"

        if ($ExpectedValue -and $header -match $ExpectedValue) {
            Write-Host "  → Contains expected value: $ExpectedValue" -ForegroundColor Green
            return $true
        } elseif ($ExpectedValue) {
            Write-Host "  ⚠ Expected to contain: $ExpectedValue" -ForegroundColor Yellow
            return $false
        }
        return $true
    } else {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "NOT FOUND" -ForegroundColor Red
        return $false
    }
}

function Test-Header {
    param(
        [hashtable]$Headers,
        [string]$Url,
        [string]$HeaderName,
        [string]$ExpectedValue = "",
        [string]$ExpectedExact = ""
    )

    if ($null -eq $Headers) {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "ERROR - Could not connect to $Url" -ForegroundColor Red
        Add-Failure "$Url - $HeaderName (connection error)"
        return $false
    }

    $header = $Headers[$HeaderName]
    if ($header -is [array]) { $header = $header -join ", " }

    if (-not $header) {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "NOT FOUND" -ForegroundColor Red
        Add-Failure "$Url - $HeaderName missing"
        return $false
    }

    Write-Host "✓ " -ForegroundColor Green -NoNewline
    Write-Host "${HeaderName}: $header"

    $ok = $true
    if ($ExpectedExact -and ($header -ne $ExpectedExact)) {
        Write-Host "  ⚠ Expected exactly: $ExpectedExact" -ForegroundColor Yellow
        Add-Failure "$Url - $HeaderName expected '$ExpectedExact' but got '$header'"
        $ok = $false
    }
    if ($ExpectedValue -and ($header -notmatch $ExpectedValue)) {
        Write-Host "  ⚠ Expected to match: $ExpectedValue" -ForegroundColor Yellow
        Add-Failure "$Url - $HeaderName does not match '$ExpectedValue'"
        $ok = $false
    }
    return $ok
}

function Test-CspPolicy {
    param(
        [hashtable]$Headers,
        [string]$Url
    )

    $csp = $Headers["Content-Security-Policy"]
    if ($csp -is [array]) { $csp = $csp -join ", " }

    if (-not $csp) {
        Write-Host "✗ Content-Security-Policy: NOT FOUND" -ForegroundColor Red
        Add-Failure "$Url - Content-Security-Policy missing"
        return $false
    }

    Write-Host "✓ Content-Security-Policy: $csp" -ForegroundColor Green
    $ok = $true

    foreach ($directive in $RequiredCspDirectives) {
        if ($csp -notmatch [regex]::Escape($directive)) {
            Write-Host "  ⚠ Missing CSP directive: $directive" -ForegroundColor Yellow
            Add-Failure "$Url - CSP missing directive '$directive'"
            $ok = $false
        }
    }

    foreach ($hostName in $RequiredCspHosts) {
        if ($csp -notmatch [regex]::Escape($hostName)) {
            Write-Host "  ⚠ CSP does not allow wallet host: $hostName" -ForegroundColor Yellow
            Add-Failure "$Url - CSP missing wallet host '$hostName'"
            $ok = $false
        }
    }

    foreach ($forbidden in $ForbiddenCspDirectives) {
        if ($csp -match [regex]::Escape($forbidden)) {
            Write-Host "  ⚠ CSP contains forbidden value: $forbidden" -ForegroundColor Yellow
            Add-Failure "$Url - CSP contains forbidden value '$forbidden'"
            $ok = $false
        }
    }

    return $ok
}

function Test-FrontendRoute {
    param([string]$Route)

    $url = "$FrontendUrl$Route"
    Write-Host "Testing Frontend route: $url" -ForegroundColor Blue
    Write-Host "----------------------------------------"

    $headers = Get-ResponseHeaders -Url $url
    $pass = $true

    $pass = (Test-CspPolicy -Headers $headers -Url $url) -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Frame-Options" -ExpectedExact "DENY") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Content-Type-Options" -ExpectedExact "nosniff") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Referrer-Policy" -ExpectedExact "strict-origin-when-cross-origin") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Permissions-Policy" -ExpectedValue "camera=\(\)") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Cross-Origin-Opener-Policy" -ExpectedValue "same-origin") -and $pass

    if (-not $SkipHsts) {
        $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Strict-Transport-Security" -ExpectedValue "max-age=\d+") -and $pass
    }

    Write-Host ""
    return $pass
}

function Test-BackendEndpoint {
    param([string]$Path)

    $url = "$BackendUrl$Path"
    Write-Host "Testing Backend API: $url" -ForegroundColor Blue
    Write-Host "----------------------------------------"

    $headers = Get-ResponseHeaders -Url $url
    $pass = $true

    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Frame-Options" -ExpectedExact "DENY") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Content-Type-Options" -ExpectedExact "nosniff") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Referrer-Policy" -ExpectedExact "strict-origin-when-cross-origin") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Permissions-Policy" -ExpectedValue "camera=\(\)") -and $pass
    $pass = (Test-CspPolicy -Headers $headers -Url $url) -and $pass

    if (-not $SkipHsts) {
        $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Strict-Transport-Security" -ExpectedValue "max-age=\d+") -and $pass
    }

    Write-Host ""
    return $pass
}

$frontendPass = $true
foreach ($route in $SpaRoutes) {
    $frontendPass = (Test-FrontendRoute -Route $route) -and $frontendPass
}

$backendPass = $true
foreach ($path in @("/health", "/api/health")) {
    $backendPass = (Test-BackendEndpoint -Path $path) -and $backendPass
}
# Detect conflicting/duplicated single-value headers (proxy vs application)
function Test-HeaderConflicts {
    param(
        $Response,
        [string]$Url
    )

    $conflictFree = $true
    if (-not $Response) { return $false }

    foreach ($name in $SingleValueHeaders) {
        $raw = $Response.Headers[$name]
        if ($null -eq $raw) { continue }

        $values = @()
        if ($raw -is [array]) {
            $values = $raw
        } else {
            # Some proxies fold duplicates into a single comma-separated value
            $values = @(([string]$raw) -split ",")
        }

        if ($values.Count -gt 1) {
            Write-Host "✗ " -ForegroundColor Red -NoNewline
            Write-Host "CONFLICT: ${name} emitted $($values.Count) times on $Url" -ForegroundColor Red
            Write-Host "  Values: $($values -join ' | ')" -ForegroundColor Yellow
            $conflictFree = $false
        }
    }

    if ($conflictFree) {
        Write-Host "✓ No conflicting/duplicate security headers on $Url" -ForegroundColor Green
    }
    return $conflictFree
}

# Run the full header suite against one response class
function Test-ResponseClass {
    param(
        [string]$Label,
        [string]$Url,
        [string]$Method = "Get",
        [string[]]$RequiredHeaders,
        [hashtable]$ExpectedValues = @{}
    )

    Write-Host ""
    Write-Host "Testing $Label : $Url" -ForegroundColor Blue
    Write-Host "----------------------------------------"

    $response = Get-Response -Url $Url -Method $Method
    if (-not $response) {
        Write-Host "✗ Could not reach $Url" -ForegroundColor Red
        return $false
    }

    $status = $null
    if ($response.StatusCode) { $status = [int]$response.StatusCode }
    Write-Host "Status: $status" -ForegroundColor DarkGray

    $pass = $true
    foreach ($header in $RequiredHeaders) {
        $expected = $ExpectedValues[$header]
        $pass = (Test-Header -Response $response -Url $Url -HeaderName $header -ExpectedValue $expected) -and $pass
    }

    $pass = (Test-HeaderConflicts -Response $response -Url $Url) -and $pass
    return $pass
}

$commonHeaders = @(
    "X-Frame-Options",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "X-XSS-Protection",
    "Content-Security-Policy",
    "Permissions-Policy"
)

$commonExpected = @{
    "X-Frame-Options"         = "DENY"
    "X-Content-Type-Options"  = "nosniff"
    "Referrer-Policy"         = "strict-origin-when-cross-origin"
    "X-XSS-Protection"        = "1; mode=block"
    "Content-Security-Policy" = "default-src"
}

$apiHeaders = @(
    "X-Frame-Options",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "X-XSS-Protection",
    "Content-Security-Policy"
)

$allPass = $true

# 1. HTML response (frontend document)
$allPass = (Test-ResponseClass -Label "HTML (frontend)" -Url $FrontendUrl `
    -RequiredHeaders $commonHeaders -ExpectedValues $commonExpected) -and $allPass

# 2. API response (backend JSON endpoint)
$allPass = (Test-ResponseClass -Label "API (backend)" -Url "$BackendUrl/api/v1/health" `
    -RequiredHeaders $apiHeaders -ExpectedValues $commonExpected) -and $allPass

# 3. Health response
$allPass = (Test-ResponseClass -Label "Health (backend)" -Url "$BackendUrl/health" `
    -RequiredHeaders $apiHeaders -ExpectedValues $commonExpected) -and $allPass

# 4. Error response (404 from backend and frontend)
$allPass = (Test-ResponseClass -Label "Error 404 (backend)" -Url "$BackendUrl/this-route-does-not-exist" `
    -RequiredHeaders $apiHeaders -ExpectedValues $commonExpected) -and $allPass
$allPass = (Test-ResponseClass -Label "Error 404 (frontend)" -Url "$FrontendUrl/this-route-does-not-exist" `
    -RequiredHeaders $commonHeaders -ExpectedValues $commonExpected) -and $allPass

# 5. Redirect response (3xx) - backend trailing-slash redirect
$allPass = (Test-ResponseClass -Label "Redirect (backend)" -Url "$BackendUrl/health/" `
    -RequiredHeaders $apiHeaders -ExpectedValues $commonExpected) -and $allPass

Write-Host "====================================" -ForegroundColor Cyan

# Summary
if ($frontendPass -and $backendPass -and $script:Failures.Count -eq 0) {
    Write-Host "✓ All security headers are properly configured!" -ForegroundColor Green
if ($allPass) {
    Write-Host "✓ All security headers are properly configured for $Environment!" -ForegroundColor Green
    Write-Host ""
    Write-Host "Next steps:" -ForegroundColor Blue
    Write-Host "1. Test with securityheaders.com for comprehensive analysis"
    Write-Host "2. Test with Mozilla Observatory: https://observatory.mozilla.org/"
    Write-Host "3. Verify CSP doesn't break functionality in browser console"
    Write-Host "4. Repeat against staging and production public URLs"
    exit 0
} else {
    Write-Host "✗ Some security headers are missing, misconfigured, or conflicting in $Environment" -ForegroundColor Red
    Write-Host ""
    Write-Host "Failures ($($script:Failures.Count)):" -ForegroundColor Yellow
    foreach ($failure in $script:Failures) {
        Write-Host "  - $failure" -ForegroundColor Yellow
    }
    Write-Host ""
    Write-Host "Troubleshooting:" -ForegroundColor Yellow
    Write-Host "1. Ensure Docker containers are running: docker compose up"
    Write-Host "2. Check Nginx configuration: frontend/nginx.conf"
    Write-Host "3. Check backend middleware: backend/src/middleware/securityHeaders.js"
    Write-Host "4. Reconcile proxy vs application headers (see docs/security-headers.md)"
    Write-Host "5. Restart services after configuration changes"
    exit 1
}
