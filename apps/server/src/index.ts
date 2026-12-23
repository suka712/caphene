import "dotenv/config";

// Telemetry patches modules as they load, so it has to start before the app does.
// A problem with it must never keep the app down.
if (process.env.METRICS_PORT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  try {
    const { startTelemetry } = await import("./telemetry/telemetry.js");
    startTelemetry();
  } catch (err) {
    console.error("Telemetry is off:", err);
  }
}

await import("./server.js");
