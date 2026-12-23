import { metrics } from "@opentelemetry/api";

// These do nothing unless telemetry is on.
const meter = metrics.getMeter("caphene");

export const messagesSent = meter.createCounter("caphene.messages.sent");

export const observeOnlineUsers = (count: () => number) =>
  meter
    .createObservableGauge("caphene.users.online")
    .addCallback((result) => result.observe(count()));
