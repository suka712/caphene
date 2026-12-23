output "zone_id" {
  description = "Route 53 hosted zone ID"
  value       = aws_route53_zone.main.zone_id
}

output "name_servers" {
  description = "Nameservers to set for the domain at its registrar"
  value       = aws_route53_zone.main.name_servers
}

output "site_cert_arn" {
  description = "ACM cert ARN for the site (us-east-1)"
  value       = aws_acm_certificate.site.arn
}

output "site_api_cert_arn" {
  description = "ACM cert ARN for the API (us-east-1)"
  value       = aws_acm_certificate.site_api.arn
}
