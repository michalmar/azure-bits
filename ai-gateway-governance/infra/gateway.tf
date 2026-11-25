variable "gateway_name" {
  type        = string
  default     = "aigw-bits-swe-1124"
  description = "Dedicated, Terraform-owned AI Gateway; the earlier shared gateway is not imported."
}

variable "gateway_resource_group_name" {
  type        = string
  default     = "rg-ai"
  description = "Existing resource group in which the dedicated gateway is created."
}

locals {
  gateway_parent_id = "/subscriptions/${var.subscription_id}/resourceGroups/${var.gateway_resource_group_name}"
  gateway_models = {
    gpt-6-1-sol = "gpt-6.1-sol"
    gpt-6-luna  = "gpt-6-luna"
  }
}

resource "azapi_resource" "gateway" {
  type                      = "Microsoft.ApiManagement/aigateways@2026-09-01-preview"
  name                      = var.gateway_name
  parent_id                 = local.gateway_parent_id
  location                  = var.location
  schema_validation_enabled = false
  tags                      = local.tags

  identity {
    type = "SystemAssigned"
  }

  body = {
    sku        = { name = "Standard" }
    properties = {}
  }

  response_export_values = ["properties.frontend.defaultHostname"]

  timeouts {
    create = "60m"
  }
}

resource "azurerm_user_assigned_identity" "burst" {
  name                = "uami-aigw-governance-burst"
  location            = azurerm_resource_group.demo.location
  resource_group_name = azurerm_resource_group.demo.name
  tags                = local.tags
}

resource "azurerm_role_assignment" "gateway_foundry" {
  scope                = var.foundry_account_scope_id
  role_definition_name = "Cognitive Services OpenAI User"
  principal_id         = azapi_resource.gateway.identity[0].principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "gateway_app" {
  scope                = azapi_resource.gateway.id
  role_definition_name = "AI Gateway Models User"
  principal_id         = azurerm_user_assigned_identity.demo.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "gateway_burst" {
  scope                = azapi_resource.gateway.id
  role_definition_name = "AI Gateway Models User"
  principal_id         = azurerm_user_assigned_identity.burst.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azapi_resource" "gateway_provider" {
  type                      = "Microsoft.ApiManagement/aigateways/workspaces/modelProviders@2026-11-01"
  name                      = "demo-swe"
  parent_id                 = "${azapi_resource.gateway.id}/workspaces/default"
  schema_validation_enabled = false

  body = {
    properties = {
      modelProviderType = "Foundry"
      displayName       = "demo-swe"
      authentication = {
        managedIdentity = { resource = "https://cognitiveservices.azure.com/" }
      }
      foundry = {
        endpoint    = { url = "${trimsuffix(var.foundry_openai_endpoint, "/")}/" }
        resourceIds = [var.foundry_account_scope_id]
      }
    }
  }

  depends_on = [azurerm_role_assignment.gateway_foundry]
}

resource "azapi_resource" "gateway_model" {
  for_each                  = local.gateway_models
  type                      = "Microsoft.ApiManagement/aigateways/workspaces/modelProviders/models@2026-11-01"
  name                      = each.key
  parent_id                 = azapi_resource.gateway_provider.id
  schema_validation_enabled = false

  body = {
    properties = {
      displayName        = each.value
      apiFormat          = "OpenAIChatCompletions"
      supportedEndpoints = ["/openai/v1/chat/completions"]
      deployment = {
        resourceId = "${var.foundry_account_scope_id}/deployments/${each.value}"
        modelName  = each.value
      }
    }
  }
}

resource "azapi_resource" "gateway_alias" {
  for_each                  = local.gateway_models
  type                      = "Microsoft.ApiManagement/aigateways/workspaces/aliases@2026-11-01"
  name                      = "demo-swe-${each.key}"
  parent_id                 = "${azapi_resource.gateway.id}/workspaces/default"
  schema_validation_enabled = false

  body = {
    properties = {
      aliasName = "demo-swe/${each.key}"
      backendModels = [{
        resourceId = azapi_resource.gateway_model[each.key].id
        priority   = 0
        weight     = 100
      }]
      policies = each.key == "gpt-6-1-sol" ? [{
        type       = "requestRateLimit"
        count      = 2
        period     = "minute"
        counterKey = ["identity"]
        scope      = "resource"
      }] : []
    }
  }
}

output "gateway_endpoint" {
  value = "https://${azapi_resource.gateway.output.properties.frontend.defaultHostname}"
}

output "gateway_id" {
  value = azapi_resource.gateway.id
}

output "burst_identity_id" {
  value = azurerm_user_assigned_identity.burst.id
}

output "burst_identity_client_id" {
  value = azurerm_user_assigned_identity.burst.client_id
}
