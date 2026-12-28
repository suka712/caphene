# Watching Caphene

The API measures itself with [OpenTelemetry](https://opentelemetry.io). A machine
at home, on the same private Tailscale network, collects the numbers and shows them
in Grafana, on a dashboard called **Caphene**.

```
API server ◄── reads metrics every 15 s ── Prometheus ─┐
           ─── sends traces ─────────────► Tempo ──────┴─► Grafana
```

- **Metrics:** requests, errors and speed by route, database queries, people online,
  chat messages, memory and disk. Kept for 90 days.
- **Traces:** each request step by step, with its database queries. Kept for 14 days.
- **Alerts:** [`monitoring/alerts.yml`](monitoring/alerts.yml). They show on the
  dashboard and are sent by email.

If the machine at home is off, the API carries on, the graphs have a gap, and no
alerts are sent apart from the CPU alarm, which runs in AWS.

## Turning it on

Install or update the monitoring, from a computer with SSH access to the machine:

```bash
ops/deploy-monitoring.sh ksx
```

The API sends nothing until it has these settings, in AWS Parameter Store under
`/caphne/prod/` (or in `apps/server/.env` on your own computer):

| Setting | Value |
| --- | --- |
| `METRICS_PORT` | `9464` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://<the machine's Tailscale address>:4318` |

Restart the API afterwards. Tailscale's access rules must let the machine reach port
9464 on the server, and the server reach port 4318 on the machine.

## Emails

Prometheus hands its alerts to Alertmanager, which sends them to the `caphne-alerts`
topic in AWS. The topic emails everyone who is subscribed to it; add or remove people
in the AWS console, under SNS.

The machine at home signs in as the AWS user `caphene-alerts`, which may only send to
that topic. Before the first install, make it an access key and save two files in
`~/.local/share/caphene-monitoring/` there:

- `sns-topic`: the topic's ARN
- `sns-credentials` (mode 600): the key, as an AWS credentials file with a `[default]`
  profile

## What it may not record

Traces carry only the fields listed in
[`privateExporter.ts`](../apps/server/src/telemetry/privateExporter.ts). Names, email
addresses, messages, page addresses (some hold invite codes) and the text of errors
stay on the server. `apps/server/test/telemetry.test.ts` checks that. To see an error
in full, read the server's log: `journalctl -u caphne`.

## Changing it

- Alerts have tests: `cd ops/monitoring && promtool test rules alerts_test.yml`.
- To change the dashboard, edit it in Grafana, export it as JSON over
  `monitoring/grafana/caphene.json`, and run the script again.
