import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { isPrivateAttachmentRequest, privateAttachmentDeny } from "./private-attachments";
import type { IncomingMessage, ServerResponse } from "node:http";

function denyPrivateAttachments(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (isPrivateAttachmentRequest(req.url)) { res.statusCode = 403; res.setHeader("Cache-Control", "no-store"); res.end("Private attachment; use the authenticated API."); return; }
  next();
}
const privateAttachments: Plugin = {
  name: "novo-private-attachments",
  configureServer(server) { server.middlewares.use(denyPrivateAttachments); },
  configurePreviewServer(server) { server.middlewares.use(denyPrivateAttachments); },
};

export default defineConfig({
  plugins: [privateAttachments, react(), tailwindcss()],
  server: { port: 5173, fs: { deny: privateAttachmentDeny } },
  preview: { port: 4173 },
});
