terraform {
  required_version = ">= 1.4.0"

  required_providers {
    azapi = {
      source  = "Azure/azapi"
      version = ">= 2.9.0, < 3.0.0"
    }
  }
}

provider "azapi" {
  subscription_id = var.subscription_id
}

locals {
  account_id       = "/subscriptions/${var.subscription_id}/resourceGroups/${var.foundry_resource_group}/providers/Microsoft.CognitiveServices/accounts/${var.foundry_account_name}"
  project_id       = "${local.account_id}/projects/${var.foundry_project_name}"
  project_endpoint = "https://${var.foundry_account_name}.services.ai.azure.com/api/projects/${var.foundry_project_name}"
  registry_scope   = "/subscriptions/${var.subscription_id}/resourceGroups/${var.registry_resource_group}"
}

data "azapi_resource" "project" {
  type                   = "Microsoft.CognitiveServices/accounts/projects@2025-12-01"
  resource_id            = local.project_id
  response_export_values = ["identity.principalId"]
}

data "azapi_resource" "registry" {
  type                   = "Microsoft.ContainerRegistry/registries@2025-11-01"
  name                   = var.registry_name
  parent_id              = local.registry_scope
  response_export_values = ["properties.loginServer"]
}

resource "azapi_resource" "registry_connection" {
  count     = var.manage_registry_connection ? 1 : 0
  type      = "Microsoft.CognitiveServices/accounts/projects/connections@2025-12-01"
  name      = "release-check-acr"
  parent_id = data.azapi_resource.project.id

  body = {
    properties = {
      category      = "ContainerRegistry"
      target        = "https://${data.azapi_resource.registry.output.properties.loginServer}"
      authType      = "ManagedIdentity"
      isSharedToAll = true
      credentials = {
        clientId   = data.azapi_resource.project.output.identity.principalId
        resourceId = data.azapi_resource.registry.id
      }
      metadata = {
        ResourceId = data.azapi_resource.registry.id
      }
    }
  }
}

resource "azapi_data_plane_resource" "hosted_agent" {
  type      = "Microsoft.Foundry/agents@v1"
  name      = var.agent_name
  parent_id = trimprefix(local.project_endpoint, "https://")

  body = {
    name = var.agent_name
    definition = {
      kind = "hosted"
      container_configuration = {
        image = var.image_uri
      }
      cpu    = "0.5"
      memory = "1Gi"
      protocol_versions = [
        { protocol = "activity", version = "2.0.0" },
      ]
      environment_variables = {
        DEMO_TEAMS_CHAT_ID = var.teams_chat_id
        PYTHONNOUSERSITE   = "1"
      }
    }
  }

  response_export_values = ["versions.latest.version"]
  depends_on             = [azapi_resource.registry_connection]

  lifecycle {
    prevent_destroy = true

    precondition {
      condition     = startswith(var.image_uri, "${data.azapi_resource.registry.output.properties.loginServer}/")
      error_message = "The image must be in the selected existing registry."
    }
  }
}

output "project_endpoint" {
  value = local.project_endpoint
}

output "hosted_agent_version" {
  value = azapi_data_plane_resource.hosted_agent.output.versions.latest.version
}
