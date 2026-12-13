import {
	cloudflareBeaconConfig,
	parseAnalyticsProvider,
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
});
