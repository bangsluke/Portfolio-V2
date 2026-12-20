// node --test --experimental-test-module-mocks __tests__/functions/  (npm run test:functions)
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

const sent = [];
mock.module('nodemailer', {
	exports: { default: { createTransport: () => ({ sendMail: async msg => sent.push(msg) }) } },
});

const { default: report } = await import('../../netlify/functions/cloudflare-report.mjs');
const { default: umamiReport } = await import('../../netlify/functions/umami-report.mjs');

const groupsOf = groups => ({ data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: groups }] } } });

describe('cloudflare-report', () => {
	const saved = { ...process.env };
	const realFetch = globalThis.fetch;
	beforeEach(() => {
		sent.length = 0;
		Object.assign(process.env, {
			CF_ANALYTICS_TOKEN: 't',
			CF_ACCOUNT_ID: 'acc',
			CF_SITE_TAG: 'tag',
			GMAIL_USER: 'u@test',
			GMAIL_APP_PASSWORD: 'p',
			EMAIL_RECIPIENT: 'to@test',
		});
		delete process.env.ANALYTICS_PROVIDER;
		delete process.env.PUBLIC_ANALYTICS_PROVIDER;
	});
	afterEach(() => {
		process.env = { ...saved };
		globalThis.fetch = realFetch;
	});

	it('sends the email with project and blog pages, counting the production host only', async () => {
		const calls = [];
		globalThis.fetch = async (url, init) => {
			const body = JSON.parse(init.body);
			calls.push(body);
			let out = groupsOf([]);
			if (/dimensions \{ date \}/.test(body.query)) {
				const d = body.variables.filter.AND.find(c => c.date_geq).date_geq;
				out = groupsOf([{ count: 20, sum: { visits: 8 }, avg: { sampleInterval: 1 }, dimensions: { date: d } }]);
			} else if (/requestPath/.test(body.query)) {
				out = groupsOf([
					{ count: 7, sum: { visits: 3 }, dimensions: { requestPath: '/projects/dorkinians-website-v3/' } },
					{ count: 4, sum: { visits: 1 }, dimensions: { requestPath: '/blog/posts/hello/' } },
					{ count: 9, sum: { visits: 4 }, dimensions: { requestPath: '/' } },
				]);
			}
			return { ok: true, status: 200, text: async () => JSON.stringify(out) };
		};
		const res = await report();
		assert.equal(res.status, 200);
		assert.equal(sent.length, 1);
		const { subject, html } = sent[0];
		assert.match(subject, /^Portfolio Site - Cloudflare Weekly Report \(/);
		assert.match(html, /dorkinians-website-v3/);
		assert.match(html, /Most Visited Blog Posts/);
		assert.match(html, /bangsluke-portfolio\.netlify\.app only/);
		assert.equal(calls.length, 8);
		for (const c of calls) {
			const and = c.variables.filter.AND;
			assert.ok(and.some(x => x.bot === 0));
			assert.deepEqual(and.find(x => x.requestHost_in).requestHost_in, ['bangsluke-portfolio.netlify.app', 'www.bangsluke-portfolio.netlify.app']);
		}
	});

	it('skips itself when the provider is umami, and the Umami report skips when it is cloudflare', async () => {
		process.env.PUBLIC_ANALYTICS_PROVIDER = 'umami';
		assert.equal((await (await report()).json()).skipped, true);
		process.env.PUBLIC_ANALYTICS_PROVIDER = 'cloudflare';
		assert.equal((await (await umamiReport()).json()).skipped, true);
		delete process.env.PUBLIC_ANALYTICS_PROVIDER;
		assert.equal((await (await umamiReport()).json()).skipped, true);
		assert.equal(sent.length, 0);
	});

	it('fails clearly when settings are missing', async () => {
		delete process.env.CF_ACCOUNT_ID;
		assert.equal((await report()).status, 500);
		assert.equal(sent.length, 0);
	});
});
