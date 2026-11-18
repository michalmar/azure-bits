#requires -Version 7.4
param(
    [Parameter(Mandatory)][string]$SettingsPath,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]+\.azurecr\.io/decision-web@sha256:[a-f0-9]{64}$')][string]$Image
)
. "$PSScriptRoot/../../.agents/skills/aca-web-publish/assets/scripts/Common.ps1"

$lock = [IO.File]::Open("$([IO.Path]::GetFullPath($SettingsPath)).lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
    $settings = Read-PublishSettings $SettingsPath
    if ($settings['publishingMayBeEnabled']) { throw 'Recover publishing with Lockdown before changing the image.' }
    Assert-PrivateStorage $settings
    $app = Invoke-Arm $settings.appId
    Assert-PublishIdentity $settings $app
    $origin = Get-SiteOrigin $app
    $containers = @($app.properties.template.containers)
    if ($containers.Count -ne 1 -or $containers[0].name -ne 'web') { throw 'Expected one web container.' }
    $registry = $Image.Split('/')[0]
    if ($registry -notin @($app.properties.configuration.registries | ForEach-Object { $_.server })) {
        throw 'Use an image from the existing managed-identity registry.'
    }
    $oldImage = $containers[0].image
    if ($oldImage -eq $Image) { return }
    $containers[0].image = $Image
    try {
        $null = Save-WebApp $settings $app
        Wait-PublishDisabled $origin
    }
    catch {
        $containers[0].image = $oldImage
        $null = Save-WebApp $settings $app
        throw
    }
    Write-Output $origin
}
finally {
    $lock.Dispose()
}
