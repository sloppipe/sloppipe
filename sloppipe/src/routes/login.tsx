import { createFileRoute, Link, useLoaderData } from "@tanstack/react-router";
import { z } from "zod";
import { PixelIcon } from "#/components/pixel-icons";
import { Button, ThemeToggle } from "#/components/ui";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/login")({
	validateSearch: z.object({ redirect: z.string().optional() }),
	component: Login,
});

function Login() {
	const { redirect } = Route.useSearch();
	const shell = useLoaderData({ from: "__root__" });
	const callbackURL = safeInternalRedirect(redirect);
	const { data: session } = authClient.useSession();
	return (
		<main className="grid min-h-dvh place-items-center p-4">
			<div className="chunky w-full max-w-xs bg-card p-5">
				<div className="mb-4 flex items-center gap-2 font-mono text-lg font-bold">
					<PixelIcon name="pipe" size={24} className="text-primary" />
					Slop<span className="-ml-2 text-primary">Pipe</span>
					<div className="ml-auto">
						<ThemeToggle />
					</div>
				</div>
				{!shell.oidcConfigured ? (
					<p className="text-[0.8rem] text-muted-foreground">
						Login is not set up on this install (no OIDC client yet).{" "}
						{shell.authEnabled ? null : (
							<Link className="text-primary underline" to="/inbox">
								Open SlopPipe
							</Link>
						)}
					</p>
				) : session ? (
					<Link className="text-primary underline" to={callbackURL}>
						Continue as {session.user.email}
					</Link>
				) : (
					<Button
						variant="primary"
						tip="Sign in through Pocket ID"
						onClick={() =>
							void authClient.signIn.social({
								provider: "pocket-id",
								callbackURL,
							})
						}
					>
						<PixelIcon name="lock" size={14} /> Sign in with Pocket ID
					</Button>
				)}
			</div>
		</main>
	);
}
