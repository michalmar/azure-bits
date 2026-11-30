terraform {
  required_version = ">= 1.6"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
    azapi   = { source = "azure/azapi", version = "~> 2.0" }
  }
}

provider "azurerm" {
  features {}
  subscription_id                 = var.subscription_id
  resource_provider_registrations = "none"
}

provider "azapi" {
  subscription_id = var.subscription_id
}

variable "subscription_id" { type = string }
variable "resource_group_name" {
  type    = string
  default = "rg-foundry-iq-knowledge-graphs-demo"
}
variable "shared_hosting_group" { type = string }
variable "express_environment_name" { type = string }
variable "registry_name" { type = string }
variable "private_endpoint_subnet_id" { type = string }
variable "blob_private_dns_zone_id" { type = string }
variable "foundry_account_id" { type = string }
variable "seed_operator_object_id" { type = string }
variable "container_image" { type = string }
variable "approve_dedicated_basic" {
  type    = bool
  default = false
}
variable "search_region" {
  type    = string
  default = "westus3"
  validation {
    condition     = contains(["westus3", "westcentralus", "japaneast", "northeurope"], var.search_region)
    error_message = "Use a region that supports Microsoft-Retriever-1."
  }
}

locals {
  hosting_region = "swedencentral"
  shared_id      = "/subscriptions/${var.subscription_id}/resourceGroups/${var.shared_hosting_group}"
  suffix         = substr(sha256("${var.subscription_id}/${var.resource_group_name}"), 0, 10)
  site           = "site"
}

data "azapi_resource" "express" {
  type                   = "Microsoft.App/managedEnvironments@2026-03-02-preview"
  name                   = var.express_environment_name
  parent_id              = local.shared_id
  response_export_values = ["properties.environmentMode", "properties.vnetConfiguration.infrastructureSubnetId"]
}

data "azurerm_container_registry" "shared" {
  name                = var.registry_name
  resource_group_name = var.shared_hosting_group
}

resource "azurerm_resource_group" "demo" {
  name     = var.resource_group_name
  location = local.hosting_region
  lifecycle {
    precondition {
      condition     = var.approve_dedicated_basic
      error_message = "Explicit approval for the continuously billed Dedicated Basic service is required."
    }
  }
}

resource "azurerm_user_assigned_identity" "web" {
  name                = "foundry-iq-web"
  resource_group_name = azurerm_resource_group.demo.name
  location            = local.hosting_region
}

resource "azapi_resource" "storage" {
  type      = "Microsoft.Storage/storageAccounts@2023-05-01"
  name      = "fiq${local.suffix}"
  parent_id = azurerm_resource_group.demo.id
  location  = local.hosting_region
  body = {
    kind = "StorageV2"
    sku  = { name = "Standard_LRS" }
    properties = {
      accessTier               = "Cool"
      allowBlobPublicAccess    = false
      allowSharedKeyAccess     = false
      minimumTlsVersion        = "TLS1_2"
      publicNetworkAccess      = "Disabled"
      supportsHttpsTrafficOnly = true
      networkAcls              = { defaultAction = "Deny", bypass = "None" }
    }
  }
}

resource "azapi_resource" "container" {
  type      = "Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01"
  name      = local.site
  parent_id = "${azapi_resource.storage.id}/blobServices/default"
  body      = { properties = { publicAccess = "None" } }
}

resource "azurerm_private_endpoint" "blob" {
  name                = "foundry-iq-web-blob"
  resource_group_name = azurerm_resource_group.demo.name
  location            = local.hosting_region
  subnet_id           = var.private_endpoint_subnet_id
  private_service_connection {
    name                           = "web-to-blob"
    private_connection_resource_id = azapi_resource.storage.id
    subresource_names              = ["blob"]
    is_manual_connection           = false
  }
  private_dns_zone_group {
    name                 = "blob"
    private_dns_zone_ids = [var.blob_private_dns_zone_id]
  }
}

resource "azapi_resource" "search" {
  type                      = "Microsoft.Search/searchServices@2026-11-01"
  name                      = "fiq-graph-${local.suffix}"
  parent_id                 = azurerm_resource_group.demo.id
  location                  = var.search_region
  schema_validation_enabled = false
  body = {
    sku = { name = "basic" }
    properties = {
      disableLocalAuth    = true
      publicNetworkAccess = "Enabled"
      knowledgeRetrieval  = "standard"
      semanticSearch      = "free"
      replicaCount        = 1
      partitionCount      = 1
      hostingMode         = "default"
    }
  }
}

resource "azurerm_role_assignment" "web" {
  for_each = {
    site   = { scope = azapi_resource.container.id, role = "Storage Blob Data Reader" }
    search = { scope = azapi_resource.search.id, role = "Search Index Data Reader" }
    image  = { scope = data.azurerm_container_registry.shared.id, role = "AcrPull" }
    model  = { scope = var.foundry_account_id, role = "Cognitive Services OpenAI User" }
  }
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = azurerm_user_assigned_identity.web.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "seed" {
  for_each             = toset(["Search Service Contributor", "Search Index Data Contributor", "Search Index Data Reader"])
  scope                = azapi_resource.search.id
  role_definition_name = each.value
  principal_id         = var.seed_operator_object_id
  principal_type       = "User"
}

resource "azapi_resource" "web" {
  type                      = "Microsoft.App/containerApps@2026-03-02-preview"
  name                      = "foundry-iq-knowledge-graphs-demo"
  parent_id                 = azurerm_resource_group.demo.id
  location                  = local.hosting_region
  schema_validation_enabled = false
  response_export_values    = ["properties.configuration.ingress.fqdn"]
  tags                      = { purpose = "foundry-iq-knowledge-graphs-demo" }
  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.web.id]
  }
  body = {
    properties = {
      managedEnvironmentId = data.azapi_resource.express.id
      configuration = {
        activeRevisionsMode = "Single"
        ingress             = { external = true, targetPort = 8000, transport = "Http", allowInsecure = false }
        registries          = [{ server = data.azurerm_container_registry.shared.login_server, identity = azurerm_user_assigned_identity.web.id }]
      }
      template = {
        containers = [{
          name      = "web"
          image     = var.container_image
          resources = { cpu = 0.5, memory = "1Gi" }
          env = [
            { name = "APP_ENV", value = "production" },
            { name = "AZURE_CLIENT_ID", value = azurerm_user_assigned_identity.web.client_id },
            { name = "SEARCH_ENDPOINT", value = "https://${azapi_resource.search.name}.search.windows.net" },
            { name = "STORAGE_ACCOUNT_NAME", value = azapi_resource.storage.name },
            { name = "BLOB_CONTAINER_NAME", value = local.site },
            { name = "UPLOAD_API_ENABLED", value = "false" },
          ]
          probes = [for kind in ["Startup", "Readiness", "Liveness"] : {
            type             = kind
            httpGet          = { path = "/healthz", port = 8000 }
            periodSeconds    = 10
            failureThreshold = 30
          }]
        }]
        scale = {
          minReplicas = 0
          maxReplicas = 1
          rules       = [{ name = "http", http = { metadata = { concurrentRequests = "10" } } }]
        }
      }
    }
  }
  depends_on = [azurerm_role_assignment.web]
  lifecycle {
    # Reader secrets and relay settings are configured outside of Terraform.
    ignore_changes = [body]
    precondition {
      condition     = data.azapi_resource.express.output.properties.environmentMode == "Express"
      error_message = "The shared environment must actually be Container Apps Express."
    }
    precondition {
      condition = (
        lower(split("/subnets/", var.private_endpoint_subnet_id)[0]) ==
        lower(split("/subnets/", data.azapi_resource.express.output.properties.vnetConfiguration.infrastructureSubnetId)[0])
      )
      error_message = "The Blob private endpoint subnet must be in the Express environment VNet."
    }
    precondition {
      condition     = startswith(var.container_image, "${data.azurerm_container_registry.shared.login_server}/") && can(regex("@sha256:[0-9a-f]{64}$", var.container_image))
      error_message = "Use a reviewed image digest from the approved shared registry."
    }
  }
}

output "origin" { value = "https://${azapi_resource.web.output.properties.configuration.ingress.fqdn}" }
output "search_endpoint" { value = "https://${azapi_resource.search.name}.search.windows.net" }
output "search_id" { value = azapi_resource.search.id }
output "storage_id" { value = azapi_resource.storage.id }
output "publisher_settings" {
  value = {
    subscriptionId         = var.subscription_id
    resourceGroup          = azurerm_resource_group.demo.name
    appId                  = azapi_resource.web.id
    containerId            = azapi_resource.container.id
    storageId              = azapi_resource.storage.id
    identityId             = azurerm_user_assigned_identity.web.id
    identityPrincipalId    = azurerm_user_assigned_identity.web.principal_id
    publishingMayBeEnabled = false
  }
}
