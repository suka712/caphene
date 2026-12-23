// OpenTelemetry metrics and traces, for the dashboard described in ops/README.md.
//
//   METRICS_PORT                 serves Prometheus metrics on this port, IPv4 only
//   OTEL_EXPORTER_OTLP_ENDPOINT  sends traces there, over OTLP/HTTP
//
// index.ts loads this file only when one of them is set.
import { context, metrics, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { PrometheusExporter } from "@opentelemetry/exporter-prometheus";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from "@opentelemetry/instrumentation-express";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { RedisInstrumentation } from "@opentelemetry/instrumentation-redis";
import { RuntimeNodeInstrumentation } from "@opentelemetry/instrumentation-runtime-node";
import { SocketIoInstrumentation } from "@opentelemetry/instrumentation-socket.io";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { MeterProvider } from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import {
  register,
  supportsSyncHooks,
} from "import-in-the-middle/register-hooks.mjs";
import { observeHost } from "./host.js";
import { PrivateExporter } from "./privateExporter.js";

export const startTelemetry = () => {
  const metricsPort = Number(process.env.METRICS_PORT);
  const tracesUrl = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const resource = resourceFromAttributes({ "service.name": "caphene-server" });

  if (!supportsSyncHooks()) throw new Error("needs Node 24.11.1 or newer");
  register({
    include: ["http", "https", "express", "pg", "redis", "socket.io"],
  });

  if (metricsPort) {
    const exporter = new PrometheusExporter(
      // 0.0.0.0 leaves out IPv6, the server's only public address.
      { host: "0.0.0.0", port: metricsPort, withoutScopeInfo: true },
      (err) => err && console.error("Metrics are off:", err),
    );
    metrics.setGlobalMeterProvider(
      new MeterProvider({ resource, readers: [exporter] }),
    );
    observeHost();
  }

  if (tracesUrl) {
    const provider = new TracerProvider({
      resource,
      spanProcessors: [
        new BatchSpanProcessor({
          exporter: new PrivateExporter(new OTLPTraceExporter()),
        }),
      ],
    });
    context.setGlobalContextManager(new AsyncLocalStorageContextManager());
    trace.setGlobalTracerProvider(provider);

    // Send what is left, but don't hold up a restart for it.
    process.once("SIGTERM", () => {
      const sent = provider.shutdown().catch(() => {});
      const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
      void Promise.race([sent, timeout]).then(() =>
        process.kill(process.pid, "SIGTERM"),
      );
    });
  }

  registerInstrumentations({
    instrumentations: [
      new HttpInstrumentation({
        // Health checks are noise, and a socket stays open for as long as a tab does.
        ignoreIncomingRequestHook: ({ url = "" }) =>
          url.startsWith("/health") || url.startsWith("/socket.io"),
        requireParentforOutgoingSpans: true,
      }),
      new ExpressInstrumentation({
        ignoreLayersType: [
          ExpressLayerType.MIDDLEWARE,
          ExpressLayerType.ROUTER,
        ],
      }),
      new PgInstrumentation({ ignoreConnectSpans: true }),
      new RedisInstrumentation({ dbStatementSerializer: (command) => command }),
      new SocketIoInstrumentation(),
      new RuntimeNodeInstrumentation(),
    ],
  });
};
