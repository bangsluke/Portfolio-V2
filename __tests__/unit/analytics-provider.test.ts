import {
	cloudflareBeaconConfig,
	cloudflareBeaconLoaderScript,
	DEFAULT_CF_PRODUCTION_HOSTS,
	parseAnalyticsProvider,
	parseProductionHosts,
	shouldLoadCloudflareBeacon,
	providerIncludesCloudflare,
	providerIncludesUmami,
} from '../../src/utils/analytics-provider';

describe('analytics provider switch', () => {
	it('defaults to cloudflare when unset, blank or unknown', () => {
		expect(parseAnalyticsProvider(undefined)).toBe('cloudflare');
		expect(parseAnalyticsProvider('')).toBe('cloudflare');
		expect(parseAnalyticsProvider('plausible')).toBe('cloudflare');
	});

	it('turns the right scripts on for each value', () => {
		expect([providerIncludesCloudflare('cloudflare'), providerIncludesUmami('cloudflare')]).toEqual([true, false]);
		expect([providerIncludesCloudflare('umami'), providerIncludesUmami('umami')]).toEqual([false, true]);
		expect([providerIncludesCloudflare('both'), providerIncludesUmami('both')]).toEqual([true, true]);
		expect([providerIncludesCloudflare('none'), providerIncludesUmami('none')]).toEqual([false, false]);
		expect(parseAnalyticsProvider(' UMAMI ')).toBe('umami');
	});

	it('builds the beacon config with SPA tracking on', () => {
		expect(JSON.parse(cloudflareBeaconConfig('abc123'))).toEqual({ token: 'abc123', spa: true });
	});

	it('parses production hosts, falling back to the default', () => {
		expect(parseProductionHosts(undefined)).toEqual([...DEFAULT_CF_PRODUCTION_HOSTS]);
		expect(parseProductionHosts('https://www.Example.com/x, b.netlify.app')).toEqual(['example.com', 'b.netlify.app']);
	});

	it('only loads the beacon on a production host and never in an automated browser', () => {
		const hosts = ['bangsluke-portfolio.netlify.app'];
		expect(shouldLoadCloudflareBeacon('bangsluke-portfolio.netlify.app', false, hosts)).toBe(true);
		expect(shouldLoadCloudflareBeacon('bangsluke-portfolio.netlify.app', true, hosts)).toBe(false);
		expect(shouldLoadCloudflareBeacon('deploy-preview-3--bangsluke-portfolio.netlify.app', false, hosts)).toBe(false);
		expect(shouldLoadCloudflareBeacon('localhost', false, hosts)).toBe(false);
	});

	it('builds a loader script that adds the beacon only when allowed', () => {
		const script = cloudflareBeaconLoaderScript('tok', ['example.com']);
		const run = (hostname: string, webdriver: boolean) => {
			const added: Array<{ src?: string; attrs: Record<string, string> }> = [];
			const el = {
				attrs: {} as Record<string, string>,
				setAttribute(k: string, v: string) {
					this.attrs[k] = v;
				},
			};
			const doc = { createElement: () => el, head: { appendChild: (n: typeof el) => added.push(n) } };
			new Function('navigator', 'location', 'document', script)({ webdriver }, { hostname }, doc);
			return added;
		};
		const added = run('example.com', false);
		expect(added).toHaveLength(1);
		expect(added[0].src).toBe('https://static.cloudflareinsights.com/beacon.min.js');
		expect(JSON.parse(added[0].attrs['data-cf-beacon'])).toEqual({ token: 'tok', spa: true });
		expect(run('example.com', true)).toHaveLength(0);
		expect(run('preview.example.com', false)).toHaveLength(0);
	});
});
