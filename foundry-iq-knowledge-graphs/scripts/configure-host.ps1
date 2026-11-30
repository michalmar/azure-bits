#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('reader', 'publish', 'enable-live')][string]$Action,
    [Parameter(Mandatory)][string]$SiteSettings,
    [string]$SiteDirectory,
    [string]$ClientId,
    [string]$GraphIndex,
    [string]$Image
)

$publisher = [IO.Path]::GetFullPath("$PSScriptRoot/../../.agents/skills/aca-web-publish/assets/scripts")
. "$publisher/Common.ps1"
$site = Read-PublishSettings $SiteSettings

if ($Action -eq 'reader') {
    if ($ClientId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'Supply the new single-tenant app registration client ID.' }
    Assert-PrivateStorage $site
    $app = Invoke-Arm $site.appId
    Assert-PublishIdentity $site $app
    $origin = Get-SiteOrigin $app
    if (-not $app.Contains('tags')) { throw 'Apply the Terraform app metadata before configuring the reader.' }
    $account = Invoke-AzJson -Arguments @('account', 'show', '--subscription', $site.subscriptionId)
    if ($account.user.type -ne 'user') { throw 'The demo must be configured by its approved Entra reader.' }
    $reader = Invoke-AzJson -Arguments @('ad', 'signed-in-user', 'show', '--query', 'id')
    $registration = Invoke-AzJson -Arguments @('ad', 'app', 'show', '--id', $ClientId)
    if ($registration.signInAudience -ne 'AzureADMyOrg' -or
        $registration.web.redirectUris -notcontains "$origin/oauth/entra/callback") {
        throw 'The supplied registration must be single-tenant and contain the real HTTPS callback.'
    }
    $names = @('SESSION_SECRET', 'ENTRA_CLIENT_SECRET', 'ENTRA_CLIENT_ID', 'ENTRA_TENANT_ID',
        'PUBLIC_BASE_URL', 'ALLOWED_USERS', 'AUTH_PROVIDER')
    if ($app.properties.template.containers[0].env.name -contains 'AUTH_PROVIDER') {
        throw 'Reader configuration already exists. Review it before rotating credentials.'
    }
    try {
        $credential = Invoke-AzJson -Sensitive -Arguments @('ad', 'app', 'credential', 'reset', '--id', $ClientId,
            '--append', '--display-name', 'Foundry IQ demo reader', '--years', '1', '--query', 'password')
        $secrets = @(
            @{ name = 'session'; value = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) }
            @{ name = 'oauth-client'; value = $credential }
        )
        $environment = @($app.properties.template.containers[0].env | Where-Object name -notin $names)
        $environment += @(
            @{ name = 'AUTH_PROVIDER'; value = 'entra' },
            @{ name = 'ALLOWED_USERS'; value = "entra:$reader" },
            @{ name = 'PUBLIC_BASE_URL'; value = $origin },
            @{ name = 'ENTRA_CLIENT_ID'; value = $ClientId },
            @{ name = 'ENTRA_TENANT_ID'; value = $account.tenantId },
            @{ name = 'SESSION_SECRET'; secretRef = 'session' },
            @{ name = 'ENTRA_CLIENT_SECRET'; secretRef = 'oauth-client' }
        )
        $app.properties.template.containers[0].env = $environment
        $null = Save-WebApp $site $app -Secrets $secrets
        Wait-PublishDisabled $origin
    }
    finally { $credential = $null; $secrets = $null }
    Write-Host "Reader configured at $origin; complete browser sign-in to verify access."
}
elseif ($Action -eq 'publish') {
    if (-not $SiteDirectory) { throw 'Supply the versioned assets staged with scripts/stage.py --site.' }
    $app = Invoke-Arm $site.appId
    $environment = $app.properties.template.containers[0].env
    if (-not $site.containerId.EndsWith('/site') -or
        ($environment | Where-Object name -eq 'BLOB_CONTAINER_NAME').value -ne 'site') {
        throw 'The app and publisher settings must both reference the site container.'
    }
    & "$publisher/Publish-Content.ps1" -SettingsPath $SiteSettings -Action Upload `
        -Source $SiteDirectory
}
else {
    if ($GraphIndex -notmatch '^[a-z0-9][a-z0-9_-]{1,127}$') { throw 'Supply the graph index verified by app.seed.' }
    $app = Invoke-Arm $site.appId
    $origin = Get-SiteOrigin $app
    $env = $app.properties.template.containers[0].env
    if (($env | Where-Object name -eq 'BLOB_CONTAINER_NAME').value -ne 'site' -or
        ($env | Where-Object name -eq 'AUTH_PROVIDER').value -ne 'entra' -or
        ($env | Where-Object name -eq 'UPLOAD_API_ENABLED').value -ne 'false' -or $site.publishingMayBeEnabled) {
        throw 'Complete reader setup and publishing lockdown before enabling live runs.'
    }
    if ($Image) {
        $server = $app.properties.configuration.registries[0].server
        if ($Image -cnotmatch ('^' + [regex]::Escape($server) + '/foundry-iq-demo@sha256:[a-f0-9]{64}$')) {
            throw 'Supply a digest for the demo image in the configured registry.'
        }
        $app.properties.template.containers[0].image = $Image
    }
    $app.properties.template.containers[0].env = @($env | Where-Object name -ne 'GRAPH_INDEX_NAME') +
        @(@{ name = 'GRAPH_INDEX_NAME'; value = $GraphIndex })
    $null = Save-WebApp $site $app
    Wait-PublishDisabled $origin
}
