import { runOwner } from "../content/owner-live.server";
import { contentRoot } from "../content/root";
import {
	decideReviewed,
	pendingCounts,
	proposalDetail,
	proposalsList,
} from "./core";

// Area D: pending agent proposals, each a full proposed document shown as a
// diff against the current file; accept or reject; decided history.

export function proposalsView(slug: string) {
	return proposalsList(contentRoot(), slug);
}

export function proposalView(slug: string, id: string) {
	return proposalDetail(contentRoot(), slug, id);
}

export function decide(input: {
	slug: string;
	proposalId: string;
	decision: "accept" | "reject";
	expectedCurrentSha256?: string | null | undefined;
	force?: boolean | undefined;
}) {
	return runOwner((ctx) => decideReviewed(ctx, input));
}

export function pendingCount() {
	return pendingCounts(contentRoot());
}
