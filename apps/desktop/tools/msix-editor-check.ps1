# Checks where node's writes land when packaged Clotr starts it. This is the probe half of the MSIX check
# for the Coding editors card. The switch half comes with the switches.
#
# MSIX may redirect a packaged app's writes under AppData to a private folder only that app sees. Most of
# the files Guard sets up sit outside AppData, but Cline's VS Code file is inside it. So this packs Clotr's
# own test program with Clotr's manifest (renamed, so it can't clash with a real install), registers it,
# starts it through its alias and lets it write three ways: itself, through node, and through node started
# with the breakaway flag. Each writes a new file and adds a line to a file made from outside first. Then
# this script looks, from outside the package, at the real %APPDATA% and at the package's private folder.
#
# It needs Developer Mode already on, since it registers the unpacked folder instead of a signed package.
# It never turns Developer Mode on, never asks for admin rights and never trusts a certificate. It removes
# the package, its folder in %APPDATA% and the staging copy before it ends.
#
# It runs the test program built with the feature on, so build that first:
#
#   cd apps/desktop/src-tauri
#   cargo test --no-run --features coding-editors
#   cd ..
#   powershell -NoProfile -File tools/msix-editor-check.ps1

param(
    # The `clotr` test program. Defaults to the newest one Cargo built.
    [string]$TestExe = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$packageName = "Clotr.EditorProbe"
$alias = "clotr-editor-probe.exe"
$probeTest = "coding_editors::run_guard::tests::msix_probe_writes"
$probeFolder = Join-Path $env:APPDATA "Clotr-editor-probe"
$stage = Join-Path $env:TEMP "clotr-msix-editor-check-$PID"
$cases = @("self", "node", "breakaway")

# ---------- Before anything changes ----------

$unlock = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" -ErrorAction SilentlyContinue
if ($unlock.AllowDevelopmentWithoutDevLicense -ne 1) {
    throw "Developer Mode is off. This check registers an unsigned folder, which needs it on. Nothing was changed."
}
if (Get-AppxPackage -Name $packageName) {
    throw "$packageName is already registered. Remove it with Remove-AppxPackage first."
}
foreach ($folder in @($probeFolder) + @($cases | ForEach-Object { "$probeFolder-$_" })) {
    if (Test-Path $folder) {
        throw "$folder already exists, and this check only removes what it made. Nothing was changed."
    }
}
if (-not $TestExe) {
    $targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root "src-tauri\target" }
    $TestExe = Get-ChildItem (Join-Path $targetDir "debug\deps\clotr-*.exe") -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $TestExe -or -not (Test-Path $TestExe)) {
    throw "No clotr test program. Run 'cargo test --no-run --features coding-editors' in apps/desktop/src-tauri."
}

# ---------- The package ----------

# Clotr's manifest with its name, program and alias swapped. Same capability (runFullTrust) and the same
# desktop app entry point, so Windows treats it as it would Clotr. No Start menu entry and no startup task.
function Write-ProbeManifest($to) {
    [xml]$manifest = Get-Content -Raw (Join-Path $root "msix\AppxManifest.xml")
    $ns = @{ f = "http://schemas.microsoft.com/appx/manifest/foundation/windows10" }
    $manifest.Package.Identity.Name = $packageName
    $manifest.Package.Identity.Publisher = "CN=ClotrEditorProbe"
    $manifest.Package.Properties.DisplayName = "Clotr editor probe"
    $app = $manifest.Package.Applications.Application
    $app.Id = "Probe"
    $app.Executable = "clotr-probe.exe"
    $app.VisualElements.DisplayName = "Clotr editor probe"
    $app.VisualElements.SetAttribute("AppListEntry", "none")
    $uap5 = "http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
    $manifest.Package.SetAttribute("xmlns:uap5", $uap5)
    $manifest.Package.IgnorableNamespaces = "uap rescap desktop uap5"
    $extensions = $app.Extensions
    $extensions.RemoveAll()
    $extension = $manifest.CreateElement("uap5", "Extension", $uap5)
    $extension.SetAttribute("Category", "windows.appExecutionAlias")
    $extension.SetAttribute("Executable", "clotr-probe.exe")
    $extension.SetAttribute("EntryPoint", "Windows.FullTrustApplication")
    $aliasNode = $manifest.CreateElement("uap5", "AppExecutionAlias", $uap5)
    $name = $manifest.CreateElement("uap5", "ExecutionAlias", $uap5)
    $name.SetAttribute("Alias", $alias)
    $aliasNode.AppendChild($name) | Out-Null
    $extension.AppendChild($aliasNode) | Out-Null
    $extensions.AppendChild($extension) | Out-Null
    $manifest.Save($to)
}

$results = @{}
$registered = $false
try {
    New-Item -ItemType Directory -Path "$stage\assets" -Force | Out-Null
    Copy-Item (Join-Path $root "msix\assets\*.png") "$stage\assets\"
    Copy-Item $TestExe "$stage\clotr-probe.exe"
    Write-ProbeManifest "$stage\AppxManifest.xml"

    # The files the probe changes, made from outside the package.
    New-Item -ItemType Directory -Path $probeFolder | Out-Null
    foreach ($case in $cases) { [IO.File]::WriteAllText((Join-Path $probeFolder "existing-$case.txt"), "outside`n") }

    Add-AppxPackage -Register "$stage\AppxManifest.xml"
    $registered = $true
    $family = (Get-AppxPackage -Name $packageName).PackageFamilyName
    $private = Join-Path $env:LOCALAPPDATA "Packages\$family"

    # ---------- The run ----------

    $aliasPath = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\$alias"
    $said = & $aliasPath --exact $probeTest --ignored --nocapture --test-threads=1 2>&1 | Out-String
    $probeLines = ($said -split "`r?`n") | Where-Object { $_ -like "probe:*" }

    # ---------- From outside ----------

    $copies = @(Get-ChildItem $private -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -like "*Clotr-editor-probe*" })
    foreach ($case in $cases) {
        $realNew = Join-Path $probeFolder "new-$case.txt"
        $realExisting = Get-Content -Raw (Join-Path $probeFolder "existing-$case.txt")
        $writer = if ($case -eq "self") { "self" } else { "node" }
        $results[$case] = [ordered]@{
            newFileInRealAppData = Test-Path $realNew
            lineAddedInRealAppData = $realExisting -match "(?m)^$writer$"
            newFolderInRealAppData = Test-Path (Join-Path "$probeFolder-$case" "new.txt")
            privateCopies = @($copies | Where-Object {
                    $_.Name -in @("new-$case.txt", "existing-$case.txt") -or $_.FullName -like "*Clotr-editor-probe-$case\*"
                } | ForEach-Object { $_.FullName.Substring($env:LOCALAPPDATA.Length + 1) })
        }
    }
    [ordered]@{
        windows = [Environment]::OSVersion.Version.ToString()
        packageFamily = $family
        # What the package's private folder holds, to record the real path if a copy ever lands there.
        privateFolder = @(Get-ChildItem $private -Recurse -Directory -ErrorAction SilentlyContinue |
            ForEach-Object { $_.FullName.Substring($env:LOCALAPPDATA.Length + 1) })
        probeSaid = $probeLines
        cases = $results
    } | ConvertTo-Json -Depth 5
}
finally {
    if ($registered) { Get-AppxPackage -Name $packageName | Remove-AppxPackage }
    $made = @($probeFolder) + @($cases | ForEach-Object { "$probeFolder-$_" })
    foreach ($folder in $made) { Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue }
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
    $left = @(Get-AppxPackage -Name $packageName).Count
    $foldersLeft = @($made | Where-Object { Test-Path $_ }).Count
    Write-Output "Afterwards: $left package(s) named $packageName, $foldersLeft probe folder(s) left in AppData."
}
