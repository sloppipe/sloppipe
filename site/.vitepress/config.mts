import { defineConfig } from "vitepress";

const repo = "https://github.com/sloppipe/sloppipe";

export default defineConfig({
	lang: "en-US",
	title: "SlopPipe",
	description:
		"Walkthroughs for gametime and SlopPipe: make games with platform kits and plan them in a phone-friendly app.",
	base: "/sloppipe/",
	appearance: "dark",
	lastUpdated: false,
	ignoreDeadLinks: false,
	head: [
		["link", { rel: "icon", type: "image/png", href: "/sloppipe/favicon.png" }],
		["meta", { name: "theme-color", content: "#13161b" }],
	],
	themeConfig: {
		logo: { src: "/logo.png", alt: "SlopPipe logo" },
		search: { provider: "local" },
		outline: { level: [2, 3], label: "On this page" },
		nav: [
			{ text: "Start", link: "/" },
			{ text: "Install", link: "/install" },
			{ text: "Reference", link: "/reference" },
		],
		sidebar: [
			{
				text: "Get going",
				items: [
					{ text: "Start here", link: "/" },
					{ text: "Install the planning app", link: "/install" },
					{ text: "Make a game without the app", link: "/quick-game" },
				],
			},
			{
				text: "Plan in the app",
				items: [
					{ text: "Capture an idea", link: "/ideas" },
					{ text: "Idea to concept to game", link: "/idea-to-game" },
					{ text: "Plan a game", link: "/plan" },
					{ text: "Goals, milestones and gates", link: "/goals-gates" },
					{ text: "Agent modes and review", link: "/agent-modes" },
				],
			},
			{
				text: "Build, test, ship",
				items: [
					{ text: "Work with a coding agent", link: "/coding-agent" },
					{ text: "Kits and the Studio", link: "/kits-studio" },
					{ text: "Playtest and feedback", link: "/playtest" },
					{ text: "Release a game", link: "/release" },
				],
			},
			{
				text: "Reference",
				items: [{ text: "Commands, formats, fixes", link: "/reference" }],
			},
		],
		socialLinks: [{ icon: "github", link: repo }],
		footer: {
			message:
				'Source-available under the terms in <a href="https://github.com/sloppipe/sloppipe/blob/main/LICENSE">LICENSE</a>.',
		},
		docFooter: { prev: "Previous", next: "Next" },
	},
});
