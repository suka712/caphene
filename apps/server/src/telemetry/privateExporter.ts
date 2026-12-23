import type { Attributes } from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";

// Traces leave this server, so they carry only what is on this list. Left out on
// purpose: addresses (they hold invite codes and sign-in codes), IP addresses,
// browsers, socket rooms (they hold user ids) and error messages (the database's
// quote people's data). The server's own log has the errors in full.
const KEEP = [
  "http.request.method",
  "http.response.status_code",
  "http.route",
  "error.type",
  "server.address",
  "db.system.name",
  "db.operation.name",
  "db.query.text", // with $1 where the values were
  "messaging.system",
  "messaging.operation",
  "messaging.socket.io.event_name",
  "exception.type",
];

const keep = (attributes: Attributes = {}) => {
  const kept: Attributes = {};
  for (const key of KEEP) {
    if (attributes[key] !== undefined) kept[key] = attributes[key];
  }
  // Where it happened, without the message above it.
  const stack = attributes["exception.stacktrace"];
  if (typeof stack === "string") {
    kept["exception.stacktrace"] = stack
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .join("\n");
  }
  return kept;
};

const strip = (span: ReadableSpan): ReadableSpan =>
  Object.create(span, {
    attributes: { value: keep(span.attributes) },
    events: {
      value: span.events.map((event) => ({
        ...event,
        attributes: keep(event.attributes),
      })),
    },
    status: { value: { code: span.status.code } },
  });

export class PrivateExporter implements SpanExporter {
  private failing = false;

  constructor(private readonly inner: SpanExporter) {}

  export(...[spans, done]: Parameters<SpanExporter["export"]>) {
    this.inner.export(spans.map(strip), (result) => {
      // Say it once, not every few seconds while the other side is away.
      const failing = result.error !== undefined;
      if (failing !== this.failing) {
        this.failing = failing;
        if (failing)
          console.error("Traces aren't arriving:", result.error?.message);
        else console.log("Traces are arriving again");
      }
      done(result);
    });
  }

  shutdown() {
    return this.inner.shutdown();
  }
}
