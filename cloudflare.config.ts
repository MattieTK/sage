import { bindings, defineConfig, exports } from "cf/config";

import { adminEmailHash, assertDeployment, hostedAdminEmails, inWorkersBuilds, readInstance, localDb, buildFlag } from './config/instance.ts';

// Local development uses .dev.vars or an emulated Access identity (README → Develop).
const devIdentity = {
	email: process.env.SAGE_DEV_EMAIL ?? "ada@example.com",
	name: process.env.SAGE_DEV_NAME ?? "Ada Lovelace",
	groups: (process.env.SAGE_DEV_GROUPS ?? "engineering").split(",").filter(Boolean),
	idp: { id: "dev", type: "onetimepin" },
	user_uuid: "dev-" + (process.env.SAGE_DEV_EMAIL ?? "ada@example.com"),
};

export default defineConfig(({ isPreview, mode }) => {
	const site = readInstance();
	// cf also loads this file with no mode for account and provisioning commands.
	const production = !isPreview && mode !== "development" && (mode !== undefined || !!site);
	if (production && !site) throw new Error("Missing Sage instance configuration. See docs/setup.md.");
	// A branch preview may receive only the project name, with no instance
	// profile. Never use the local default for an unidentified CI project.
	const previewWorker = isPreview ? process.env.WRANGLER_CI_OVERRIDE_NAME ?? process.env.SAGE_PREVIEW_WORKER : undefined;
	if (isPreview && !site && inWorkersBuilds() && (!previewWorker || process.env.SAGE_DEPLOYMENT === "public"))
		throw new Error("Missing private Worker name for the branch preview.");
	const worker = site?.worker ?? previewWorker ?? "sage";
	if (site && (production || isPreview || inWorkersBuilds())) assertDeployment(site, isPreview);
	if (site?.compatibility && inWorkersBuilds() && mode === "development" && !isPreview)
		throw new Error("Hosted deployments cannot use development mode.");
	const target = site?.deployment ?? "private";
	const restricted = production && target === "private";
	const compat = site?.compatibility;
	const flag = (name: string) => buildFlag(site, name);
	const workersDev = !!site?.host.endsWith(".workers.dev");
	const admins = process.env.SAGE_INSTANCE_ADMINS ?? site?.admins?.join(",");
	const adminHashes = production ? hostedAdminEmails(site).map(adminEmailHash) : [];
	const staging = compat && target === "public" && flag("PUBLIC_STAGING") === "on";
	const quotas = flag("FILE_QUOTA_MB_OVERRIDES");
	const aliases = !compat ? [] : "legacyHost" in compat
		? [compat.legacyHost, ...Object.keys(compat.privateAliases).map(origin => new URL(origin).hostname),
			{ hostname: compat.preview, production: false, previews: true }]
		: [compat.publicAlias, compat.previousPublic];
	return {
		worker: {
			name: worker,
			compatibilityDate: "2026-10-01",
			compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
			entrypoint: "worker/index.ts",
			...(production && site ? {
				domains: workersDev ? [] : [site.host, ...aliases],
				workersDev,
				previewUrls: false,
			} : {}),
			observability: { enabled: true },
			assets: {
				notFoundHandling: "single-page-application",
				runWorkerFirst: restricted || ["/api/*", "/files/*", "/mcp", "/mcp/*", "/authorize", "/authorize/*", "/oauth/*", "/.well-known/*", "/diag", "/diag.html"],
			},
			access: mode === "development" && !isPreview && process.env.SAGE_DEV_ACCESS === "on" ? { dev: { aud: "sage-dev", identity: devIdentity } } : undefined,
			// Reach classes through exports (worker/objects.ts) so each Worker and branch preview
			// gets its own namespaces. A binding naming a production Worker would reach private data.
			exports: {
				WorkspaceDO: exports.durableObject({ storage: "sqlite" }),
				DirectoryDO: exports.durableObject({ storage: "sqlite" }),
				BackgroundAgentDO: exports.durableObject({ storage: "sqlite" }),
			},
			env: {
				ASSETS: bindings.assets(),
				...(adminHashes.length ? { INSTANCE_ADMIN_EMAIL_SHA256: bindings.text(adminHashes.join(',')) } : {}),
				...(!isPreview && admins ? { INSTANCE_ADMINS: bindings.text(admins) } : {}),
				...(!isPreview && flag("GITHUB_MCP") === "on" ? {
					GITHUB_MCP_CLIENT_ID: bindings.secret(),
					GITHUB_MCP_CLIENT_SECRET: bindings.secret(),
				} : {}),
				// deployed, this is a secret set by hand (docs/android.md): deploys keep secrets that aren't listed here
				...(mode === "development" && !isPreview && process.env.SAGE_DEV_REVIEW_LOGIN ? { REVIEW_LOGIN: bindings.text(process.env.SAGE_DEV_REVIEW_LOGIN) } : {}),
				...(!isPreview && quotas ? { FILE_QUOTA_MB_OVERRIDES: bindings.text(quotas) } : {}),
				OAUTH_KV: bindings.kv(production && site ? { id: site.kv } : {}),
				...(isPreview || site?.workersAI === false || flag("DEV_AI") === "off" ? {} : { AI: bindings.ai({ dev: { remote: true } }) }),
				...(isPreview ? {} : {
					DB: bindings.d1(site?.db ?? localDb),
					BETTER_AUTH_SECRET: bindings.secret(),
					...(!compat && restricted ? {} : {
						GITHUB_CLIENT_ID: bindings.secret(),
						...(staging ? {} : { GITHUB_CLIENT_SECRET: bindings.secret() }),
					}),
				}),
				...(production && site ? {
					DEPLOYMENT: bindings.text(target),
					CONTENT_KEY_SHA256: bindings.text(site.contentKey.sha256),
					CONTENT_KEY: bindings.secretsStoreSecret({
						storeId: site.contentKey.storeId,
						secretName: site.contentKey.secretName,
					}),
					PUBLIC_URL: bindings.text("https://" + site.host),
					...(site.analytics ? { ANALYTICS: bindings.analyticsEngineDataset({ name: site.analytics }) } : {}),
				} : {}),
				...(restricted && site ? {
					ACCESS_TEAM_DOMAIN: bindings.text(site.access!.teamDomain),
					ACCESS_AUD: bindings.text(site.access!.aud),
				} : {}),
				...(!production || !compat ? {} : "legacyHost" in compat ? {
					PRIVATE_ALIASES: bindings.text(JSON.stringify(compat.privateAliases)),
					LEGACY_URL: bindings.text("https://" + compat.legacyHost),
					LEGACY_ACCESS_AUD: bindings.text(compat.legacyAudience),
				} : { PREVIOUS_PUBLIC_URL: bindings.text("https://" + compat.previousPublic), PUBLIC_ALIAS: bindings.text("https://" + compat.publicAlias) }),
			},
		},
	};
});
