import { createMiddleware, createStart } from "@tanstack/react-start";

// Every request (pages, server functions, API routes) passes the access gate
// first. See src/server/access/policy.ts for the invariants it enforces.
const accessGate = createMiddleware().server(async ({ request, next }) => {
	const { gate } = await import("./server/gate.server");
	const refusal = await gate(request);
	return refusal ?? next();
});

export const startInstance = createStart(() => ({
	requestMiddleware: [accessGate],
}));
