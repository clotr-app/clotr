# Rolling Clotr out to a team (managed policy)

## Summary

This guide is for IT admins who install Clotr on managed browsers and set its rules through enterprise policy.
Detection still runs on each computer, and Clotr doesn't report prompts, findings or staff activity to the
organization. A policy only sets a floor, so a stricter choice someone already made, like *Ask before sending* where
the policy asks for *Warn*, stays.

An admin gets that floor on every managed browser and a printable page on each computer showing what's applied.
Writing a policy starts at "What you can set", and "What policy admins can read" covers what stays readable in the
organization's own management system. "Attached files" and "What the policy page shows" cover what people see, and
installing starts at "Where to put it".

## What you can set
| Setting | Type | What it does |
|---|---|---|
| `preset` | string: `"keys_never"` \| `"client_names"` \| `"clinic"` \| `"tax_office"` | A ready-made policy instead of writing out `requiredResponses`. Other settings go on top, and an explicit `requiredResponses` entry beats the preset's for that kind. |
| `orgName` | string, up to 80 characters | Shown to your people in Clotr's Settings and on the printed policy page. |
| `requiredResponses` | object: kind → `"block"` \| `"warn"` \| `"log"` | A floor for those kinds. `block` = *Ask before sending*. Kind names are the ids in `extension/engine/rules/rule-table.js` (e.g. `aws_access_key`, `github_token`, `password`, `phone_number`, `us_ssn`). |
| `watchWords` | array of strings | Watch List words or phrases of up to 4 words each, like project code names or client names. They follow the `watch_list` response, which a person may set quieter unless `requiredResponses.watch_list` sets a floor of `warn` or `block`. A word with `#` for a digit and `@` for a letter (at least 4 marks, no digits, like `EMP-#####`) is watched as a format instead of a literal phrase. Words and formats share the limit in "Your own kinds". |
| `kinds` | array of objects, up to 20 | Kinds of detail your organization names itself, like a matter number or a client name, each warned about by its name. |
| `lockSettings` | boolean | People can see but not change Clotr's settings or vault. |
| `allowPause` | boolean | `false` removes the per-site Pause. |
| `largeText` | boolean | Larger warnings for everyone. |
| `holdFiles` | boolean | Holds a file for anything Clotr finds in it, as "Attached files" explains. On once anything else is set. |

## What policy admins can read
The browser or MDM delivers the policy as written, so watch words, kinds' words and formats, and kind names stay
readable in that management source and on managed computers, whatever Clotr's own screens show. Policy admins may see
them and the management system may keep them. Clotr fingerprints literal words before matching and doesn't write them
into its settings or vault, and uses formats as configured. That isn't encryption and doesn't hide names from the
organization deploying the policy. So give kinds general names like "Client name", and leave real client names out
unless the organization has reviewed and accepted that handling.

## Ready-made presets
One word sets a whole policy, the same as pasting the block under it.

`keys_never` is for dev shops, with every credential kind set to ask, Stripe publishable keys and internal addresses
included.
```json
{ "preset": "keys_never" }
```
is the same as:
```json
{
  "requiredResponses": {
    "private_key": "block",
    "aws_access_key": "block",
    "github_token": "block",
    "stripe_secret_key": "block",
    "anthropic_key": "block",
    "openai_key": "block",
    "xai_key": "block",
    "google_api_key": "block",
    "slack_token": "block",
    "sentry_token": "block",
    "grafana_token": "block",
    "vault_token": "block",
    "replicate_token": "block",
    "linear_key": "block",
    "postman_key": "block",
    "shopify_token": "block",
    "atlassian_token": "block",
    "netlify_token": "block",
    "pulumi_token": "block",
    "databricks_token": "block",
    "gitlab_token": "block",
    "perplexity_key": "block",
    "digitalocean_token": "block",
    "huggingface_token": "block",
    "heroku_token": "block",
    "onepassword_token": "block",
    "cloudflare_origin_ca_key": "block",
    "twilio_credentials": "block",
    "crypto_secret": "block",
    "service_token": "block",
    "connection_string": "block",
    "jwt": "block",
    "internal_ip": "block",
    "internal_host": "block",
    "otp_secret": "block",
    "backup_codes": "block",
    "password": "block",
    "stripe_publishable_key": "block"
  },
  "allowPause": false,
  "holdFiles": true
}
```

`client_names` is for law, accounting and agencies. Client and matter details ask, personal-detail kinds at least
warn, and client names go in `watchWords`.
```json
{ "preset": "client_names" }
```
is the same as:
```json
{
  "requiredResponses": {
    "watch_list": "block",
    "us_ssn": "warn",
    "credit_card": "warn",
    "card_code": "warn",
    "gift_card": "warn",
    "street_address": "warn",
    "bank_account": "warn",
    "national_id": "warn",
    "medical_record": "warn",
    "public_ip": "warn",
    "medicare_id": "warn",
    "passport": "warn",
    "drivers_license": "warn",
    "photo_location": "warn",
    "id_picture": "warn",
    "insurance_id": "warn",
    "vin": "warn",
    "student_id": "warn",
    "license_plate": "warn",
    "gamer_tag": "warn",
    "date_of_birth": "warn",
    "phone_number": "warn",
    "my_name": "warn",
    "family_name": "warn",
    "employer": "warn",
    "my_id": "warn",
    "email": "warn"
  },
  "allowPause": false,
  "holdFiles": true
}
```

`clinic` makes patient and staff identifiers ask, and leaves settings unlocked so staff can add their own names to the
vault.
```json
{ "preset": "clinic" }
```
is the same as:
```json
{
  "requiredResponses": {
    "medical_record": "block",
    "medicare_id": "block",
    "insurance_id": "block",
    "us_ssn": "block",
    "date_of_birth": "block",
    "my_name": "block",
    "family_name": "block",
    "photo_location": "warn",
    "id_picture": "warn"
  },
  "largeText": true,
  "allowPause": false,
  "holdFiles": true
}
```

`tax_office`, for a tax or accounting office, makes Social Security and tax ID numbers, bank and routing numbers,
dates of birth and the office's client names always ask, with client names in `watchWords`.
```json
{ "preset": "tax_office" }
```
is the same as:
```json
{
  "requiredResponses": {
    "watch_list": "block",
    "us_ssn": "block",
    "national_id": "block",
    "bank_account": "block",
    "date_of_birth": "block"
  },
  "allowPause": false,
  "holdFiles": true
}
```

## Example policy
```json
{
  "orgName": "Acme Corp",
  "requiredResponses": { "aws_access_key": "block", "github_token": "block", "password": "block", "private_key": "block", "watch_list": "warn" },
  "watchWords": ["project falcon", "acme internal"],
  "lockSettings": true,
  "allowPause": false
}
```

## Your own kinds
Clotr treats a kind you name like one of its own. The warning says something like "Matter number is a kind your
organization added", and with Bandage's cover names on, it becomes a label like `[Matter 1]`.
```json
{
  "orgName": "Acme Law",
  "kinds": [
    { "name": "Matter number", "formats": ["MAT-######"], "near": ["matter", "file"], "response": "block", "cover": "Matter" },
    { "name": "Client name", "words": ["acme widgets", "falcon holdings"] }
  ]
}
```
Each kind has these fields.
- `name`, needed and up to 40 characters, shows in warnings, the local policy page and the optional training page.
  Keep it general (see "What policy admins can read").
- `words` are phrases of up to 4 words each, fingerprinted as that section says and kept out of the detector vault.
- `formats` use `#` for a digit and `@` for a letter, with at least 4 marks, no digits and up to 40 characters, like
  `MAT-######`.
- `near`, optional and up to 10 words, makes a format count only when one of them is within 40 characters before it,
  so `MAT-######` in a part number stays quiet.
- `response` is `block` (*Ask before sending*), `warn` or `log`, a floor like `requiredResponses`, and *Warn* if unset.
- `cover`, optional and up to 20 characters with digits and brackets dropped, is Bandage's word for the kind, and the
  name if unset.

Every team gets **500 words and 50 formats** in all, shared by `watchWords` and every kind, first come, first served,
and a word already listed counts once. A kind that runs out of room keeps its name and response but finds nothing
new. A format is one fixed shape, with no wildcards or repeats, so checking stays quick, tested against 50 hostile
formats.

Your people see "Kinds your organization added" in Settings as rows they can't change. A false-alarm report and the
optional counts in *Report a problem* say only "A kind your organization added", since a kind's name could name a
client. Kind names can't replace or loosen Clotr's own kinds.

## Attached files
Clotr reads the text, PDF and Office files people attach, on their own computer. When a file holds a kind set to *Ask
before sending*, the message waits for the person's answer, with no time limit. The question names the file, lists
what's in it with every value masked, and adds "Your organization asks Clotr to check files with these details before they
go into an AI chat. Sending is still your choice." The person can remove the file or send anyway. Most sites upload a
file once it's attached, so Clotr holds only the message, and the question says the site may already have a copy. If
a file is still being read a few seconds after send, Clotr asks whether to wait or send now, and never sends without
asking.

Once any other setting is in force, a file holds for anything Clotr finds in it, `warn`-level kinds included. With
`holdFiles` set to `false`, it holds only for `block` kinds, as with no policy. A policy with nothing else set and
`holdFiles` left out holds nothing and shows the usual file note, and the policy fingerprint changes only when
`holdFiles` itself does. The question never shows your organization's name, and nothing about the file or answer is
reported. A file Clotr can't read isn't held, and the person sees it wasn't checked. Pictures aren't held either,
since Clotr can't read words in them, and a photo's saved location or a picture named like an ID only warns.

## What the policy page shows
Clotr's Settings shows "Managed by your organization", naming it when `orgName` is set, with a **See what's applied**
button for an on-screen, printable page. It lists the organization, Clotr's version and date, the preset ("Custom" or
"$1 with organization changes" once adjusted), and each kind's name, response, cover name and word and format counts.
It also counts kinds by response, watch words and watch formats, and says when attached files are held. Watch words
themselves show only through its optional "Show watch words" control, on that computer. Its **policy fingerprint** is
a short code that matches on every computer running the exact same policy, so you can compare with a test machine
instead of reading JSON aloud. It's an unsigned self-attestation the person makes on their own computer, fine for an
insurer's checklist or your own file but not audit evidence, and never worded as "prevents", "certified" or
"compliant". Nothing on it is sent or saved, since it only reads the policy already on that computer.

## Where to put it
Clotr's extension ID is `gkgpgejhhmmhklaghdnbjbalkmpjnmab` in Chrome and Brave (both install from the Chrome Web
Store), `hbangnmofjeaieaeamlncpcfmhbclbkj` in Edge, and `clotr@billiambash` in Firefox. Use it for `<extension id>`.
- On Chrome, Edge or Brave on Windows, through Group Policy or the registry, force-install the extension, then set
  its policy under `Software\Policies\<Google\Chrome | Microsoft\Edge | BraveSoftware\Brave>\3rdparty\extensions\<extension id>\policy`.
- On macOS, use a configuration profile for Clotr's own domain in each browser, with the settings at its top level.
  Edge's and Brave's names follow Chrome's pattern, so check those two on one Mac first.
  - Chrome: `com.google.Chrome.extensions.gkgpgejhhmmhklaghdnbjbalkmpjnmab`
  - Edge: `com.microsoft.Edge.extensions.hbangnmofjeaieaeamlncpcfmhbclbkj`
  - Brave: `com.brave.Browser.extensions.gkgpgejhhmmhklaghdnbjbalkmpjnmab`
- On Linux, write a `clotr.json` in the browser's own policy folder.
  - Chrome: `/etc/opt/chrome/policies/managed/`
  - Edge: `/etc/opt/edge/policies/managed/`
  - Brave: `/etc/brave/policies/managed/`
- On Firefox, use `policies.json`.

The files for Linux and Firefox are shaped like the blocks in "Ready-made policy files". After a change, open
`chrome://policy` (or `edge://policy`, `brave://policy`) and click *Reload policies*. In Clotr's popup, Settings then
shows "Managed by your organization".

## Ready-made policy files
Each block is the "Example policy" wrapped the way that browser reads it. Replace `Acme Corp` and the credential list
with your own.

Chrome or Brave, for Linux's policy file:
```json
{
  "3rdparty": {
    "extensions": {
      "gkgpgejhhmmhklaghdnbjbalkmpjnmab": {
        "orgName": "Acme Corp",
        "requiredResponses": { "aws_access_key": "block", "github_token": "block", "password": "block", "private_key": "block", "watch_list": "warn" },
        "watchWords": ["project falcon", "acme internal"],
        "lockSettings": true,
        "allowPause": false
      }
    }
  }
}
```

Edge, the same policy, for Linux's policy file:
```json
{
  "3rdparty": {
    "extensions": {
      "hbangnmofjeaieaeamlncpcfmhbclbkj": {
        "orgName": "Acme Corp",
        "requiredResponses": { "aws_access_key": "block", "github_token": "block", "password": "block", "private_key": "block", "watch_list": "warn" },
        "watchWords": ["project falcon", "acme internal"],
        "lockSettings": true,
        "allowPause": false
      }
    }
  }
}
```

On macOS, the same settings go at the top level of Clotr's own domain, so there's no `3rdparty` part. For Chrome,
that's `com.google.Chrome.extensions.gkgpgejhhmmhklaghdnbjbalkmpjnmab`:
```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>orgName</key><string>Acme Corp</string>
  <key>requiredResponses</key>
  <dict>
    <key>aws_access_key</key><string>block</string>
    <key>github_token</key><string>block</string>
    <key>password</key><string>block</string>
    <key>private_key</key><string>block</string>
    <key>watch_list</key><string>warn</string>
  </dict>
  <key>watchWords</key>
  <array><string>project falcon</string><string>acme internal</string></array>
  <key>lockSettings</key><true/>
  <key>allowPause</key><false/>
</dict>
</plist>
```

Firefox's `policies.json`:
```json
{
  "policies": {
    "3rdparty": {
      "Extensions": {
        "clotr@billiambash": {
          "orgName": "Acme Corp",
          "requiredResponses": { "aws_access_key": "block", "github_token": "block", "password": "block", "private_key": "block", "watch_list": "warn" },
          "watchWords": ["project falcon", "acme internal"],
          "lockSettings": true,
          "allowPause": false
        }
      }
    }
  }
}
```

On Windows, this script writes the same policy into the registry for Chrome, Edge and Brave, for a local-registry
pilot only. If Group Policy or MDM owns these settings, change them there. Run it as administrator after the
force-install. It checks all three targets first and writes nothing if any policy value already exists, so it can't
silently overwrite an existing Clotr policy.
```powershell
$policy = @{
  orgName           = "Acme Corp"
  requiredResponses = @{ aws_access_key = "block"; github_token = "block"; password = "block"; private_key = "block"; watch_list = "warn" }
  watchWords        = @("project falcon", "acme internal")
  lockSettings      = $true
  allowPause        = $false
}
$targets = @{
  "Google\Chrome"       = "gkgpgejhhmmhklaghdnbjbalkmpjnmab"
  "BraveSoftware\Brave" = "gkgpgejhhmmhklaghdnbjbalkmpjnmab"
  "Microsoft\Edge"      = "hbangnmofjeaieaeamlncpcfmhbclbkj"
}
$conflicts = @()
foreach ($t in $targets.GetEnumerator()) {
  $key = "HKLM:\Software\Policies\$($t.Key)\3rdparty\extensions\$($t.Value)\policy"
  if (-not (Test-Path $key)) { continue }
  $values = @((Get-Item -Path $key -ErrorAction Stop).Property)
  $subkeys = @(Get-ChildItem -Path $key -Name -ErrorAction Stop)
  foreach ($name in $values + $subkeys) { $conflicts += "$($t.Key)\$name" }
}
if ($conflicts.Count) {
  throw ("No policy values were written. Existing Clotr policy values need an administrator's review: " + ($conflicts -join ", "))
}
foreach ($t in $targets.GetEnumerator()) {
  $key = "HKLM:\Software\Policies\$($t.Key)\3rdparty\extensions\$($t.Value)\policy"
  if (-not (Test-Path $key)) { New-Item -Path $key -Force -ErrorAction Stop | Out-Null }
  foreach ($field in $policy.Keys) {
    $value = $policy[$field]
    if ($value -is [bool]) { $value = [int]$value; $type = "DWord" }
    elseif ($value -is [string]) { $type = "String" }
    else { $value = ConvertTo-Json -InputObject $value -Depth 8 -Compress; $type = "String" }
    New-ItemProperty -Path $key -Name $field -Value $value -PropertyType $type -ErrorAction Stop | Out-Null
    Write-Host "Added: $($t.Key) Clotr policy value $field"
  }
}
```
Lists and objects (`requiredResponses`, `watchWords`, `kinds`) go in as one JSON-encoded string, the way Chrome, Edge
and Brave read a 3rd-party extension's policy from the registry, and a plain word or a yes/no goes in as its own type.
Reload policies and check Clotr's Settings. To roll back, even after a run that failed partway, remove only the exact
values printed as `Added`, leaving the policy key and unrelated values alone, then refresh policy and check that the
Clotr policy is gone.

## Every browser on one computer (a family member's PC, too)
Forcing the install puts Clotr in each browser for every account on the computer, turned on, with no *Remove*
button. Browsers on computers that aren't company-managed only force-install from their own store, so Chrome and
Brave install Clotr from the Chrome Web Store and Edge from Edge Add-ons. On Windows, in PowerShell run as
administrator:

```powershell
$cws  = "gkgpgejhhmmhklaghdnbjbalkmpjnmab;https://clients2.google.com/service/update2/crx"
$edge = "hbangnmofjeaieaeamlncpcfmhbclbkj;https://edge.microsoft.com/extensionwebstorebase/v1/crx"
foreach ($p in @{ "Google\Chrome" = $cws; "BraveSoftware\Brave" = $cws; "Microsoft\Edge" = $edge }.GetEnumerator()) {
  $key = "HKLM:\Software\Policies\$($p.Key)\ExtensionInstallForcelist"
  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
  $properties = Get-ItemProperty -Path $key
  $numbered = @($properties.PSObject.Properties | Where-Object { $_.Name -match '^\d+$' })
  $already = $numbered | Where-Object { $_.Value -eq $p.Value } | Select-Object -First 1
  if ($null -ne $already) {
    Write-Host "Already present: $($p.Key) ExtensionInstallForcelist value $($already.Name)"
    continue
  }
  $used = @($numbered | ForEach-Object { [int]$_.Name })
  $slot = 1
  while ($used -contains $slot) { $slot++ }
  New-ItemProperty -Path $key -Name "$slot" -Value $p.Value -PropertyType String | Out-Null
  Write-Host "Added: $($p.Key) ExtensionInstallForcelist value $slot"
}
```

Restart the browsers, or click *Reload policies* on `chrome://policy`. The script prints each numbered value it added,
or an identical Clotr entry already there, so note the added names for rollback.

An older copy of this script could clear the list before adding Clotr. If yours has `New-Item -Path $key -Force` with
no `Test-Path` before it, use this one, and check that your other forced extensions are still listed.

Firefox uses `policies.json`
→ `"ExtensionSettings": { "clotr@billiambash": { "installation_mode": "force_installed", "install_url": "<AMO download URL>" } }`,
where the download URL is `https://addons.mozilla.org/firefox/downloads/latest/<slug>/latest.xpi` and `<slug>` is the
last part of Clotr's Firefox Add-ons address. Add the policy above to also set larger warnings or lock the settings
(helper mode can do the same without a policy).

To roll the pilot back, remove only what it added.
- On Windows, remove only the numbered values it added, leaving the shared `ExtensionInstallForcelist` and its older
  entries alone. If Group Policy controls the list, remove them in that policy instead of the local registry.
- Remove the pilot's Clotr policy values from the same management source, and check after a refresh that it's gone.
- On macOS, remove only the settings this rollout added under Clotr's domain for each browser ("Where to put it"
  lists them), and leave the browser's other profiles alone.
- On Firefox, remove only the Clotr entries this pilot added, restart Firefox and check that the policy and extension
  state are clear.

Apps outside the browser (the ChatGPT desktop or phone apps) aren't covered by any browser extension.

## Limits
- A person with admin rights on their own computer can remove policies, since a policy only sets good defaults
  and never watches what anyone does.
- There is no admin dashboard, by design. Clotr never reports what it finds to anyone.

Since Clotr never reports anything, the only way I know your team uses it is if you tell me. Add your team to [ADOPTERS.md](https://github.com/clotr-app/clotr/blob/main/docs/project/ADOPTERS.md).
