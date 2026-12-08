import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

export function tableShell(): Plugin {
  return {
    name: "dmsp-table-shell",
    apply: "build",
    transformIndexHtml: () => [{ tag: "link", attrs: { rel: "manifest", href: "/table.webmanifest" } }],
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const worker = readFileSync(new URL("./shell-worker.js", import.meta.url), "utf8");
        const hash = createHash("sha256").update(worker);
        const files: Record<string, string> = {};
        function add(name: string, content: string | Uint8Array) {
          const digest = createHash("sha256").update(content).digest("hex");
          files["/" + name] = digest;
          hash.update(name).update(digest);
        }
        for (const [name, output] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
          if (name === "index.html" || name.startsWith("assets/")) {
            add(name, output.type === "chunk" ? output.code : output.source);
          }
        }
        if (!files["/index.html"]) this.error("Table shell requires the production HTML entry.");
        for (const name of ["table.webmanifest", "table-192.png", "table-512.png"]) {
          add(name, readFileSync(new URL("../../public/" + name, import.meta.url)));
        }
        this.emitFile({
          type: "asset",
          fileName: "table-worker.js",
          source: `const CACHE = "dmsp-table-shell-${hash.digest("hex").slice(0, 20)}";\nconst DIGESTS = ${JSON.stringify(files)};\n${worker}`,
        });
      },
    },
  };
}
