import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import { useEffect } from "react";
import { Toaster } from "sonner";
import { getShellInfo } from "#/functions/app";
import {
	initialColorModeScript,
	setAppDefault,
	subscribePreference,
} from "#/lib/color-mode";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
	loader: () => getShellInfo(),
	staleTime: 30_000,
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1, viewport-fit=cover",
			},
			{ name: "color-scheme", content: "light dark" },
			{ title: "SlopPipe" },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
		],
	}),
	shellComponent: RootDocument,
	notFoundComponent: () => (
		<main className="grid min-h-[60dvh] place-items-center p-6 text-center">
			<div>
				<p className="font-mono text-xs text-muted-foreground">404</p>
				<h1 className="mt-1 text-lg font-semibold">Nothing here</h1>
				<a className="mt-3 inline-block text-primary underline" href="/inbox">
					Inbox
				</a>
			</div>
		</main>
	),
});

function ColorModeSync({ theme }: { theme: "system" | "light" | "dark" }) {
	useEffect(() => {
		setAppDefault(theme);
	}, [theme]);
	useEffect(() => subscribePreference(() => {}), []);
	return null;
}

function RootDocument({ children }: { children: React.ReactNode }) {
	const info = Route.useLoaderData();
	const theme = info?.theme ?? "system";
	return (
		<html lang="en" suppressHydrationWarning>
			<head>
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: trusted constant script, no user input
					dangerouslySetInnerHTML={{ __html: initialColorModeScript(theme) }}
				/>
				<HeadContent />
			</head>
			<body>
				<ColorModeSync theme={theme} />
				{children}
				<Toaster
					position="bottom-center"
					toastOptions={{ className: "text-[0.8rem]" }}
				/>
				<Scripts />
			</body>
		</html>
	);
}
