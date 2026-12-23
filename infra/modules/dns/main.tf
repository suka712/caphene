# Modules need to declare the providers they use, including aliased ones.
terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

# The nameservers of this zone are set by hand at the registrar (P.A Viet Nam).
resource "aws_route53_zone" "main" {
  name = var.zone_name
}

# ACM certs (must be us-east-1 for CloudFront)
resource "aws_acm_certificate" "site" {
  provider = aws.us_east_1

  domain_name               = var.zone_name
  subject_alternative_names = ["www.${var.zone_name}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_acm_certificate" "site_api" {
  provider = aws.us_east_1

  domain_name       = "api.${var.zone_name}"
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "validation" {
  for_each = merge(
    { for o in aws_acm_certificate.site.domain_validation_options : o.domain_name => o },
    { for o in aws_acm_certificate.site_api.domain_validation_options : o.domain_name => o },
  )

  zone_id = aws_route53_zone.main.zone_id
  name    = each.value.resource_record_name
  type    = each.value.resource_record_type
  ttl     = 300
  records = [each.value.resource_record_value]
}

moved {
  from = aws_route53_zone.new
  to   = aws_route53_zone.main
}

moved {
  from = aws_route53_record.new_validation
  to   = aws_route53_record.validation
}
