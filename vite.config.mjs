import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Precache the built app only. Invite URLs and player data never enter Cache Storage.
export default {
  plugins: [{
    name: "offline-shell",
    writeBundle({ dir }) {
      const html = readFileSync(join(dir, "index.html"), "utf8");
      const assets = [...html.matchAll(/(?:href|src)="([^"]+\/assets\/[^"]+)"/g)].map(m => m[1]);
      if (!assets.length) throw Error("No built assets for offline use");
      const version = createHash("sha256").update(html).digest("hex").slice(0, 16);
      const worker = readFileSync("offline-worker.js", "utf8");
      writeFileSync(join(dir, "offline.js"),
        'const version = "' + version + '";\nconst assets = ' + JSON.stringify(assets) + ';\n' + worker);
    },
  }],
};
