output "zone_id" {
  description = "Route 53 hosted zone ID"
  value       = aws_route53_zone.this.zone_id
}

output "frontend_cert_arn" {
  description = "ACM cert ARN for caphne.co + www.caphne.co (us-east-1)"
  value       = aws_acm_certificate.frontend.arn
}

output "api_cert_arn" {
  description = "ACM cert ARN for api.caphne.co (us-east-1)"
  value       = aws_acm_certificate.api.arn
}

output "site_cert_arn" {
  description = "ACM cert ARN for the site on both domains (us-east-1)"
  value       = aws_acm_certificate.site.arn
}

output "site_api_cert_arn" {
  description = "ACM cert ARN for the API on both domains (us-east-1)"
  value       = aws_acm_certificate.site_api.arn
}

output "new_zone_id" {
  description = "Route 53 hosted zone ID of the new domain"
  value       = aws_route53_zone.new.zone_id
}

output "new_name_servers" {
  description = "Nameservers to set for the new domain at its registrar"
  value       = aws_route53_zone.new.name_servers
}
