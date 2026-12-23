# The API server

One small EC2 instance runs the API and Redis. [`setup.sh`](setup.sh) holds
everything that was once done to it by hand.

## Replacing it

1. `terraform apply -replace=module.backend.aws_instance.this` starts a new instance.
   On its first boot it clones this repo and runs `setup.sh`, which takes a few
   minutes. DNS points to it as soon as Terraform is done, so the API is away until
   then. Redis starts empty; it only holds the day's suggestions.
2. Join it to the private network, for monitoring. Open a shell on it with
   `aws ssm start-session --target <instance id>`, then:

   ```bash
   sudo tailscale up --ssh --accept-dns=false --hostname=caphene --advertise-tags=tag:caphene
   ```

   Then run `ops/deploy-monitoring.sh`, which looks up its new address.
3. The nightly jobs install separately: see `apps/nightly`.

## Changing its setup

Edit the files here, merge, and start `deploy`, which puts them in `/opt/caphne`. Then
run `sudo /opt/caphne/infra/server/setup.sh` on the server. It is safe to run again.

## What isn't in code

- The values of the settings in Parameter Store. Terraform makes them with the value
  `placeholder`, and never touches the value again.
- Who gets the emails of the `caphne-alerts` topic.
- The nameservers of the domain, at its registrar, and the Google and GitHub sign-in apps.
- The bucket that holds Terraform's own state.
