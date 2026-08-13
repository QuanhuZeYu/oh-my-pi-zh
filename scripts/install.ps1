# OMP-ZH Coding Agent Installer for Windows
# Usage: irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1 | iex
#
# Or with options:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1))) -Source
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1))) -Binary
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1))) -Source -Ref v17.2.12-zh.1
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1))) -Source -Ref main
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/QuanhuZeYu/oh-my-pi-zh/main/scripts/install.ps1))) -Binary -Ref v17.2.12-zh.1

param(
    [switch]$Source,
    [switch]$Binary,
    [string]$Ref
)

$ErrorActionPreference = "Stop"

# Windows PowerShell 5.1 may default to TLS 1.0/1.1, which GitHub rejects.
# Newer PowerShell (6+) negotiates TLS 1.2+ by default and needs no change.
if ($PSVersionTable.PSVersion.Major -lt 6) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}

$Repo = "QuanhuZeYu/oh-my-pi-zh"
$InstallDir = if ($env:PI_INSTALL_DIR) { $env:PI_INSTALL_DIR } else { "$env:LOCALAPPDATA\omp-zh" }
$BinaryName = "omp-zh-windows-x64.exe"
$MinimumBunVersion = "1.3.14"

function Test-BunInstalled {
    try {
        $null = Get-Command bun -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Get-BunVersion {
    try {
        $versionText = (bun --version 2>$null)
        if (-not $versionText) {
            return $null
        }

        $clean = $versionText.Trim().Split("-")[0]
        return [version]$clean
    } catch {
        return $null
    }
}

function Test-BunVersion {
    param([string]$MinimumVersion)

    $currentVersion = Get-BunVersion
    if (-not $currentVersion) {
        return $false
    }

    return $currentVersion -ge [version]$MinimumVersion
}

function Assert-BunVersion {
    param([string]$MinimumVersion)

    if (-not (Test-BunVersion $MinimumVersion)) {
        $current = Get-BunVersion
        $currentText = if ($current) { $current.ToString() } else { "unknown" }
        throw "Bun $MinimumVersion or newer is required. Current version: $currentText. Upgrade Bun at https://bun.sh/docs/installation"
    }
}

function Test-GitInstalled {
    try {
        $null = Get-Command git -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Test-GitLfsInstalled {
    try {
        $null = Get-Command git-lfs -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Get-ReleaseMetadata {
    if ($Ref) {
        Write-Host "Fetching release $Ref..."
        try {
            return Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/tags/$Ref" -TimeoutSec 60
        } catch {
            throw "Release tag not found: $Ref`nFor branch/commit installs, use -Source with -Ref."
        }
    } else {
        Write-Host "Fetching latest release..."
        return Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -TimeoutSec 60
    }
}

function Select-BinaryAsset {
    param($Assets, [string]$Basename)

    # Case-sensitive name match: the release contract (and the POSIX/TS
    # installers) treats asset names as exact byte strings.
    $found = @($Assets | Where-Object { $_.name -ceq $Basename })
    if ($found.Count -ne 1) {
        throw "Release does not contain exactly one asset named $Basename (found $($found.Count))"
    }
    return $found[0]
}

function Get-AssetDigest {
    param($Asset)

    $raw = $Asset.digest
    if ($null -eq $raw -or "" -eq [string]$raw) {
        return $null
    }
    $match = [regex]::Match([string]$raw, "^sha256:([0-9a-f]{64})$")
    if (-not $match.Success) {
        throw "Release asset $($Asset.name) carries an invalid digest '$raw' (expected exactly 'sha256:<64 lowercase hex>')"
    }
    return $match.Groups[1].Value
}

function Get-ManifestChecksum {
    param($Assets, [string]$Basename)

    $sumsMatches = @($Assets | Where-Object { $_.name -ceq "SHA256SUMS.txt" })
    if ($sumsMatches.Count -ne 1) {
        throw "Release has no unique SHA256SUMS.txt asset to verify $Basename"
    }
    $manifestUrl = $sumsMatches[0].browser_download_url
    if ($null -eq $manifestUrl -or $manifestUrl -isnot [string] -or "" -eq [string]$manifestUrl) {
        throw "SHA256SUMS.txt asset has no browser_download_url"
    }

    $manifestTmp = Join-Path $InstallDir ("omp-zh-sums-" + [System.Guid]::NewGuid().ToString("N"))
    $manifest = ""
    try {
        Invoke-Download -Uri $manifestUrl -OutFile $manifestTmp -TimeoutSec 60
        $manifest = Get-Content -LiteralPath $manifestTmp -Raw
    } finally {
        if (Test-Path -LiteralPath $manifestTmp) {
            Remove-Item -LiteralPath $manifestTmp -Force -ErrorAction SilentlyContinue
        }
    }

    $linePattern = "^[0-9a-f]{64}  " + [regex]::Escape($Basename) + "$"
    # -cmatch: the manifest contract is exact lowercase hex and an exact
    # basename; a case-mismatched entry must not verify.
    $validLines = @(($manifest -split "`r?`n") | Where-Object { $_ -cmatch $linePattern })
    if ($validLines.Count -eq 1) {
        return ($validLines[0] -split "  ")[0]
    }
    if ($validLines.Count -gt 1) {
        throw "Checksum manifest lists $Basename more than once"
    }
    if ($manifest -cmatch [regex]::Escape($Basename)) {
        throw "Checksum manifest has no strictly formatted entry for $Basename (expected '<64 lowercase hex>  $Basename')"
    }
    throw "Checksum manifest has no entry for $Basename"
}

function Invoke-Download {
    param([string]$Uri, [string]$OutFile, [int]$TimeoutSec)

    # Windows PowerShell 5.1 needs -UseBasicParsing (no IE engine dependency);
    # PowerShell 6+ ignores it, so it is only passed where it matters.
    $params = @{ Uri = $Uri; OutFile = $OutFile; TimeoutSec = $TimeoutSec }
    if ($PSVersionTable.PSVersion.Major -lt 6) {
        $params["UseBasicParsing"] = $true
    }
    Invoke-WebRequest @params
}

function Publish-SafeReplace {
    param([string]$TempPath, [string]$TargetPath)

    # The temp file lives next to the target (same volume). When the target
    # exists, File.Replace atomically swaps in the verified bytes while keeping
    # the old version in a backup that is restored on any failure; when it does
    # not exist, a plain atomic move is enough. Errors never lose the previous
    # version, and cleanup never masks the original error.
    $backupPath = $null
    $backupConsumed = $false
    try {
        if (Test-Path -LiteralPath $TargetPath) {
            $backupPath = Join-Path (Split-Path -Parent $TargetPath) ("omp-zh-backup-" + [System.Guid]::NewGuid().ToString("N"))
            [System.IO.File]::Replace($TempPath, $TargetPath, $backupPath)
            $backupConsumed = $true
        } else {
            [System.IO.File]::Move($TempPath, $TargetPath)
        }
    } catch {
        if ($backupPath -and (Test-Path -LiteralPath $backupPath)) {
            try {
                Copy-Item -LiteralPath $backupPath -Destination $TargetPath -Force -ErrorAction Stop
                $backupConsumed = $true
            } catch {
                throw "Failed to install to $TargetPath and restoring the previous version also failed. Previous version kept at: $backupPath`n$_"
            }
        }
        throw
    } finally {
        if ($backupConsumed -and $backupPath -and (Test-Path -LiteralPath $backupPath)) {
            Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $TempPath) {
            Remove-Item -LiteralPath $TempPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Find-BashShell {
    # Check Git Bash first (most common on Windows)
    $gitBash = "C:\Program Files\Git\bin\bash.exe"
    if (Test-Path $gitBash) {
        return $gitBash
    }

    # Check bash.exe on PATH (Cygwin, MSYS2, WSL)
    try {
        $bashCmd = Get-Command bash.exe -ErrorAction Stop
        return $bashCmd.Source
    } catch {
        return $null
    }
}

function Configure-BashShell {
    try {
        $settingsDir = Join-Path $env:USERPROFILE ".omp-zh\agent"
        $settingsFile = Join-Path $settingsDir "settings.json"

        # Check if settings.json already has a shellPath configured
        if (Test-Path $settingsFile) {
            try {
                $existingSettings = Get-Content $settingsFile -Raw | ConvertFrom-Json
                if ($existingSettings.shellPath) {
                    Write-Host "Bash shell already configured: $($existingSettings.shellPath)" -ForegroundColor Cyan
                    return
                }
            } catch {
                # Invalid JSON, we'll overwrite it
            }
        }

        $bashPath = Find-BashShell

        if ($bashPath) {
            Write-Host "Found bash shell: $bashPath" -ForegroundColor Cyan

            # Create settings directory if needed
            if (-not (Test-Path $settingsDir)) {
                New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
            }

            # Read existing settings or create new. ConvertFrom-Json -AsHashtable
            # requires PowerShell 6+; build the hashtable manually so Windows
            # PowerShell 5.1 merges instead of clobbering existing settings.
            $settings = @{}
            if (Test-Path $settingsFile) {
                try {
                    $parsed = Get-Content $settingsFile -Raw | ConvertFrom-Json
                    foreach ($prop in $parsed.PSObject.Properties) {
                        $settings[$prop.Name] = $prop.Value
                    }
                } catch {
                    $settings = @{}
                }
            }

            # Set shellPath. Write BOM-less UTF-8: Windows PowerShell 5.1's
            # Set-Content -Encoding UTF8 emits a BOM that strict JSON
            # consumers (and this installer's own re-read) can choke on.
            $settings["shellPath"] = $bashPath
            $settingsJson = $settings | ConvertTo-Json -Depth 10
            [System.IO.File]::WriteAllText($settingsFile, $settingsJson, (New-Object System.Text.UTF8Encoding($false)))
            Write-Host "[OK] Configured shell path in $settingsFile" -ForegroundColor Green
        } else {
            Write-Host ""
            Write-Host "No bash shell found - OMP-ZH will use its built-in shell." -ForegroundColor Cyan
            Write-Host "  For shell snapshots and interactive terminals, install Git for Windows:" -ForegroundColor Cyan
            Write-Host "    https://git-scm.com/download/win" -ForegroundColor Cyan
            Write-Host "  Or set a custom path in:" -ForegroundColor Cyan
            Write-Host "    $settingsFile" -ForegroundColor Cyan
            Write-Host '    { "shellPath": "C:\\path\\to\\bash.exe" }' -ForegroundColor Cyan
        }
    } catch {
        Write-Host "[WARN] Could not configure bash shell: $_" -ForegroundColor Yellow
    }
}

function Install-Bun {
    Write-Host "Installing bun..."
    irm bun.sh/install.ps1 | iex
    # Refresh PATH
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "User") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    Assert-BunVersion $MinimumBunVersion
}

function Install-ViaBun {
    Write-Host "Installing via bun..."
    if (-not (Test-GitInstalled)) {
        throw "git is required when installing omp-zh from source"
    }

    $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("omp-zh-install-" + [System.Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null

    try {
        $repoUrl = "https://github.com/$Repo.git"
        if ($Ref) {
            # A shallow `--branch` clone only works for tags/branches; fall
            # back to a full clone plus checkout for commit refs. Native git
            # does not throw on failure, so every step is checked explicitly —
            # a silently wrong checkout would install the wrong revision.
            git clone --depth 1 --branch $Ref $repoUrl $tmpRoot | Out-Null
            $cloneOk = ($LASTEXITCODE -eq 0)
            if (-not $cloneOk) {
                git clone $repoUrl $tmpRoot | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    throw "Failed to clone $repoUrl (git clone exited with code $LASTEXITCODE)"
                }
                Push-Location $tmpRoot
                try {
                    git checkout $Ref | Out-Null
                    if ($LASTEXITCODE -ne 0) {
                        throw "Failed to checkout ref $Ref after cloning the default branch (git checkout exited with code $LASTEXITCODE). Verify the ref exists."
                    }
                } finally {
                    Pop-Location
                }
            }
        } else {
            git clone --depth 1 $repoUrl $tmpRoot | Out-Null
            if ($LASTEXITCODE -ne 0) {
                throw "Failed to clone $repoUrl (git clone exited with code $LASTEXITCODE)"
            }
        }

        # Pull LFS files
        if (Test-GitLfsInstalled) {
            Push-Location $tmpRoot
            try {
                git lfs pull | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    throw "git lfs pull failed (exit code $LASTEXITCODE)"
                }
            } finally {
                Pop-Location
            }
        }

        $packagePath = Join-Path $tmpRoot "packages\coding-agent"
        if (-not (Test-Path $packagePath)) {
            throw "Expected package at $packagePath"
        }

        Push-Location $tmpRoot
        try {
            bun install --frozen-lockfile
            if ($LASTEXITCODE -ne 0) { throw "bun install failed" }
            bun run build:native
            if ($LASTEXITCODE -ne 0) { throw "native build failed" }
            bun --cwd=packages/coding-agent run build
            if ($LASTEXITCODE -ne 0) { throw "omp-zh build failed" }
        } finally {
            Pop-Location
        }
        # Only a `.exe` build artifact is accepted. A Windows release binary is
        # never extensionless, so a missing `dist\omp-zh.exe` means the build
        # did not produce the expected artifact — publishing it unverified would
        # ship a binary that was never smoked. Fail closed instead.
        $builtBinary = Join-Path $packagePath "dist\omp-zh.exe"
        if (-not (Test-Path $builtBinary)) {
            throw "omp-zh build did not produce dist\omp-zh.exe; refusing to install an unverified build artifact"
        }
        New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
        $targetPath = Join-Path $InstallDir "omp-zh.exe"
        $tempBinary = Join-Path $InstallDir ("omp-zh-" + [System.Guid]::NewGuid().ToString("N") + ".exe")
        try {
            Copy-Item -LiteralPath $builtBinary -Destination $tempBinary -Force -ErrorAction Stop
            & $tempBinary --version
            if ($LASTEXITCODE -ne 0) {
                throw "Verification failed: the freshly built binary at $tempBinary cannot start. The previous version at $targetPath was left untouched."
            }
            Publish-SafeReplace -TempPath $tempBinary -TargetPath $targetPath
        } finally {
            if (Test-Path -LiteralPath $tempBinary) {
                Remove-Item -LiteralPath $tempBinary -Force -ErrorAction SilentlyContinue
            }
        }
    } finally {
        Remove-Item -Recurse -Force $tmpRoot -ErrorAction SilentlyContinue
    }

    Write-Host ""
    Write-Host "[OK] Installed omp-zh from source" -ForegroundColor Green

    Configure-BashShell

    Write-Host "Run 'omp-zh' to get started!"
}

function Install-Binary {
    $Release = Get-ReleaseMetadata

    $Latest = $Release.tag_name
    if (-not $Latest) {
        throw "Failed to fetch release tag"
    }
    Write-Host "Using version: $Latest"

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

    $Assets = $Release.assets
    $Asset = Select-BinaryAsset -Assets $Assets -Basename $BinaryName
    $BinaryUrl = $Asset.browser_download_url
    if ($null -eq $BinaryUrl -or $BinaryUrl -isnot [string] -or "" -eq [string]$BinaryUrl) {
        throw "Release asset $BinaryName has no browser_download_url"
    }

    # Expected hash: prefer the asset's strict `sha256:<64 hex>` digest; when
    # absent, fall back to the unique SHA256SUMS.txt manifest.
    $Expected = Get-AssetDigest -Asset $Asset
    if (-not $Expected) {
        Write-Host "No digest on release asset; verifying against SHA256SUMS.txt..."
        $Expected = Get-ManifestChecksum -Assets $Assets -Basename $BinaryName
    }

    # Download into a unique temp sibling of the target (same volume) so the
    # publish step stays atomic, verify the hash, smoke the temp binary, and
    # only then replace the previous version.
    $targetPath = Join-Path $InstallDir "omp-zh.exe"
    $tempBinary = Join-Path $InstallDir ("omp-zh-" + [System.Guid]::NewGuid().ToString("N") + ".exe")
    try {
        Write-Host "Downloading $BinaryName..."
        Invoke-Download -Uri $BinaryUrl -OutFile $tempBinary -TimeoutSec 900

        $actualHash = (Get-FileHash -LiteralPath $tempBinary -Algorithm SHA256).Hash.ToLowerInvariant()
        $expectedHash = $Expected.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw "SHA-256 mismatch for downloaded ${BinaryName}:`n  expected: $expectedHash`n  actual:   $actualHash`nThe previous version at $targetPath was left untouched."
        }

        & $tempBinary --version
        if ($LASTEXITCODE -ne 0) {
            throw "Verification failed: the downloaded binary at $tempBinary cannot start. The previous version at $targetPath was left untouched."
        }

        Publish-SafeReplace -TempPath $tempBinary -TargetPath $targetPath
    } finally {
        if (Test-Path -LiteralPath $tempBinary) {
            Remove-Item -LiteralPath $tempBinary -Force -ErrorAction SilentlyContinue
        }
    }

    Write-Host ""
    Write-Host "[OK] Installed omp-zh $Latest to $targetPath" -ForegroundColor Green

    # Add to PATH if not already there
    $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $needsRestart = $UserPath -notlike "*$InstallDir*"
    if ($needsRestart) {
        Write-Host "Adding $InstallDir to PATH..."
        [Environment]::SetEnvironmentVariable("Path", "$UserPath;$InstallDir", "User")
    }

    Configure-BashShell

    if ($needsRestart) {
        Write-Host "Restart your terminal, then run 'omp-zh' to get started!"
    } else {
        Write-Host "Run 'omp-zh' to get started!"
    }
}

# Main logic
if ($Ref -and -not $Source -and -not $Binary) {
    $Source = $true
}

if ($Source) {
    if (-not (Test-BunInstalled)) {
        Install-Bun
    }
    Assert-BunVersion $MinimumBunVersion
    Install-ViaBun
} elseif ($Binary) {
    Install-Binary
} else {
    # GitHub binaries are canonical until a fork-owned npm package is configured.
    Install-Binary
}
