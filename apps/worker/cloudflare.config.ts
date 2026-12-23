import { bindings, defineConfig, triggers } from "cf/config";

// A template. Replace every value marked CHANGE ME before you deploy: the resource ids, the hostname and the email addresses.
export default defineConfig({
	worker: {
		name: "tape",
		compatibilityDate: "2026-12-10",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "src/entry.ts",
		workersDev: true,
		observability: {
			enabled: true,
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: true,
		},
		triggers: [
			triggers.scheduled({
				schedule: "*/15 * * * *",
			}),
			triggers.scheduled({
				schedule: "0 */6 * * *",
			}),
			// One message is one collection, a manual refresh or a due event from the cron tick.
			triggers.queue({
				name: "tape-refresh",
				maxBatchSize: 1,
				maxConcurrency: 2,
				maxRetries: 5,
			}),
		],
		env: {
			// The key for whichever price source your collector adapter uses. Unset, collection reports that no provider is configured.
			KERNEL_API_KEY: bindings.secret(),
			AUTH_SECRET: bindings.secret(),
			ENVIRONMENT: bindings.text("production"),
			COLLECTOR_ENABLED: bindings.text("false"),
			COLLECTOR_VERSION: bindings.text("0.2.0"),
			ALERT_EMAIL_FROM: bindings.text("alerts@example.com"), // CHANGE ME
			ALERT_EMAIL_TO: bindings.text("owner@example.com"), // CHANGE ME
			PUBLIC_HOSTNAME: bindings.text("tape.example.com"), // CHANGE ME
			AUTH_EMAIL_FROM: bindings.text("alerts@example.com"), // CHANGE ME
			ADMIN_EMAILS: bindings.text("owner@example.com"), // CHANGE ME
			SIGNUPS: bindings.text("closed"),
			COLLECTION_QUEUE: bindings.queue({
				name: "tape-refresh",
			}),
			DB: bindings.d1({
				name: "tape",
				id: "11111111-1111-4111-8111-111111111111", // CHANGE ME
			}),
			// The in-app chat needs Workers AI, an AI Gateway named `tape` and a Flagship flag named `chat`. Without them it stays off.
			// Workers AI has no local stand-in: with this binding, `cf dev` needs a signed-in Cloudflare account and is billed for calls.
			// AI: bindings.ai({ dev: { remote: true } }),
			// FLAGS: bindings.flagship({ id: "CHANGE ME" }),
			// OAuth provider storage: registered apps, grants and tokens.
			OAUTH_KV: bindings.kv({
				id: "00000000000000000000000000000000", // CHANGE ME
			}),
			// Original profile pictures. Cloudflare Images shrinks them when they are served.
			AVATARS: bindings.r2({
				name: "tape-avatars",
			}),
			IMAGES: bindings.images(),
			ALERT_EMAIL: bindings.sendEmail({
				destinationAddress: "owner@example.com", // CHANGE ME
			}),
			AUTH_EMAIL: bindings.sendEmail({}),
			ASSETS: bindings.assets(),
		},
	},
});
