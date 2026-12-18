import { useId } from "react";
import { Field, inputClass, TextInput } from "#/components/form";
import { TagInput } from "#/components/segmented";

// The fields CONTENT.md gives every reference: title, source (provenance),
// what to take from it, a note and tags; links add their URL.

export interface FieldValues {
	title: string;
	source: string;
	take: string;
	note: string;
	tags: string[];
	url?: string | undefined;
}

export function fieldsValid(values: FieldValues, link: boolean): boolean {
	if (!values.title.trim() || !values.source.trim()) return false;
	if (!link) return true;
	try {
		const url = new URL(values.url ?? "");
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

export function ReferenceFields({
	values,
	onChange,
	link,
	sources = [],
}: {
	values: FieldValues;
	onChange: (values: FieldValues) => void;
	link?: boolean;
	/** Sources already on the board, offered as suggestions. */
	sources?: readonly string[];
}) {
	const list = useId();
	const set = (patch: Partial<FieldValues>) =>
		onChange({ ...values, ...patch });
	const missing = (value: string) => !value.trim();
	return (
		<div className="flex flex-col gap-2">
			{link ? (
				<Field label="Link">
					<TextInput
						aria-label="URL"
						type="url"
						inputMode="url"
						placeholder="https://"
						value={values.url ?? ""}
						onChange={(event) => set({ url: event.target.value })}
					/>
				</Field>
			) : null}
			<Field label="Title">
				<TextInput
					aria-label="Title"
					value={values.title}
					maxLength={200}
					aria-invalid={missing(values.title)}
					onChange={(event) => set({ title: event.target.value })}
				/>
			</Field>
			<Field
				label="Source"
				tip="Provenance: who made it, where it is from, the licence if known"
			>
				<TextInput
					aria-label="Source"
					list={list}
					value={values.source}
					maxLength={1000}
					aria-invalid={missing(values.source)}
					placeholder="Who made it, where from"
					onChange={(event) => set({ source: event.target.value })}
				/>
				<datalist id={list}>
					{sources.map((source) => (
						<option key={source} value={source} />
					))}
				</datalist>
			</Field>
			<Field label="Take" tip="What to take from it (never the artwork itself)">
				<TextInput
					aria-label="What to take"
					value={values.take}
					maxLength={4000}
					onChange={(event) => set({ take: event.target.value })}
				/>
			</Field>
			<Field label="Note">
				<textarea
					aria-label="Note"
					value={values.note}
					rows={2}
					maxLength={4000}
					onChange={(event) => set({ note: event.target.value })}
					className={`${inputClass} h-auto resize-y py-1.5`}
				/>
			</Field>
			<Field label="Tags">
				<TagInput value={values.tags} onChange={(tags) => set({ tags })} />
			</Field>
		</div>
	);
}
