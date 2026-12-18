import { toast } from "sonner";

// Toasts (sonner, mounted once in __root.tsx). One wording for every area.

export function toastOk(message: string) {
	toast.success(message);
}

export function toastError(error: unknown, fallback = "Something went wrong") {
	toast.error(
		error instanceof Error
			? error.message
			: typeof error === "string"
				? error
				: fallback,
	);
}

/** Report an owner action's `{ ok }` outcome; returns true on success. */
export function toastOutcome(
	outcome:
		| { ok: true; paths?: string[] }
		| { ok: false; error: string; code?: string },
	done: string,
): boolean {
	if (!outcome.ok) {
		toast.error(
			outcome.code === "conflict"
				? `${outcome.error}. Reload to see the latest.`
				: outcome.error,
		);
		return false;
	}
	if (outcome.paths && outcome.paths.length === 0) toast("No changes to save");
	else toast.success(done);
	return true;
}
