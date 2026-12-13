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
