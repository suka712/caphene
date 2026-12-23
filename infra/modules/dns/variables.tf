variable "zone_name" {
  description = "Root DNS zone, e.g. caphne.co"
  type        = string
}

variable "new_zone_name" {
  description = "Root DNS zone the app is moving to, e.g. caphene.space"
  type        = string
}
