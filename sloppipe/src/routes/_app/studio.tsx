import { createFileRoute, Outlet } from "@tanstack/react-router";

// Layout for the read-only Studio: index, kit pages and build pages.
export const Route = createFileRoute("/_app/studio")({
	component: Outlet,
});
