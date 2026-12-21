# Checks that a registered Store package can set up and remove editor files.
# The made-up user home is under USERPROFILE, outside AppData, so the probe reads the real target.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$crate = Join-Path $root "src-tauri"
$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $crate "target" }
$featuresFile = Join-Path $targetDir "try\desktop-build-features.json"
$exe = Join-Path $targetDir "try\clotr.exe"
$packageFile = Join-Path $root "msix\Clotr-try.msix"
$packageName = "Clotr.EditorSwitchProbe"
$alias = "clotr-editor-switch-probe.exe"
$unlockKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock"
$stageLeaf = "clotr-msix-editor-switch-$PID"
$fixtureHomeLeaf = "Clotr-editor-switch-$PID"
$dataLeaf = "Clotr-editor-switch-data-$PID"
$stage = Join-Path $env:TEMP $stageLeaf
$fixtureHome = Join-Path $env:USERPROFILE $fixtureHomeLeaf
$data = Join-Path $env:USERPROFILE $dataLeaf
$nodeFolder = Join-Path $stage "node"
$guardOut = Join-Path $stage "guard"
$guardData = Join-Path $stage "guard-data"
$packageStage = Join-Path $stage "package"
$manifestFile = Join-Path $packageStage "AppxManifest.xml"
$registered = $false
$stageCreated = $false
$fixtureHomeCreated = $false
$dataCreated = $false
$privateCreated = $false
$processId = $null
$family = $null
$answer = $null
$environmentNames = @("CLOTR_DESKTOP_DATA", "CLOTR_EDITORS_HOME", "CLOTR_EDITORS_PATH", "CLOTR_LOCALE", "CLOTR_OPEN_MAIN", "PATH")
$environmentBefore = @{}
foreach ($name in $environmentNames) { $environmentBefore[$name] = [Environment]::GetEnvironmentVariable($name, "Process") }

function Get-FileHashes($folder, [string[]]$ExcludeRelativePaths = @()) {
    $hashes = [ordered]@{}
    if (Test-Path $folder) {
        $excludedPaths = @($ExcludeRelativePaths | ForEach-Object { $_.Replace('/', '\').TrimEnd('\') })
        # -Force so hidden and system files and folders are looked at too.
        $files = Get-ChildItem -LiteralPath $folder -File -Recurse -Force -ErrorAction Stop | Sort-Object FullName
        foreach ($file in $files) {
            $relative = $file.FullName.Substring($folder.Length).TrimStart('\')
            $excluded = $false
            foreach ($excludedPath in $excludedPaths) {
                if ([String]::Equals($relative, $excludedPath, [StringComparison]::OrdinalIgnoreCase) -or
                    $relative.StartsWith("$excludedPath\", [StringComparison]::OrdinalIgnoreCase)) {
                    $excluded = $true
                    break
                }
            }
            if ($excluded) { continue }
            try {
                $hashes[$relative] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
            }
            catch {
                throw "Could not read file '$relative': $($_.Exception.Message)"
            }
        }
    }
    return $hashes
}

function Compare-Hashes($before, $after) {
    $changes = @()
    foreach ($key in (@($before.Keys) + @($after.Keys) | Sort-Object -Unique)) {
        if (-not $before.Contains($key) -or -not $after.Contains($key) -or $before[$key] -ne $after[$key]) {
            $changes += $key
        }
    }
    return $changes
}

# Reads the JSON `npm pack --json` printed. npm runs Guard's prepack first and its lines come before the JSON, so the
# answer starts at the first line that is exactly "[". Same rule as tools/pack-json.js, which a script can't call here.
function Read-PackJson([string]$text) {
    $lines = $text -split "`n"
    $start = -1
    for ($index = 0; $index -lt $lines.Count; $index++) {
        if ($lines[$index].TrimEnd("`r") -eq "[") { $start = $index; break }
    }
    if ($start -lt 0) { throw "npm pack printed no JSON." }
    return ConvertFrom-Json (($lines[$start..($lines.Count - 1)]) -join "`n")
}

# The editor folders (.claude, .cursor) that Guard's lines name, and which of them are not under the made-up home.
function Get-EditorPathCheck([string]$text, [string]$madeUpHome) {
    $plain = $text.Replace('\\', '\')
    $paths = @([regex]::Matches($plain, '[A-Za-z]:\\(?:[^\\"''\r\n:]+\\)*?\.(?:claude|cursor)\b') | ForEach-Object { $_.Value })
    $outside = @($paths | Where-Object { -not $_.StartsWith("$madeUpHome\", [StringComparison]::OrdinalIgnoreCase) })
    return [pscustomobject]@{ Paths = $paths; Outside = $outside }
}

function Remove-OwnedFolder($Path, $ExpectedParent, $ExpectedLeaf, $Created) {
    if (-not $Created) { return }
    $fullPath = [IO.Path]::GetFullPath($Path)
    $fullParent = [IO.Path]::GetFullPath($ExpectedParent)
    $actualParent = [IO.Path]::GetDirectoryName($fullPath)
    $actualLeaf = [IO.Path]::GetFileName($fullPath)
    if (-not [String]::Equals($actualParent, $fullParent, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to remove a folder outside its expected parent: $fullPath"
    }
    if (-not [String]::Equals($actualLeaf, [string]$ExpectedLeaf, [StringComparison]::Ordinal)) {
        throw "Refusing to remove a folder with an unexpected name: $fullPath"
    }
    Remove-Item -LiteralPath $fullPath -Recurse -Force -ErrorAction Stop
}

function New-ProbeManifest($source, $destination) {
    [xml]$manifest = Get-Content -LiteralPath $source -Raw
    $manifest.Package.Identity.Name = $packageName
    $manifest.Package.Identity.Publisher = "CN=ClotrEditorSwitchProbe"
    $manifest.Package.Properties.DisplayName = "Clotr editor switch probe"
    $app = $manifest.Package.Applications.Application
    $app.Id = "EditorSwitchProbe"
    $app.Executable = "clotr.exe"
    $app.VisualElements.DisplayName = "Clotr editor switch probe"
    $app.VisualElements.SetAttribute("AppListEntry", "none")
    $uap5 = "http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
    $manifest.Package.SetAttribute("xmlns:uap5", $uap5)
    $manifest.Package.IgnorableNamespaces = "uap rescap desktop uap5"
    $extensions = $app.Extensions
    $extensions.RemoveAll()
    $extension = $manifest.CreateElement("uap5", "Extension", $uap5)
    $extension.SetAttribute("Category", "windows.appExecutionAlias")
    $extension.SetAttribute("Executable", "clotr.exe")
    $extension.SetAttribute("EntryPoint", "Windows.FullTrustApplication")
    $aliasNode = $manifest.CreateElement("uap5", "AppExecutionAlias", $uap5)
    $executionAlias = $manifest.CreateElement("uap5", "ExecutionAlias", $uap5)
    $executionAlias.SetAttribute("Alias", $alias)
    $aliasNode.AppendChild($executionAlias) | Out-Null
    $extension.AppendChild($aliasNode) | Out-Null
    $extensions.AppendChild($extension) | Out-Null
    $manifest.Save($destination)
}

function Get-WindowForProcess($pidValue) {
    $automation = [Windows.Automation.AutomationElement]
    $pidCondition = [Windows.Automation.PropertyCondition]::new($automation::ProcessIdProperty, [int]$pidValue)
    $nameCondition = [Windows.Automation.PropertyCondition]::new($automation::NameProperty, "Clotr")
    $conditions = [Windows.Automation.Condition[]]@($pidCondition, $nameCondition)
    $condition = [Windows.Automation.AndCondition]::new($conditions)
    return $automation::RootElement.FindFirst([Windows.Automation.TreeScope]::Children, $condition)
}

# Says where the check is. A stop prints the last step line before it.
function Write-Step([string]$text) { Write-Host "step: $text" }

# What an element is: its name, its control type and the patterns it supports. TryGetCurrentPattern says no
# without throwing, which GetCurrentPattern does for a pattern the element doesn't have.
function Get-ControlInfo($element) {
    $known = [ordered]@{
        Invoke = [Windows.Automation.InvokePattern]::Pattern
        Toggle = [Windows.Automation.TogglePattern]::Pattern
        ExpandCollapse = [Windows.Automation.ExpandCollapsePattern]::Pattern
        Value = [Windows.Automation.ValuePattern]::Pattern
        SelectionItem = [Windows.Automation.SelectionItemPattern]::Pattern
    }
    $supported = @()
    foreach ($key in $known.Keys) {
        $pattern = $null
        if ($element.TryGetCurrentPattern($known[$key], [ref]$pattern)) { $supported += $key }
    }
    return [pscustomobject]@{
        Element = $element
        Name = $element.Current.Name
        ControlType = $element.Current.ControlType.ProgrammaticName
        Patterns = $supported
    }
}

# Every element under the window with exactly this name, in tree order. A gone element is left out.
function Get-NamedControls($window, $name) {
    $automation = [Windows.Automation.AutomationElement]
    $condition = [Windows.Automation.PropertyCondition]::new($automation::NameProperty, $name)
    $all = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)
    $infos = @()
    for ($index = 0; $index -lt $all.Count; $index++) {
        try { $infos += Get-ControlInfo $all.Item($index) } catch { continue }
    }
    return $infos
}

# The first one in the list that supports any of the patterns. A text or a heading with the same name is passed over.
function Select-ControlByPattern($infos, [string[]]$patternNames) {
    foreach ($info in @($infos)) {
        foreach ($patternName in $patternNames) {
            if (@($info.Patterns) -contains $patternName) { return $info }
        }
    }
    return $null
}

# What was found under a name, for the message when nothing can be pressed.
function Format-ControlList($name, $infos, [string[]]$patternNames) {
    $found = @($infos)
    if (-not $found.Count) { return "No element is named '$name'." }
    $lines = foreach ($info in $found) {
        $supported = if (@($info.Patterns).Count) { @($info.Patterns) -join ", " } else { "none" }
        "  '$($info.Name)' $($info.ControlType), patterns: $supported"
    }
    return "$($found.Count) element(s) named '$name', none supports $($patternNames -join " or "):`n$($lines -join "`n")"
}

# Waits for an element with this name that also supports one of the patterns. With no patterns, any element with the name.
function Wait-Control($window, $name, $label, [string[]]$patternNames = @()) {
    $limit = [DateTime]::UtcNow.AddSeconds(30)
    $infos = @()
    do {
        $infos = @(Get-NamedControls $window $name)
        $match = if ($patternNames.Count) { Select-ControlByPattern $infos $patternNames } elseif ($infos.Count) { $infos[0] } else { $null }
        if ($null -ne $match) { return $match.Element }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $limit)
    throw "Timed out waiting for $label ($name). $(Format-ControlList $name $infos $patternNames)"
}

function Count-NamePrefix($window, $prefix) {
    $all = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    $count = 0
    for ($index = 0; $index -lt $all.Count; $index++) {
        # The card redraws while it's counted, so an element can have no name or be gone by the time it's read.
        $name = try { $all.Item($index).Current.Name } catch { $null }
        if ($name -and $name.StartsWith($prefix, [StringComparison]::Ordinal)) { $count++ }
    }
    return $count
}

function Wait-NamePrefix($window, $prefix, $previousCount) {
    $limit = [DateTime]::UtcNow.AddSeconds(90)
    do {
        if ((Count-NamePrefix $window $prefix) -gt $previousCount) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $limit)
    throw "Timed out waiting for '$prefix'."
}

function Invoke-Control($control, $label) {
    $pattern = $null
    if (-not $control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { throw "$label does not support UI Automation Invoke." }
    $pattern.Invoke()
}

function Toggle-Control($control, $label) {
    $pattern = $null
    if (-not $control.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { throw "$label does not support UI Automation Toggle." }
    $pattern.Toggle()
}

# On, Off or Indeterminate. Empty when the element is gone or has no Toggle.
function Get-ToggleState($control) {
    try {
        $pattern = $null
        if ($control.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { return [string]$pattern.Current.ToggleState }
    }
    catch { }
    return ""
}

function Open-Control($control, $label) {
    $pattern = $null
    if ($control.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $pattern.Expand()
        Start-Sleep -Milliseconds 500
        Write-Step "$label reads as $($pattern.Current.ExpandCollapseState) after Expand"
        return
    }
    Invoke-Control $control $label
}

function Press-Link($window, $name, $label) {
    Write-Step "find $label"
    $control = Wait-Control $window $name $label @("Invoke")
    Write-Step "press $label"
    Invoke-Control $control $label
}

# A button with aria-expanded offers only ExpandCollapse to UI Automation, and Expand doesn't run its click handler.
# Its accessible default action does, the way a screen reader presses it: no mouse, no keyboard.
$defaultActionSource = @'
using System;
using System.Runtime.InteropServices;
using Accessibility;

public static class DefaultAction {
    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint objectId, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object result);
    [DllImport("oleacc.dll")]
    static extern int AccessibleChildren(IAccessible parent, int start, int count, [Out] object[] children, out int obtained);

    // Presses the first push button with this exact name under the window. Returns "" or why it couldn't.
    public static string PressFirst(IntPtr hwnd, string name) { return Press(hwnd, name, true); }

    // The same for a fold-out's heading (a <summary>), which isn't a push button: the first element with this exact name.
    public static string OpenFirst(IntPtr hwnd, string name) { return Press(hwnd, name, false); }

    static string Press(IntPtr hwnd, string name, bool buttonsOnly) {
        Guid iid = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");
        object root;
        if (AccessibleObjectFromWindow(hwnd, 0xFFFFFFFC, ref iid, out root) != 0) return "no accessible object for the window";
        return Walk((IAccessible)root, name, buttonsOnly, 0) ? "" : "no element named '" + name + "' with a default action";
    }

    static bool Walk(IAccessible node, string name, bool buttonsOnly, int depth) {
        if (depth > 60) return false;
        int count;
        try { count = node.accChildCount; } catch { return false; }
        if (count <= 0) return false;
        object[] children = new object[count];
        int obtained;
        if (AccessibleChildren(node, 0, count, children, out obtained) != 0) return false;
        for (int i = 0; i < obtained; i++) {
            IAccessible child = children[i] as IAccessible;
            if (child == null) continue;
            string childName = null;
            object role = null;
            try { childName = child.get_accName(0); role = child.get_accRole(0); } catch { }
            // 0x2B is ROLE_SYSTEM_PUSHBUTTON.
            if (childName == name && (!buttonsOnly || (role is int && (int)role == 0x2B))) { child.accDoDefaultAction(0); return true; }
            if (Walk(child, name, buttonsOnly, depth + 1)) return true;
        }
        return false;
    }
}
'@

function Press-ByDefaultAction($window, $name, $label) {
    Write-Step "find $label"
    Wait-Control $window $name $label @("ExpandCollapse", "Invoke") | Out-Null
    Write-Step "press $label by its default action"
    $why = [DefaultAction]::PressFirst([IntPtr]$window.Current.NativeWindowHandle, $name)
    if ($why) { throw "Could not press $label`: $why. No switch was pressed." }
}

# A <details> fold-out reads as LeafNode too and Expand leaves it shut, so its heading is opened by its default action.
function Open-FoldOut($window, $name, $label) {
    Write-Step "find $label"
    Wait-Control $window $name $label | Out-Null
    Write-Step "open $label by its default action"
    $why = [DefaultAction]::OpenFirst([IntPtr]$window.Current.NativeWindowHandle, $name)
    if ($why) { throw "Could not open $label`: $why. No switch was pressed." }
}

function Open-Section($window, $name, $label) {
    Write-Step "find $label"
    $control = Wait-Control $window $name $label @("ExpandCollapse", "Invoke")
    Write-Step "open $label"
    Open-Control $control $label
}

# The switch's state changes only after Guard's run ends and the card draws again, so it is read on a switch found again.
function Wait-SwitchState($window, $switchName, $label, $expected) {
    $limit = [DateTime]::UtcNow.AddSeconds(15)
    $last = "no switch with a Toggle found"
    do {
        $match = Select-ControlByPattern (Get-NamedControls $window $switchName) @("Toggle")
        if ($null -ne $match) {
            $last = Get-ToggleState $match.Element
            if ($last -eq $expected) { return }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $limit)
    throw "$label's switch did not read $expected after Done. It reads: $last."
}

function Set-Switch($window, [string]$name, [bool]$on) {
    $switchName = "Clotr Guard in $name"
    $donePrefix = if ($on) { "Done. Guard changed" } else { "Done. Guard took its part out" }
    $expected = if ($on) { "On" } else { "Off" }
    $word = if ($on) { "on" } else { "off" }
    Write-Step "find $name's switch"
    $switch = Wait-Control $window $switchName "$name's switch" @("Toggle")
    $doneBefore = Count-NamePrefix $window $donePrefix
    Write-Step "turn $name $word with Toggle"
    Toggle-Control $switch $switchName
    Write-Step "wait for the '$donePrefix' line for $name"
    Wait-NamePrefix $window $donePrefix $doneBefore
    Write-Step "check $name's switch reads $expected, found again"
    Wait-SwitchState $window $switchName $name $expected
}

# Every name and value the window shows, one per line.
function Get-WindowText($window) {
    $all = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    $lines = for ($index = 0; $index -lt $all.Count; $index++) {
        $item = $all.Item($index)
        $item.Current.Name
        $pattern = $null
        if ($item.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { $pattern.Current.Value }
    }
    return (@($lines) -join "`n")
}

# The card's words from the first "What this changes" on, so a stop says what the preview showed instead.
function Get-PreviewText($window) {
    $text = Get-WindowText $window
    $at = $text.IndexOf("What this changes", [StringComparison]::Ordinal)
    if ($at -lt 0) { return "(no What this changes on the page)" }
    $lines = @($text.Substring($at) -split "`n" | Where-Object { $_.Trim() } | Select-Object -First 12)
    return ($lines -join " | ")
}

# Runs Guard's dry run the way the app does (its Node, its Guard, the made-up home, the app's six environment names)
# and says how it went, so a preview that says Guard didn't answer can be traced. A dry run writes nothing.
function Get-GuardDryRunReport($tool) {
    $guardScript = Join-Path $nodeFolder "node_modules\clotr-guard\bin\clotr-guard.js"
    if (-not (Test-Path -LiteralPath $guardScript)) { return "no Guard at $guardScript" }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = Join-Path $nodeFolder "node.exe"
    $start.Arguments = "`"$guardScript`" setup $tool --mcp --dry-run --json"
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.EnvironmentVariables.Clear()
    $start.EnvironmentVariables["SystemRoot"] = $env:SystemRoot
    $start.EnvironmentVariables["TEMP"] = $env:TEMP
    $start.EnvironmentVariables["USERPROFILE"] = $fixtureHome
    $start.EnvironmentVariables["APPDATA"] = Join-Path $fixtureHome "AppData\Roaming"
    $start.EnvironmentVariables["LOCALAPPDATA"] = Join-Path $fixtureHome "AppData\Local"
    $start.EnvironmentVariables["PATH"] = $nodeFolder
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $child = [Diagnostics.Process]::Start($start)
    $stdout = $child.StandardOutput.ReadToEndAsync()
    $stderr = $child.StandardError.ReadToEndAsync()
    if (-not $child.WaitForExit(20000)) { $child.Kill(); return "Guard's dry run for $tool didn't end in 20 s" }
    $out = $stdout.Result
    $parsed = "no"
    try { $answer = $out | ConvertFrom-Json; $parsed = "yes, hooks file: $([bool]$answer.hooks.file), mcp file: $([bool]$answer.mcp.file), error: $($answer.error)" } catch { }
    $err = ($stderr.Result -replace "\s+", " ").Trim()
    if ($err.Length -gt 400) { $err = $err.Substring(0, 400) }
    return "Guard's dry run for $tool by hand: exit $($child.ExitCode) in $($clock.ElapsedMilliseconds) ms, $($out.Length) characters out, JSON read: $parsed, error output: '$err'"
}

# Before any switch: shows "What this changes" (Guard's dry run, nothing written) and reads the file paths Guard's
# lines name. Every one must sit under the made-up home. If none show, or one is elsewhere, stop.
function Assert-CardOnMadeUpHome($window) {
    # "What this changes" is a button that opens its row. It offers only ExpandCollapse, and Expand doesn't press it.
    Press-ByDefaultAction $window "What this changes" "the What this changes button"
    # Guard's exact lines only show when its dry run answered with lines; otherwise say what the card showed.
    try { Open-FoldOut $window "Guard's exact lines" "Guard's exact lines" }
    catch {
        $stopped = $_.Exception.Message
        Write-Step "trace the preview: run Guard's dry run by hand"
        $traced = try { Get-GuardDryRunReport "claude" } catch { "the trace itself failed: $($_.Exception.Message)" }
        throw "$stopped The preview showed: $(Get-PreviewText $window). $traced. No switch was pressed."
    }
    Write-Step "read the editor folders Guard's lines name"
    $limit = [DateTime]::UtcNow.AddSeconds(30)
    do {
        $check = Get-EditorPathCheck (Get-WindowText $window) $fixtureHome
        if ($check.Paths.Count) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $limit)
    if (-not $check.Paths.Count) { throw "Could not prove the card is on the made-up home: Guard's lines named no editor folder. No switch was pressed." }
    if ($check.Outside.Count) { throw "The card is not on the made-up home. It names $($check.Outside -join ', '). No switch was pressed." }
    Write-Step "Guard's lines name $(@($check.Paths | Select-Object -Unique) -join ', ')"
}

function Invoke-Hook($hook, $prompt) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $hook.command
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    # Quoted the way Node quotes a spawn's arguments on Windows, as an editor runs the hook: only an empty argument or
    # one with a space, tab or quote. cmd.exe doesn't read a quoted "set" as its own command.
    $quotedArguments = foreach ($argument in $hook.args) {
        $value = [string]$argument
        if ($value -ne "" -and $value -notmatch '[ \t"]') { $value; continue }
        $value = $value -replace '(\\*)"', '$1$1\"'
        $value = $value -replace '(\\+)$', '$1$1'
        '"' + $value + '"'
    }
    $start.Arguments = $quotedArguments -join " "
    $start.EnvironmentVariables["USERPROFILE"] = $fixtureHome
    $start.EnvironmentVariables["APPDATA"] = Join-Path $fixtureHome "AppData\Roaming"
    $start.EnvironmentVariables["LOCALAPPDATA"] = Join-Path $fixtureHome "AppData\Local"
    $start.EnvironmentVariables["CLOTR_GUARD_DATA_DIR"] = $guardData
    $child = [Diagnostics.Process]::new()
    $child.StartInfo = $start
    if (-not $child.Start()) { throw "Guard's hook did not start." }
    $stdout = $child.StandardOutput.ReadToEndAsync()
    $stderr = $child.StandardError.ReadToEndAsync()
    $child.StandardInput.Write(($prompt | ConvertTo-Json -Compress))
    $child.StandardInput.Close()
    if (-not $child.WaitForExit(30000)) {
        $child.Kill()
        throw "Guard's hook did not answer within 30 seconds."
    }
    return [pscustomobject]@{ ExitCode = $child.ExitCode; Stdout = $stdout.Result; Stderr = $stderr.Result }
}

try {
    Write-Step "read the build's feature record and check the machine"
    $features = Get-Content -LiteralPath $featuresFile -Raw | ConvertFrom-Json
    # Only a build with dk-test-app reads the made-up home. Without it the app reads, and this check would switch, the real files.
    if ($features.codingEditors -ne $true) { throw "The try build was not made with coding-editors. Build it with dk-test-app and coding-editors, then package it. Nothing was changed." }
    if ($features.dkTestApp -ne $true) { throw "The try build was not made with dk-test-app, so the app would read this PC's real editor files. Build it with dk-test-app and coding-editors, then package it. Nothing was changed." }
    if (-not (Test-Path $exe) -or -not (Test-Path $packageFile)) { throw "Build and pack the try MSIX with coding-editors first." }
    $unlock = Get-ItemProperty $unlockKey -ErrorAction SilentlyContinue
    if ($unlock.AllowDevelopmentWithoutDevLicense -ne 1) { throw "Developer Mode is off. This check registers an unsigned folder and needs it on. Nothing was changed." }
    if (Get-AppxPackage -Name $packageName) { throw "$packageName is already registered. Remove it before this check." }
    if ((Test-Path $stage) -or (Test-Path $fixtureHome) -or (Test-Path $data)) { throw "A probe folder already exists. This check only removes folders it creates." }

    Write-Step "load UI Automation and make the probe folders"
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Add-Type -ReferencedAssemblies Accessibility -TypeDefinition $defaultActionSource
    New-Item -ItemType Directory -Path $stage -ErrorAction Stop | Out-Null
    $stageCreated = $true
    New-Item -ItemType Directory -Path $fixtureHome -ErrorAction Stop | Out-Null
    $fixtureHomeCreated = $true
    New-Item -ItemType Directory -Path $data -ErrorAction Stop | Out-Null
    $dataCreated = $true
    New-Item -ItemType Directory -Path $nodeFolder, $guardOut, $guardData, $packageStage -Force | Out-Null
    Write-Step "find makeappx and unpack the try package"
    $makeappx = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (-not $makeappx) { throw "makeappx.exe not found. Install the Windows SDK app packaging tools." }
    & $makeappx unpack /p $packageFile /d $packageStage /o | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "MakeAppx could not unpack $packageFile." }
    Write-Step "write the probe manifest"
    New-ProbeManifest $manifestFile (Join-Path $stage "AppxManifest-probe.xml")
    Move-Item -LiteralPath (Join-Path $stage "AppxManifest-probe.xml") -Destination $manifestFile -Force

    Write-Step "copy node and write the made-up editor files"
    $node = Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
    Copy-Item -LiteralPath $node.Source -Destination (Join-Path $nodeFolder "node.exe")
    Set-Content -LiteralPath (Join-Path $nodeFolder "claude.cmd") -Value "@echo off" -Encoding Ascii
    Set-Content -LiteralPath (Join-Path $nodeFolder "cursor.cmd") -Value "@echo off" -Encoding Ascii
    New-Item -ItemType Directory -Path (Join-Path $fixtureHome ".claude"), (Join-Path $fixtureHome ".cursor"), (Join-Path $fixtureHome "AppData\Local\Programs\cursor") -Force | Out-Null
    # Written byte for byte: Set-Content adds a CR LF after the text's own last line, and Guard won't rewrite a settings
    # file it can't write back the same way (settings-not-round-trip).
    $ascii = [Text.Encoding]::ASCII
    [IO.File]::WriteAllText((Join-Path $fixtureHome ".claude\settings.json"), "{`n  `"theme`": `"dark`"`n}`n", $ascii)
    [IO.File]::WriteAllText((Join-Path $fixtureHome ".claude.json"), "{`n  `"numStartups`": 3`n}`n", $ascii)
    [IO.File]::WriteAllText((Join-Path $fixtureHome ".cursor\hooks.json"), "{`n  `"version`": 1,`n  `"hooks`": {}`n}`n", $ascii)
    [IO.File]::WriteAllText((Join-Path $fixtureHome ".cursor\mcp.json"), "{`n  `"mcpServers`": {}`n}`n", $ascii)
    Set-Content -LiteralPath (Join-Path $fixtureHome "AppData\Local\Programs\cursor\Cursor.exe") -Value "fixture" -Encoding Ascii
    Set-Content -LiteralPath (Join-Path $data "store.json") -Value '{"language":"en"}' -Encoding Ascii

    Write-Step "pack Guard with npm"
    Push-Location (Join-Path $root "..\guard")
    try {
        $packed = (& npm pack --json --pack-destination $guardOut | Out-String)
        if ($LASTEXITCODE -ne 0) { throw "npm pack could not make the Guard fixture." }
        $tarballName = @(Read-PackJson $packed)[0].filename
    }
    finally { Pop-Location }
    $guardTarball = Join-Path $guardOut $tarballName
    $guardParent = Join-Path $nodeFolder "node_modules"
    # Git's own tar can come first on PATH and reads C: as a host name, so the one Windows ships is called by its path.
    $tar = Join-Path $env:SystemRoot "System32\tar.exe"
    if (-not (Test-Path -LiteralPath $tar)) { throw "Windows' tar.exe was not found at $tar. This check needs it to unpack the Guard fixture." }
    Write-Step "unpack Guard with $tar"
    New-Item -ItemType Directory -Path $guardParent -Force | Out-Null
    & $tar -xzf $guardTarball -C $guardParent
    if ($LASTEXITCODE -ne 0) { throw "tar could not unpack the Guard fixture." }
    Write-Step "check the packed Guard's version and put it in place"
    $packedGuard = Join-Path $guardParent "package"
    $guardVersion = (Get-Content -LiteralPath (Join-Path $packedGuard "package.json") -Raw | ConvertFrom-Json).version
    $expectedGuardVersion = (Get-Content -LiteralPath (Join-Path $root "..\guard\package.json") -Raw | ConvertFrom-Json).version
    if ($guardVersion -ne $expectedGuardVersion) { throw "The packed Guard is $guardVersion; this check expects the tree's $expectedGuardVersion." }
    Move-Item -LiteralPath $packedGuard -Destination (Join-Path $guardParent "clotr-guard")

    Write-Step "hash the made-up home before any switch"
    $before = Get-FileHashes $fixtureHome
    $privateBefore = @{}
    $packagesRoot = Join-Path $env:LOCALAPPDATA "Packages"
    $existingPrivate = @(Get-ChildItem -LiteralPath $packagesRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name.StartsWith("$packageName`_", [StringComparison]::Ordinal) })
    if ($existingPrivate.Count) { throw "A package private folder already exists. This check only removes folders it creates." }
    Write-Step "register the probe package"
    Add-AppxPackage -Register $manifestFile
    $registered = $true
    Write-Step "read the registered package and its alias"
    $package = Get-AppxPackage -Name $packageName
    $family = $package.PackageFamilyName
    if (-not $family.StartsWith("$packageName`_", [StringComparison]::Ordinal)) { throw "The registered package has an unexpected family name: $family." }
    $private = Join-Path $packagesRoot $family
    # Windows locks SystemAppData and owns Settings\settings.dat and its two log files while the app runs.
    $privateHashExclusions = @("SystemAppData", "Settings\settings.dat", "Settings\settings.dat.LOG1", "Settings\settings.dat.LOG2")
    if (Test-Path $private) { $privateCreated = $true }
    $aliasPath = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\$alias"
    if (-not (Test-Path $aliasPath)) { throw "Windows did not register the app execution alias at $aliasPath." }
    $privateBefore = Get-FileHashes $private $privateHashExclusions

    Write-Step "set the made-up environment for Clotr"
    $existingClotr = @(Get-Process -Name clotr -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    $env:CLOTR_DESKTOP_DATA = $data
    $env:CLOTR_EDITORS_HOME = $fixtureHome
    $env:CLOTR_EDITORS_PATH = $nodeFolder
    $env:CLOTR_LOCALE = "en-US"
    $env:CLOTR_OPEN_MAIN = "1"
    $env:PATH = "$nodeFolder;$env:SystemRoot\System32"
    Write-Step "start Clotr through the alias"
    $launched = Start-Process -FilePath $aliasPath -PassThru
    $processId = $launched.Id
    Write-Step "wait for Clotr's window"
    $launchLimit = [DateTime]::UtcNow.AddSeconds(60)
    $window = $null
    while ([DateTime]::UtcNow -lt $launchLimit -and $null -eq $window) {
        $candidates = @(Get-Process -Name clotr -ErrorAction SilentlyContinue | Where-Object { $_.Id -notin $existingClotr })
        foreach ($candidate in $candidates) {
            $window = Get-WindowForProcess $candidate.Id
            if ($null -ne $window) { $processId = $candidate.Id; break }
        }
        if ($null -eq $window) { Start-Sleep -Milliseconds 250 }
    }
    if ($null -eq $window) { throw "Clotr did not open its packaged window through the alias." }
    if (Test-Path $private) { $privateCreated = $true }
    else { throw "The package did not create its private folder." }

    Press-Link $window "Protection" "the Protection page link"
    Write-Step "wait for Claude Code's switch to show"
    [void](Wait-Control $window "Clotr Guard in Claude Code" "Claude Code's switch" @("Toggle"))
    Write-Step "wait for Cursor's switch to show"
    [void](Wait-Control $window "Clotr Guard in Cursor" "Cursor's switch" @("Toggle"))
    Assert-CardOnMadeUpHome $window
    Write-Step "hash the package's private folder before the first switch"
    $privateBefore = Get-FileHashes $private $privateHashExclusions
    foreach ($name in @("Claude Code", "Cursor")) {
        Set-Switch $window $name $true
    }

    Write-Step "run Guard's hook on a made-up key"
    $settingsPath = Join-Path $fixtureHome ".claude\settings.json"
    $settings = Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
    $hook = $settings.hooks.UserPromptSubmit[0].hooks[0]
    if ($null -eq $hook) { throw "The outside read did not find Claude Code's Guard hook in $settingsPath." }
    $hookAnswer = Invoke-Hook $hook ([ordered]@{
        hook_event_name = "UserPromptSubmit"
        session_id = "msix-editor-switch"
        cwd = $fixtureHome
        prompt = "my key is AKIA4HPQ7XZ2R6TWLJ3N"
    })
    if ($hookAnswer.Stdout -notmatch '"decision"\s*:\s*"block"') { throw "The installed Guard hook did not block the made-up key: $($hookAnswer.Stdout) $($hookAnswer.Stderr)" }
    if (-not (Test-Path (Join-Path $fixtureHome ".claude.json"))) { throw "The outside read did not find Claude Code's MCP settings." }
    if (-not (Test-Path (Join-Path $fixtureHome ".cursor\mcp.json"))) { throw "The outside read did not find Cursor's MCP settings." }

    Write-Step "compare the package's private folder after the switches"
    $privateAfterOn = Get-FileHashes $private $privateHashExclusions
    $privateChanges = @(Compare-Hashes $privateBefore $privateAfterOn)
    if ($privateChanges.Count) { throw "Switching on added or changed files under the package: $($privateChanges -join ', ')" }

    foreach ($name in @("Claude Code", "Cursor")) {
        Set-Switch $window $name $false
    }
    Write-Step "compare the made-up home with how it started"
    $after = Get-FileHashes $fixtureHome
    $fixtureHomeChanges = @(Compare-Hashes $before $after)
    if ($fixtureHomeChanges.Count) { throw "Switching off did not restore the fixture byte for byte: $($fixtureHomeChanges -join ', ')" }

    $answer = [ordered]@{
        windows = [Environment]::OSVersion.Version.ToString()
        packageFamily = $family
        packageAlias = $aliasPath
        guardVersion = $guardVersion
        outsideRead = $settingsPath
        hookBlockedMadeUpKey = $true
        privatePackageChanges = $privateChanges
        filesRestoredAfterOff = $true
    }
}
finally {
    $removeError = $null
    try {
        Write-Step "clean up: stop Clotr and remove the package"
        if ($processId) {
            Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
            $stopLimit = [DateTime]::UtcNow.AddSeconds(10)
            while ([DateTime]::UtcNow -lt $stopLimit -and (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
                Start-Sleep -Milliseconds 100
            }
        }
        if ($registered) { Get-AppxPackage -Name $packageName | Remove-AppxPackage }
    }
    catch { $removeError = $_.Exception.Message }
    finally {
        Write-Step "clean up: remove the folders this check made"
        foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name, $environmentBefore[$name], "Process") }
        try {
            # Windows usually removes the package's private folder itself when the package is removed.
            if ($privateCreated -and -not (Get-AppxPackage -Name $packageName) -and (Test-Path -LiteralPath $private)) {
                Remove-OwnedFolder $private $packagesRoot $family $privateCreated
            }
        }
        catch { if (-not $removeError) { $removeError = $_.Exception.Message } }
        try { Remove-OwnedFolder $fixtureHome $env:USERPROFILE $fixtureHomeLeaf $fixtureHomeCreated }
        catch { if (-not $removeError) { $removeError = $_.Exception.Message } }
        try { Remove-OwnedFolder $data $env:USERPROFILE $dataLeaf $dataCreated }
        catch { if (-not $removeError) { $removeError = $_.Exception.Message } }
        try { Remove-OwnedFolder $stage $env:TEMP $stageLeaf $stageCreated }
        catch { if (-not $removeError) { $removeError = $_.Exception.Message } }
    }
    $left = @(Get-AppxPackage -Name $packageName).Count
    if ($answer) {
        $answer.cleanup = [ordered]@{
            registeredPackagesLeft = $left
            madeUpHomeRemoved = -not (Test-Path $fixtureHome)
            dataFolderRemoved = -not (Test-Path $data)
            stagingFolderRemoved = -not (Test-Path $stage)
            removeError = $removeError
        }
    }
}

if ($answer.cleanup.registeredPackagesLeft -ne 0 -or -not $answer.cleanup.madeUpHomeRemoved -or -not $answer.cleanup.dataFolderRemoved -or -not $answer.cleanup.stagingFolderRemoved -or $answer.cleanup.removeError) {
    throw "The MSIX switch check did not clean up its package and fixture folders: $($answer.cleanup | ConvertTo-Json -Compress)"
}
$answer | ConvertTo-Json -Depth 5
