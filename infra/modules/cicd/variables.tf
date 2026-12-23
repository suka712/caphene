
variable "gitlab_project" {
  description = "GitLab project in group/name format (used to scope the OIDC sub)"
  type        = string
}

variable "frontend_bucket_name" {
  description = "S3 bucket used for the static site"
  type        = string
}

variable "frontend_distribution_arn" {
  description = "CloudFront distribution ARN for the frontend"
  type        = string
}

variable "api_distribution_arn" {
  description = "CloudFront distribution ARN for the API"
  type        = string
}

variable "ec2_instance_id" {
  description = "EC2 instance ID for SSM RunCommand deploys"
  type        = string
}

variable "parameter_path" {
  description = "Parameter Store prefix the CI role can read"
  type        = string
  default     = "/caphne/prod"
}

