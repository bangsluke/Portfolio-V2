/**
 * Which analytics provider the site uses: Cloudflare Web Analytics, Umami, both, or none.
 *
 * Set by PUBLIC_ANALYTICS_PROVIDER (build time, so redeploy after changing it). A missing or unknown value counts
 * as "cloudflare". The Umami script, `data-umami-event` attributes and `umami?.track` calls are kept: setting this to
 * "umami" (or "both") brings them back with no code change.
 */
export type AnalyticsProvider = 'cloudflare' | 'umami' | 'both' | 'none';

const PROVIDERS: readonly AnalyticsProvider[] = ['cloudflare', 'umami', 'both', 'none'];

export function parseAnalyticsProvider(value: string | undefined | null): AnalyticsProvider {
	const v = (value ?? '').trim().toLowerCase();
	return (PROVIDERS as readonly string[]).includes(v) ? (v as AnalyticsProvider) : 'cloudflare';
}

export function providerIncludesCloudflare(provider: AnalyticsProvider): boolean {
	return provider === 'cloudflare' || provider === 'both';
}

export function providerIncludesUmami(provider: AnalyticsProvider): boolean {
	return provider === 'umami' || provider === 'both';
}

export const CLOUDFLARE_BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

/** The data-cf-beacon attribute value. spa: true counts client-side navigations as page views. */
export function cloudflareBeaconConfig(token: string): string {
	return JSON.stringify({ token, spa: true });
}

/** The host(s) whose visits count. Deploy previews, branch deploys and localhost are left out. */
export const DEFAULT_CF_PRODUCTION_HOSTS: readonly string[] = ['bangsluke-portfolio.netlify.app'];

function normaliseHost(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/[/?#:].*$/, '')
		.replace(/^www\./, '');
}

/** Comma-separated hosts (PUBLIC_CF_PRODUCTION_HOST), lower-cased, without www. Empty means the default. */
export function parseProductionHosts(value: string | undefined | null): string[] {
	const hosts = (value ?? '')
		.split(',')
		.map(h => normaliseHost(h))
		.filter(Boolean);
	return hosts.length ? hosts : [...DEFAULT_CF_PRODUCTION_HOSTS];
}

/**
 * Whether this page load should send the beacon: only on a production host, and never in an automated browser
 * (Playwright, Puppeteer and Lighthouse set navigator.webdriver).
 */
export function shouldLoadCloudflareBeacon(
	hostname: string,
	webdriver: boolean | undefined,
	hosts: readonly string[]
): boolean {
	if (webdriver) return false;
	return hosts.includes(normaliseHost(hostname));
}

/** Inline script that adds the beacon only when shouldLoadCloudflareBeacon would say yes (checked in the browser). */
export function cloudflareBeaconLoaderScript(token: string, hosts: readonly string[]): string {
	const js = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
	return `(function(){try{if(navigator.webdriver)return;var h=location.hostname.toLowerCase().replace(/^www\\./,"");if(${js(hosts)}.indexOf(h)<0)return;var s=document.createElement("script");s.defer=true;s.src=${js(CLOUDFLARE_BEACON_SRC)};s.setAttribute("data-cf-beacon",${js(cloudflareBeaconConfig(token))});document.head.appendChild(s);}catch(e){}})();`;
}
