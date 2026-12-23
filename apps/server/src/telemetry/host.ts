import { readFile, statfs } from "node:fs/promises";
import { loadavg } from "node:os";
import { metrics } from "@opentelemetry/api";

// The machine itself: a full disk has taken the app down before.
export const observeHost = () => {
  const meter = metrics.getMeter("caphene-host");

  meter
    .createObservableGauge("system.filesystem.usage", { unit: "By" })
    .addCallback(async (result) => {
      const disk = await statfs("/");
      const free = disk.bavail * disk.bsize;
      result.observe(free, { state: "free" });
      result.observe(disk.blocks * disk.bsize - free, { state: "used" });
    });

  meter
    .createObservableGauge("system.memory.usage", { unit: "By" })
    .addCallback(async (result) => {
      const info = await readFile("/proc/meminfo", "utf8").catch(() => "");
      const bytes = (name: string) =>
        Number(info.match(new RegExp(`^${name}:\\s+(\\d+) kB`, "m"))?.[1]) *
        1024;
      const free = bytes("MemAvailable");
      if (Number.isNaN(free)) return; // not Linux
      result.observe(free, { state: "free" });
      result.observe(bytes("MemTotal") - free, { state: "used" });
      result.observe(bytes("SwapTotal") - bytes("SwapFree"), { state: "swap" });
    });

  meter
    .createObservableGauge("system.cpu.load_1m")
    .addCallback((result) => result.observe(loadavg()[0]));
};
