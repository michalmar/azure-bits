#requires -Version 7.4
param(
    [Parameter(Mandatory)][string]$SettingsPath,
    [Parameter(Mandatory)][guid]$ClientId,
    [Parameter(Mandatory)][guid]$TenantId,
    [Parameter(Mandatory)][guid]$ReaderObjectId,
    [securestring]$ClientSecret
)
$ErrorActionPreference = 'Stop'
$env:AZURE_CONFIG_DIR = Join-Path $HOME '.azure-365'
$env:AZD_CONFIG_DIR = Join-Path $HOME '.azd-365'
. "$PSScriptRoot/../../.agents/skills/aca-web-publish/assets/scripts/Common.ps1"

$lock = [IO.File]::Open("$([IO.Path]::GetFullPath($SettingsPath)).lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
    $settings = Read-PublishSettings $SettingsPath
    if ($settings['publishingMayBeEnabled']) { throw 'Recover publishing with Lockdown before configuring authentication.' }
    Assert-PrivateStorage $settings
    $app = Invoke-Arm $settings.appId
    $origin = Get-SiteOrigin $app
    $registration = Invoke-AzJson -Arguments @('ad', 'app', 'show', '--id', "$ClientId")
    if ($registration.signInAudience -ne 'AzureADMyOrg' -or
        $registration.web.redirectUris -notcontains "$origin/oauth/entra/callback") {
        throw 'Register the generated HTTPS callback on a dedicated single-tenant Entra application first.'
    }
    $credential = if ($ClientSecret) { ConvertFrom-SecureString $ClientSecret -AsPlainText } else {
        (Invoke-AzJson -Arguments @('ad', 'app', 'credential', 'reset', '--id', "$ClientId",
                '--append', '--display-name', 'Foundry decision demo reader', '--years', '1') -Sensitive).password
    }
    if (-not $credential) { throw 'No Entra client credential was returned.' }
    $secrets = @(
        @{ name = 'session'; value = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) }
        @{ name = 'oauth-client'; value = $credential }
    )
    $names = @('AUTH_PROVIDER', 'ALLOWED_USERS', 'PUBLIC_BASE_URL', 'ENTRA_TENANT_ID', 'ENTRA_CLIENT_ID',
        'ENTRA_CLIENT_SECRET', 'SESSION_SECRET', 'UPLOAD_API_ENABLED', 'UPLOAD_API_TOKEN_SHA256')
    $container = $app.properties.template.containers[0]
    $container.env = @($container.env | Where-Object { $_.name -notin $names }) + @(
        @{ name = 'AUTH_PROVIDER'; value = 'entra' }
        @{ name = 'ALLOWED_USERS'; value = "entra:$ReaderObjectId" }
        @{ name = 'PUBLIC_BASE_URL'; value = $origin }
        @{ name = 'ENTRA_TENANT_ID'; value = "$TenantId" }
        @{ name = 'ENTRA_CLIENT_ID'; value = "$ClientId" }
        @{ name = 'ENTRA_CLIENT_SECRET'; secretRef = 'oauth-client' }
        @{ name = 'SESSION_SECRET'; secretRef = 'session' }
        @{ name = 'UPLOAD_API_ENABLED'; value = 'false' }
    )
    $null = Save-WebApp $settings $app -Secrets $secrets
    Wait-PublishDisabled $origin
    Write-Output $origin
}
finally {
    $secrets = $null
    $credential = $null
    $lock.Dispose()
}
