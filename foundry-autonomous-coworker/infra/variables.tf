variable "subscription_id" {
  type        = string
  description = "Explicitly confirmed subscription containing the Foundry project and registry."
}

variable "foundry_resource_group" {
  type    = string
  default = "rg-ai"
}

variable "foundry_account_name" {
  type    = string
  default = "demo-swe"
}

variable "foundry_project_name" {
  type    = string
  default = "demo-swe-prj"
}

variable "registry_resource_group" {
  type    = string
  default = "rg-ai"
}

variable "registry_name" {
  type    = string
  default = "7bc68c6demosweprjbb7eacr"
}

variable "manage_registry_connection" {
  type        = bool
  default     = true
  description = "Set false before the first apply if another stack already manages a connection to this registry."
}

variable "agent_name" {
  type    = string
  default = "azure-bits-release-check"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,62}[a-z0-9]$", var.agent_name))
    error_message = "Use 2 to 64 lowercase letters, digits, or hyphens, starting with a letter and ending with a letter or digit."
  }
}

variable "image_uri" {
  type        = string
  description = "Existing ACR image built for linux/amd64, pinned by SHA-256 digest."

  validation {
    condition     = can(regex("^[a-z0-9.-]+\\.azurecr\\.io/[^[:space:]@:]+@sha256:[0-9a-f]{64}$", var.image_uri))
    error_message = "Provide an ACR image URI ending in @sha256:<64 lowercase hexadecimal characters>."
  }
}

variable "teams_chat_id" {
  type        = string
  description = "Decoded native conversation ID from the private demo group chat. Store plans and state privately."

  validation {
    condition     = can(regex("^19:[^[:space:]/;]+@thread\\.v2$", var.teams_chat_id))
    error_message = "Provide the decoded Teams group chat ID (19:...@thread.v2), not a Teams URL."
  }
}
