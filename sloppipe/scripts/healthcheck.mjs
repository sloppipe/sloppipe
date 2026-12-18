// Container healthcheck. The access gate only serves allowlisted hosts, so
// call the health endpoint with the first configured LAN origin as Host
// (node:http, because fetch drops a caller-set Host header).
import { request } from "node:http";

const first = (process.env.SLOPPIPE_LAN_ORIGINS ?? "").split(",")[0]?.trim();
const host = first ? new URL(first).host : "127.0.0.1:3000";
const req = request(
	{
		host: "127.0.0.1",
		port: 3000,
		path: "/api/health",
		headers: { host },
		timeout: 2500,
	},
	(res) => {
		res.resume();
		process.exit(res.statusCode === 200 ? 0 : 1);
	},
);
req.on("timeout", () => req.destroy());
req.on("error", () => process.exit(1));
req.end();
