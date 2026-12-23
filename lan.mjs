import { preview } from "vite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.env.LOCALAPPDATA, "PeerFiches");
if (!process.env.LAN_HOST) throw Error("Set LAN_HOST to your LAN IP address.");
await preview({
  base: "/peerfiches/",
  preview: {
    host: process.env.LAN_HOST,
    port: 8444,
    strictPort: true,
    https: {
      key: readFileSync(join(dir, "lan.key")),
      cert: readFileSync(join(dir, "lan.crt")),
    },
  },
});
