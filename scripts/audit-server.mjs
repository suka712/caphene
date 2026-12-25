// Fails on high or critical problems in what runs on the live server. The other
// packages only build the site, so theirs don't block a merge request.
//
//   pnpm audit --prod --json | node scripts/audit-server.mjs
import { readFileSync } from "node:fs";

const report = JSON.parse(readFileSync(0, "utf8"));
if (!report.advisories) {
  console.error("No audit report:", report.error?.message ?? report);
  process.exit(1);
}

// npm calls the workspace "apps__server" and pnpm calls it "apps/server".
const onServer = Object.values(report.advisories).filter((advisory) =>
  advisory.findings.some((finding) =>
    finding.paths.some((path) => /^apps(__|\/)server\b/.test(path)),
  ),
);
for (const { severity, module_name, patched_versions, url } of onServer) {
  console.log(`${severity}: ${module_name}, fixed in ${patched_versions} ${url}`);
}

const serious = onServer.filter((a) => /^(high|critical)$/.test(a.severity));
console.log(`${onServer.length} known problems on the server, ${serious.length} serious`);
process.exit(serious.length ? 1 : 0);
