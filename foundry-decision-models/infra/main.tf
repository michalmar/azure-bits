terraform {
  required_version = ">= 1.8"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
    azapi = {
      source  = "Azure/azapi"
      version = "~> 2.0"
    }
  }
}

provider "azurerm" {
  subscription_id = var.subscription_id
  features {}
  resource_provider_registrations = "none"
}

provider "azapi" {
  subscription_id = var.subscription_id
}

variable "subscription_id" {
  type = string
}

variable "foundry_account_id" {
  type = string
}

variable "foundry_account_name" {
  type = string
}

variable "image" {
  type    = string
  default = null
  validation {
    condition     = var.image == null ? true : can(regex("@sha256:[0-9a-f]{64}$", var.image))
    error_message = "Use an immutable ACR image digest."
  }
}

variable "decision_deployment" {
  type    = string
  default = "Decision-1.1"
}

variable "luna_deployment" {
  type    = string
  default = "gpt-6-luna"
}

locals {
  name      = "foundry-decision-models-demo"
  location  = "swedencentral"
  unique    = substr(sha256("${var.subscription_id}/${local.name}"), 0, 10)
  app_api   = "2026-03-02-preview"
  site_name = "site"
  tags      = { project = "foundry-decision-models" }
}

resource "azurerm_resource_group" "demo" {
  name     = "rg-${local.name}"
  location = local.location
  tags     = local.tags
}

resource "azurerm_virtual_network" "demo" {
  name                = "${local.name}-vnet"
  location            = local.location
  resource_group_name = azurerm_resource_group.demo.name
  address_space       = ["10.72.0.0/24"]
}

resource "azurerm_subnet" "apps" {
  name                 = "apps"
  resource_group_name  = azurerm_resource_group.demo.name
  virtual_network_name = azurerm_virtual_network.demo.name
  address_prefixes     = ["10.72.0.0/27"]
  delegation {
    name = "container-apps"
    service_delegation {
      name    = "Microsoft.App/environments"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

resource "azurerm_subnet" "endpoints" {
  name                              = "private-endpoints"
  resource_group_name               = azurerm_resource_group.demo.name
  virtual_network_name              = azurerm_virtual_network.demo.name
  address_prefixes                  = ["10.72.0.32/28"]
  private_endpoint_network_policies = "Disabled"
}

resource "azapi_resource" "storage" {
  type      = "Microsoft.Storage/storageAccounts@2023-05-01"
  name      = "decision${local.unique}"
  location  = local.location
  parent_id = azurerm_resource_group.demo.id
  body = {
    kind = "StorageV2"
    sku  = { name = "Standard_LRS" }
    properties = {
      accessTier                   = "Cool"
      publicNetworkAccess          = "Disabled"
      allowBlobPublicAccess        = false
      allowSharedKeyAccess         = false
      defaultToOAuthAuthentication = true
      supportsHttpsTrafficOnly     = true
      minimumTlsVersion            = "TLS1_2"
      networkAcls                  = { defaultAction = "Deny", bypass = "None" }
    }
  }
}

resource "azapi_resource" "site" {
  type      = "Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01"
  name      = local.site_name
  parent_id = "${azapi_resource.storage.id}/blobServices/default"
  body      = { properties = { publicAccess = "None" } }
}

resource "azurerm_private_dns_zone" "blob" {
  name                = "privatelink.blob.core.windows.net"
  resource_group_name = azurerm_resource_group.demo.name
}

resource "azurerm_private_dns_zone_virtual_network_link" "blob" {
  name                  = "${local.name}-link"
  resource_group_name   = azurerm_resource_group.demo.name
  private_dns_zone_name = azurerm_private_dns_zone.blob.name
  virtual_network_id    = azurerm_virtual_network.demo.id
  registration_enabled  = false
}

resource "azurerm_private_endpoint" "blob" {
  name                = "${local.name}-blob"
  location            = local.location
  resource_group_name = azurerm_resource_group.demo.name
  subnet_id           = azurerm_subnet.endpoints.id
  private_service_connection {
    name                           = "blob"
    private_connection_resource_id = azapi_resource.storage.id
    is_manual_connection           = false
    subresource_names              = ["blob"]
  }
  private_dns_zone_group {
    name                 = "blob"
    private_dns_zone_ids = [azurerm_private_dns_zone.blob.id]
  }
}

resource "azurerm_user_assigned_identity" "demo" {
  name                = "${local.name}-identity"
  location            = local.location
  resource_group_name = azurerm_resource_group.demo.name
}

resource "azurerm_container_registry" "demo" {
  name                = "acrdecision${local.unique}"
  location            = local.location
  resource_group_name = azurerm_resource_group.demo.name
  sku                 = "Basic"
  admin_enabled       = false
}

resource "azurerm_role_assignment" "registry" {
  scope                = azurerm_container_registry.demo.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.demo.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "site" {
  scope                = azapi_resource.site.id
  role_definition_name = "Storage Blob Data Reader"
  principal_id         = azurerm_user_assigned_identity.demo.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "foundry" {
  for_each             = toset(["Cognitive Services User", "Cognitive Services OpenAI User"])
  scope                = var.foundry_account_id
  role_definition_name = each.value
  principal_id         = azurerm_user_assigned_identity.demo.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azapi_resource" "express" {
  type                      = "Microsoft.App/managedEnvironments@${local.app_api}"
  name                      = "${local.name}-env"
  location                  = local.location
  parent_id                 = azurerm_resource_group.demo.id
  schema_validation_enabled = false
  response_export_values    = ["properties.environmentMode"]
  body = {
    properties = {
      environmentMode     = "Express"
      publicNetworkAccess = "Enabled"
      vnetConfiguration = {
        infrastructureSubnetId = azurerm_subnet.apps.id
        internal               = false
      }
    }
  }
}

resource "azapi_resource" "app" {
  count                     = var.image == null ? 0 : 1
  type                      = "Microsoft.App/containerApps@${local.app_api}"
  name                      = local.name
  location                  = local.location
  parent_id                 = azurerm_resource_group.demo.id
  schema_validation_enabled = false
  response_export_values    = ["properties.configuration.ingress.fqdn"]
  tags                      = local.tags
  body = {
    identity = {
      type                   = "UserAssigned"
      userAssignedIdentities = { (azurerm_user_assigned_identity.demo.id) = {} }
    }
    properties = {
      environmentId = azapi_resource.express.id
      configuration = {
        activeRevisionsMode = "Single"
        ingress             = { external = true, targetPort = 8000, transport = "http", allowInsecure = false }
        registries          = [{ server = azurerm_container_registry.demo.login_server, identity = azurerm_user_assigned_identity.demo.id }]
      }
      template = {
        containers = [{
          name      = "web"
          image     = var.image
          resources = { cpu = 0.25, memory = "0.5Gi" }
          env = [
            { name = "AZURE_CLIENT_ID", value = azurerm_user_assigned_identity.demo.client_id },
            { name = "STORAGE_ACCOUNT_NAME", value = azapi_resource.storage.name },
            { name = "BLOB_CONTAINER_NAME", value = local.site_name },
            { name = "AUTH_PROVIDER", value = "none" },
            { name = "UPLOAD_API_ENABLED", value = "false" },
            { name = "MAX_UPLOAD_BYTES", value = "1048576" },
            { name = "DECISION_DEMO_MODE", value = "live" },
            { name = "DECISION_ENDPOINT", value = "https://${var.foundry_account_name}.services.ai.azure.com" },
            { name = "LUNA_ENDPOINT", value = "https://${var.foundry_account_name}.openai.azure.com" },
            { name = "DECISION_DEPLOYMENT", value = var.decision_deployment },
            { name = "LUNA_DEPLOYMENT", value = var.luna_deployment },
          ]
          probes = [
            for kind in ["Startup", "Readiness", "Liveness"] : {
              type          = kind
              httpGet       = { path = "/healthz", port = 8000 }
              periodSeconds = 10
            }
          ]
        }]
        scale = {
          minReplicas = 0
          maxReplicas = 1
          rules       = [{ name = "http", http = { metadata = { concurrentRequests = "10" } } }]
        }
      }
    }
  }
  depends_on = [azurerm_role_assignment.registry, azurerm_role_assignment.site, azurerm_role_assignment.foundry]

  # The publishing tooling owns runtime authentication, temporary upload settings and image updates.
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [body]
    precondition {
      condition     = azapi_resource.express.output.properties.environmentMode == "Express"
      error_message = "Azure did not provision the environment in Express mode."
    }
  }
}

output "registry" {
  value = azurerm_container_registry.demo.name
}

output "registry_server" {
  value = azurerm_container_registry.demo.login_server
}

output "origin" {
  value = var.image == null ? null : "https://${azapi_resource.app[0].output.properties.configuration.ingress.fqdn}"
}

output "publish_settings" {
  value = var.image == null ? null : {
    subscriptionId      = var.subscription_id
    resourceGroup       = azurerm_resource_group.demo.name
    appId               = azapi_resource.app[0].id
    containerId         = azapi_resource.site.id
    identityId          = azurerm_user_assigned_identity.demo.id
    identityPrincipalId = azurerm_user_assigned_identity.demo.principal_id
    storageId           = azapi_resource.storage.id
  }
}
