# GitHub Actions OIDC provider — the trust anchor that lets GitHub-issued tokens
# be exchanged for short-lived AWS credentials.
resource "aws_iam_openid_connect_provider" "github" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

# GitLab CI OIDC provider — the migration made GitLab the primary CI, so its
# tokens also need to be exchangeable for AWS credentials. AWS validates
# gitlab.com against its trust store, so no thumbprint is required.
resource "aws_iam_openid_connect_provider" "gitlab" {
  url            = "https://gitlab.com"
  client_id_list = ["https://gitlab.com"]
}

# Trust policy: only pipelines of this project's main branch can assume the role.
data "aws_iam_policy_document" "trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.gitlab.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "gitlab.com:aud"
      values   = ["https://gitlab.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "gitlab.com:sub"
      values   = ["project_path:${var.gitlab_project}:ref_type:branch:ref:main"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name               = "ci-deploy"
  description        = "Assumed by GitLab CI on main, via OIDC, to deploy the site and the API"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# Only what a deploy needs. Terraform is applied by hand, with an admin's login:
# the role that could do it would own the whole account, and it runs on a home server.
data "aws_iam_policy_document" "deploy" {
  # ── Frontend deploys: sync to S3 bucket + invalidate CloudFront ──
  statement {
    sid    = "FrontendS3Sync"
    effect = "Allow"
    actions = [
      "s3:ListBucket",
      "s3:GetBucketLocation",
    ]
    resources = ["arn:aws:s3:::${var.frontend_bucket_name}"]
  }
  statement {
    sid    = "FrontendS3Objects"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:PutObject",
      "s3:DeleteObject",
    ]
    resources = ["arn:aws:s3:::${var.frontend_bucket_name}/*"]
  }
  statement {
    sid    = "CloudFrontInvalidate"
    effect = "Allow"
    actions = [
      "cloudfront:CreateInvalidation",
      "cloudfront:GetInvalidation",
      "cloudfront:ListInvalidations",
    ]
    resources = [var.frontend_distribution_arn, var.api_distribution_arn]
  }

  # ── Backend deploys: find the server, SSM send-command + read status ──
  statement {
    sid       = "FindServer"
    effect    = "Allow"
    actions   = ["ec2:DescribeInstances"]
    resources = ["*"]
  }
  statement {
    sid     = "SSMSendCommand"
    effect  = "Allow"
    actions = ["ssm:SendCommand"]
    resources = [
      "arn:aws:ec2:*:*:instance/${var.ec2_instance_id}",
      "arn:aws:ssm:*::document/AWS-RunShellScript",
    ]
  }
  statement {
    sid    = "SSMCommandStatus"
    effect = "Allow"
    actions = [
      "ssm:GetCommandInvocation",
      "ssm:ListCommandInvocations",
      "ssm:ListCommands",
    ]
    resources = ["*"]
  }

  # ── Parameter Store: read so workflows can pull config at build time ──
  statement {
    sid    = "ParameterStoreRead"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
    ]
    resources = ["arn:aws:ssm:*:*:parameter${var.parameter_path}/*"]
  }

  statement {
    sid       = "ParameterStoreDecrypt"
    effect    = "Allow"
    actions   = ["kms:Decrypt"]
    resources = ["*"]
    condition {
      test     = "StringLike"
      variable = "kms:ViaService"
      values   = ["ssm.*.amazonaws.com"]
    }
  }

  # ── Database backups: add new ones, never read or delete them ──
  statement {
    sid       = "DatabaseBackups"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.db_backups.arn}/*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "ci-deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}

# A copy of the database from before each deploy: real user data, kept 30 days.
# An overwritten or deleted one stays recoverable for the same time.
resource "aws_s3_bucket" "db_backups" {
  bucket = "caphene-db-backups-387219500825"
}

resource "aws_s3_bucket_public_access_block" "db_backups" {
  bucket                  = aws_s3_bucket.db_backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "db_backups" {
  bucket = aws_s3_bucket.db_backups.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "db_backups" {
  bucket = aws_s3_bucket.db_backups.id
  rule {
    id     = "expire"
    status = "Enabled"
    filter {}
    expiration {
      days = 30
    }
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}
