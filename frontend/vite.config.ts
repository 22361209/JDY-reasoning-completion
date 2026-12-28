import { defineConfig, loadEnv, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// PDF rendering resources come from the pinned project dependency in both dev
// and production. File names are enumerated locally, never resolved from a URL.
function productPdfAssets(): Plugin {
  const assets = new Map<string, { bytes: Buffer; contentType: string }>();
  const packageRoot = new URL("./node_modules/pdfjs-dist/", import.meta.url);
  for (const directory of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
    const directoryUrl = new URL(`${directory}/`, packageRoot);
    for (const entry of readdirSync(fileURLToPath(directoryUrl), { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const contentType = entry.name.endsWith(".wasm") ? "application/wasm"
        : entry.name.endsWith(".js") ? "text/javascript" : "application/octet-stream";
      assets.set(`pdfjs/${directory}/${entry.name}`, {
        bytes: readFileSync(new URL(entry.name, directoryUrl)), contentType
      });
    }
  }
  assets.set("pdfjs/LICENSE", {
    bytes: readFileSync(new URL("LICENSE", packageRoot)), contentType: "text/plain; charset=utf-8"
  });
  let base = "/";
  return {
    name: "product-pdf-local-resources",
    configResolved(config) { base = config.base; },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || "/", "http://localhost").pathname;
        if (!pathname.startsWith(base) || !["GET", "HEAD"].includes(request.method || "")) return next();
        const asset = assets.get(pathname.slice(base.length));
        if (!asset) return next();
        response.statusCode = 200;
        response.setHeader("Content-Type", asset.contentType);
        response.setHeader("Content-Length", asset.bytes.byteLength);
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.end(request.method === "HEAD" ? undefined : asset.bytes);
      });
    },
    generateBundle() {
      for (const [fileName, asset] of assets) this.emitFile({ type: "asset", fileName, source: asset.bytes });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [vue(), productPdfAssets()],
    build: {
      rollupOptions: {
        output: {
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            id = id.replace(/\\/g, "/");
            if (/\/node_modules\/(vue|@vue)\//.test(id)) return "vue-runtime";
            if (id.includes("/node_modules/pdfjs-dist/")) return "pdf-preview";
          }
        }
      }
    },
    server: {
      host: "127.0.0.1",
      port: Number(env.BLD_WEB_PORT ?? env.JDY_WEB_PORT ?? "5173"),
      strictPort: true,
      proxy: {
        "/api": env.BLD_API_BASE ?? env.JDY_API_BASE ?? "http://127.0.0.1:8080"
      }
    }
  };
});
