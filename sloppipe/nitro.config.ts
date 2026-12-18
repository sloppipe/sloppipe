import { defineConfig } from "nitro/config";

// Nitro always serves static files before any user middleware, which would
// skip the access gate. Its static serving is off; server/access.ts gates
// every request first and then serves the build's static files itself.
export default defineConfig({
	serveStatic: false,
	handlers: [{ route: "/**", middleware: true, handler: "./server/access.ts" }],
});
