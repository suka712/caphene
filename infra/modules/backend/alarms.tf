# =========================
# Alarms
# =========================
# Who gets the emails is set in the AWS console, because this repo is public and
# an address only counts once its owner has confirmed it.
resource "aws_sns_topic" "alerts" {
  name = "caphne-alerts"
}

# The monitoring at home sends its alerts here too, and can do nothing else. Its
# access key is made by hand (see ops/README.md), to keep it out of the state.
resource "aws_iam_user" "alerts" {
  name = "caphene-alerts"
}

resource "aws_iam_user_policy" "alerts" {
  name = "send-alerts"
  user = aws_iam_user.alerts.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "sns:Publish"
      Resource = aws_sns_topic.alerts.arn
    }]
  })
}

resource "aws_cloudwatch_metric_alarm" "high_cpu" {
  alarm_name        = "caphne-high-cpu"
  alarm_description = "caphne-prod-v6 has averaged over 50% CPU for an hour. Log in and check for a stuck process or a full disk."

  namespace   = "AWS/EC2"
  metric_name = "CPUUtilization"
  dimensions  = { InstanceId = aws_instance.this.id }

  statistic           = "Average"
  period              = 300
  evaluation_periods  = 12
  datapoints_to_alarm = 12
  comparison_operator = "GreaterThanThreshold"
  threshold           = 50

  alarm_actions = [aws_sns_topic.alerts.arn]
}
