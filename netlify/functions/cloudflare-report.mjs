/**
 * Netlify Scheduled Function: weekly Cloudflare Web Analytics report via Gmail.
 * Runs on schedule (@weekly = Sundays 00:00 UTC), the same as the Umami report it replaces. Skips itself unless the
 * analytics provider (ANALYTICS_PROVIDER or PUBLIC_ANALYTICS_PROVIDER) includes Cloudflare.
 *
 * Counts the production host only, with Cloudflare's bot filter (see lib/cloudflareAnalytics.mjs).
 *
 * Env (Netlify):
 *   CF_ANALYTICS_TOKEN (secret), CF_ACCOUNT_ID, CF_SITE_TAG
 *   CF_PRODUCTION_HOST (optional, default bangsluke-portfolio.netlify.app), CF_DASHBOARD_URL (optional)
 *   GMAIL_USER, GMAIL_APP_PASSWORD, EMAIL_RECIPIENT, EMAIL_SENDER (optional)
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import {
	addDays,
	cfConfigFromEnv,
	cfTopSafe,
	cfTotals,
	parseAnalyticsProvider,
	providerIncludesCloudflare,
	ymd,
} from './lib/cloudflareAnalytics.mjs';

const DEFAULT_HOSTS = ['bangsluke-portfolio.netlify.app'];

const EMAIL_COLORS = {
	pageBg: '#f4f6f8',
	cardBg: '#ffffff',
	border: '#d6dde6',
	rowAlt: '#eef2f6',
	rowBase: '#ffffff',
	text: '#171717',
	textMuted: '#5f6b7a',
	headerNavyDark: '#132238',
	headerNavyMid: '#1e3352',
	headerNavyLight: '#2c4a6e',
	navyAccent: '#4a7a9b',
	goldAccent: '#e8a838',
};

const FONT = 'font-family:Montserrat,Arial,sans-serif;';

/** Project order and blog publish dates, written at build time by scripts/generate-umami-report-content.mjs. */
function loadReportContent() {
	try {
		const dir = path.dirname(fileURLToPath(import.meta.url));
		return JSON.parse(readFileSync(path.join(dir, 'umami-report-content.json'), 'utf8'));
	} catch {
		return { projectSlugToOrder: {}, blogSlugToPubDate: {} };
	}
}

function escapeHtml(s) {
	return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const stripeBg = i => (i % 2 === 0 ? EMAIL_COLORS.rowAlt : EMAIL_COLORS.rowBase);
const fmt = n => Math.round(Number(n) || 0).toLocaleString('en-GB');

function trend(curr, prev) {
	if (curr > prev) return '<span style="color:#16a34a;font-size:14px;">&#9650;</span>';
	if (curr < prev) return '<span style="color:#dc2626;font-size:14px;">&#9660;</span>';
	return `<span style="color:${EMAIL_COLORS.textMuted};">&#8212;</span>`;
}

function formatDate(dateYmd) {
	const d = new Date(`${dateYmd}T12:00:00Z`);
	if (Number.isNaN(d.getTime())) return String(dateYmd);
	const weekday = d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
	const month = d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
	return `${weekday} ${String(d.getUTCDate()).padStart(2, '0')} ${month} ${d.getUTCFullYear()}`;
}

function th(label, align = 'left') {
	return `<th style="background-color:${EMAIL_COLORS.headerNavyLight};color:#fff;padding:10px 14px;${FONT}font-size:12px;font-weight:700;text-align:${align};letter-spacing:0.5px;">${label}</th>`;
}

function row(cells, i, last, opts = {}) {
	const border = last ? '' : `border-bottom:1px solid ${EMAIL_COLORS.border};`;
	return `<tr style="background-color:${stripeBg(i)};">${cells
		.map((c, j) => {
			const align = j === 0 ? 'left' : opts.center?.includes(j) ? 'center' : 'right';
			const weight = j === 1 ? 'font-weight:700;' : '';
			const color = j === 2 ? EMAIL_COLORS.textMuted : EMAIL_COLORS.text;
			return `<td style="padding:9px 14px;${FONT}font-size:13px;color:${color};${weight}${border}text-align:${align};">${c}</td>`;
		})
		.join('')}</tr>`;
}

function emptyRow(cols, text = 'No data') {
	return `<tr><td colspan="${cols}" style="padding:12px 14px;${FONT}font-size:13px;color:${EMAIL_COLORS.textMuted};text-align:center;">${text}</td></tr>`;
}

function table(headers, rowsHtml) {
	return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid ${EMAIL_COLORS.border};border-radius:6px;overflow:hidden;border-collapse:collapse;">
		<thead><tr>${headers.join('')}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
}

function section(title, inner, note = '') {
	return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
		<tr><td style="padding:20px 28px 0;"><div style="${FONT}font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${EMAIL_COLORS.goldAccent};margin-bottom:12px;padding-bottom:8px;border-bottom:2px solid ${EMAIL_COLORS.border};">${title}</div></td></tr>
		<tr><td style="padding:0 28px 8px;">${inner}${note ? `<p style="margin:8px 0 0;${FONT}font-size:11px;color:${EMAIL_COLORS.textMuted};line-height:1.5;">${note}</p>` : ''}</td></tr>
	</table>`;
}

/** Rows of [label, this week, prev week, trend] for a top list against the week before. */
function comparisonRows(curr, prev, labelFn, metric = 'visits') {
	if (!curr.length) return emptyRow(4);
	const prevMap = new Map(prev.map(r => [r.value, r[metric]]));
	return curr
		.map((r, i) => {
			const p = prevMap.get(r.value) || 0;
			return row([labelFn(r.value), fmt(r[metric]), fmt(p), trend(r[metric], p)], i, i === curr.length - 1, { center: [3] });
		})
		.join('');
}

const slugOf = (p, prefix) => (p || '').replace(prefix, '').replace(/\/$/, '');

export default async () => {
	const provider = parseAnalyticsProvider(process.env.ANALYTICS_PROVIDER || process.env.PUBLIC_ANALYTICS_PROVIDER);
	if (!providerIncludesCloudflare(provider)) {
		console.log(`cloudflare-report: skipped (analytics provider is ${provider})`);
		return new Response(JSON.stringify({ skipped: true, provider }), { status: 200 });
	}

	const cf = cfConfigFromEnv(process.env, { hosts: DEFAULT_HOSTS });
	const to = process.env.EMAIL_RECIPIENT;
	const from = process.env.EMAIL_SENDER || process.env.GMAIL_USER;
	const user = process.env.GMAIL_USER;
	const pass = process.env.GMAIL_APP_PASSWORD;
	if (cf.missing.length || !to || !user || !pass) {
		const missing = [...cf.missing, ...(!to ? ['EMAIL_RECIPIENT'] : []), ...(!user ? ['GMAIL_USER'] : []), ...(!pass ? ['GMAIL_APP_PASSWORD'] : [])];
		console.error(`cloudflare-report: missing env: ${missing.join(', ')}`);
		return new Response(JSON.stringify({ error: 'Missing configuration' }), { status: 500 });
	}

	const content = loadReportContent();
	const slugToOrder = content.projectSlugToOrder || {};
	const blogSlugToPubDate = content.blogSlugToPubDate || {};

	// The last 7 complete UTC days, and the 7 before them.
	const end = addDays(ymd(Date.now()), -1);
	const start = addDays(end, -6);
	const prevEnd = addDays(start, -1);
	const prevStart = addDays(prevEnd, -6);

	try {
		const [curr, prev, pathsC, pathsP, countriesC, countriesP, refC, refP] = await Promise.all([
			cfTotals(cf, start, end),
			cfTotals(cf, prevStart, prevEnd),
			cfTopSafe(cf, start, end, 'requestPath', 200),
			cfTopSafe(cf, prevStart, prevEnd, 'requestPath', 200),
			cfTopSafe(cf, start, end, 'countryName', 8),
			cfTopSafe(cf, prevStart, prevEnd, 'countryName', 50),
			cfTopSafe(cf, start, end, 'refererHost', 8),
			cfTopSafe(cf, prevStart, prevEnd, 'refererHost', 50),
		]);

		const perVisit = t => (t.visits ? (t.pageviews / t.visits).toFixed(1) : '0.0');
		const trafficRows = [
			row(['Visits', fmt(curr.visits), fmt(prev.visits), trend(curr.visits, prev.visits)], 0, false, { center: [3] }),
			row(['Page views', fmt(curr.pageviews), fmt(prev.pageviews), trend(curr.pageviews, prev.pageviews)], 1, false, { center: [3] }),
			row(['Page views per visit', perVisit(curr), perVisit(prev), trend(Number(perVisit(curr)), Number(perVisit(prev)))], 2, true, { center: [3] }),
		].join('');

		const dayRows = curr.days
			.map((d, i) => row([formatDate(d.date), fmt(d.visits), fmt(d.pageviews)], i, i === curr.days.length - 1))
			.join('');

		const pick = (rows, prefix) => rows.filter(r => r.value.startsWith(prefix) && slugOf(r.value, prefix));
		const byPageviews = (a, b) => b.pageviews - a.pageviews;
		const projectsC = pick(pathsC, '/projects/').sort(byPageviews).slice(0, 10);
		const projectsP = pick(pathsP, '/projects/');
		const blogC = pick(pathsC, '/blog/posts/').sort(byPageviews).slice(0, 10);
		const blogP = pick(pathsP, '/blog/posts/');
		const topPagesC = [...pathsC].sort(byPageviews).slice(0, 10);

		const projectRows = projectsC.length
			? projectsC
					.map((r, i) => {
						const slug = slugOf(r.value, '/projects/');
						const ord = slugToOrder[slug];
						const p = projectsP.find(x => x.value === r.value)?.pageviews || 0;
						return row(
							[escapeHtml(slug), ord == null ? '—' : String(ord), fmt(r.pageviews), fmt(p), trend(r.pageviews, p)],
							i,
							i === projectsC.length - 1,
							{ center: [1, 4] }
						);
					})
					.join('')
			: emptyRow(5);

		const blogRows = blogC.length
			? blogC
					.map((r, i) => {
						const slug = slugOf(r.value, '/blog/posts/');
						const pub = blogSlugToPubDate[slug] ? formatDate(String(blogSlugToPubDate[slug]).slice(0, 10)) : '—';
						const p = blogP.find(x => x.value === r.value)?.pageviews || 0;
						return row([escapeHtml(slug), pub, fmt(r.pageviews), fmt(p), trend(r.pageviews, p)], i, i === blogC.length - 1, {
							center: [4],
						});
					})
					.join('')
			: emptyRow(5);

		const periodLabel = `${formatDate(start)} to ${formatDate(end)}`;
		const sampled = curr.sampled || prev.sampled ? ' Cloudflare sampled some of these days, so the figures are estimates.' : '';
		const hostsLabel = escapeHtml(cf.hosts.filter(h => !h.startsWith('www.')).join(', '));

		const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Portfolio Site - Cloudflare Weekly Report</title></head>
<body style="margin:0;padding:0;background-color:${EMAIL_COLORS.pageBg};${FONT}color:${EMAIL_COLORS.text};">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${EMAIL_COLORS.pageBg};padding:24px 0;">
    <tr><td align="center" style="padding:0 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;background-color:${EMAIL_COLORS.cardBg};border-radius:8px;overflow:hidden;border:1px solid ${EMAIL_COLORS.border};">
        <tr><td style="width:100%;padding:0;">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:linear-gradient(135deg,${EMAIL_COLORS.headerNavyDark} 0%,${EMAIL_COLORS.headerNavyMid} 40%,${EMAIL_COLORS.headerNavyLight} 100%);border-radius:8px 8px 0 0;">
            <tr><td style="padding:24px 28px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td style="vertical-align:middle;padding-right:16px;width:64px;"><img src="https://bangsluke-assets.netlify.app/images/project-logos/Portfolio-Site-V2.png" alt="Portfolio Site" width="48" height="48" style="display:block;border-radius:8px;" /></td>
                <td style="vertical-align:middle;">
                  <div style="${FONT}font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#aabdd4;margin-bottom:4px;">Portfolio Site V2</div>
                  <div style="${FONT}font-size:20px;font-weight:700;color:#ffffff;line-height:1.2;">Cloudflare Weekly Report</div>
                </td>
              </tr></table>
            </td></tr>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:${EMAIL_COLORS.headerNavyDark};border-bottom:3px solid ${EMAIL_COLORS.goldAccent};">
            <tr><td style="padding:10px 12px;text-align:center;"><a href="${escapeHtml(cf.dashboardUrl)}" style="${FONT}font-size:11px;font-weight:600;color:#dfe8f2;text-decoration:underline;">Cloudflare Web Analytics</a></td></tr>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;"><tr>
            <td style="padding:14px 28px 0;${FONT}font-size:12px;color:${EMAIL_COLORS.textMuted};">
              Period: <strong>${periodLabel}</strong> (the last 7 full UTC days), against the 7 days before. Counts ${hostsLabel} only, with bots left out.
            </td>
          </tr></table>
          ${section(
						'Traffic',
						table([th('Metric'), th('This Week', 'right'), th('Prev. Week', 'right'), th('Trend', 'center')], trafficRows),
						'A visit is counted when someone arrives from another site or a direct link. Cloudflare has no unique visitors (it uses no cookies).' + sampled
					)}
          ${section('Day by Day', table([th('Day (UTC)'), th('Visits', 'right'), th('Page views', 'right')], dayRows))}
          ${section(
						'Most Visited Project Pages',
						table(
							[th('Project'), th('portfolioOrder', 'center'), th('Page views', 'right'), th('Prev.', 'right'), th('Trend', 'center')],
							projectRows
						),
						'Project page views stand in for the Umami "Project click" counts, which Cloudflare can\'t measure.'
					)}
          ${section(
						'Most Visited Blog Posts',
						table([th('Post'), th('Published'), th('Page views', 'right'), th('Prev.', 'right'), th('Trend', 'center')], blogRows)
					)}
          ${section(
						'Top Pages',
						table(
							[th('Path'), th('Page views', 'right'), th('Prev.', 'right'), th('Trend', 'center')],
							comparisonRows(topPagesC, pathsP, v => escapeHtml(v || '(unknown)'), 'pageviews')
						)
					)}
          ${section(
						'Top Countries',
						table(
							[th('Country'), th('Visits', 'right'), th('Prev.', 'right'), th('Trend', 'center')],
							comparisonRows(countriesC, countriesP, v => escapeHtml(v || 'Unknown'))
						)
					)}
          ${section(
						'Top Referrers',
						table(
							[th('Referrer'), th('Visits', 'right'), th('Prev.', 'right'), th('Trend', 'center')],
							comparisonRows(refC, refP, v => escapeHtml(v || '(direct / none)'))
						)
					)}
          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-top:1px solid ${EMAIL_COLORS.border};margin-top:16px;">
            <tr><td style="padding:16px 28px;${FONT}font-size:12px;color:${EMAIL_COLORS.textMuted};line-height:1.5;">
              Cloudflare can't measure click events, so the North Star and engagement tables from the Umami report aren't here.
              <em>Automated by Netlify Scheduled Function (cloudflare-report).</em>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

		const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
		await transporter.sendMail({ from, to, subject: `Portfolio Site - Cloudflare Weekly Report (${periodLabel})`, html });
		console.log('cloudflare-report: email sent');
		return new Response(JSON.stringify({ ok: true, visits: curr.visits, pageviews: curr.pageviews }), {
			status: 200,
			headers: { 'Content-Type': 'application/json' },
		});
	} catch (err) {
		console.error('cloudflare-report error:', err);
		return new Response(JSON.stringify({ error: err.message }), { status: 500 });
	}
};

export const config = {
	schedule: '@weekly',
};
