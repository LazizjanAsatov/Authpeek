// Which accounts belong to which website.
// Auto-fill only ever uses sites the user explicitly linked; issuer-name guesses are
// shown as suggestions in the popup, never filled automatically (phishing protection).

export function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

// May a code go to this page? Over plain http anyone on the network can pose as the site and
// read what is typed, so only https, or a page on this computer itself (local development).
export function isSecureUrl(url) {
  const host = hostOf(url);
  if (!host) return false;
  return /^https:/i.test(String(url).trim()) || host === 'localhost' || host.endsWith('.localhost') ||
    host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

export const siteForHost = (host) => host.replace(/^www\./, '');

export function siteMatches(site, host) {
  return host === site || host.endsWith(`.${site}`);
}

export function accountsForHost(accounts, host) {
  return accounts.filter((a) => (a.sites || []).some((s) => siteMatches(s, host)));
}

// Linked to this very site (www aside), not just to a parent domain. Automatic filling needs
// this: on some domains (sites.google.com) anyone can publish a page under a linked parent.
export const linkedExactly = (account, host) => (account.sites || []).includes(siteForHost(host));

function issuerTokens(issuer) {
  const words = String(issuer || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const tokens = new Set();
  if (words.length) tokens.add(words.join(''));
  if (words[0]?.length >= 3) tokens.add(words[0]);
  return tokens;
}

export function suggestedAccounts(accounts, host) {
  const labels = new Set(host.split(/[.-]/));
  const linked = new Set(accountsForHost(accounts, host).map((a) => a.id));
  return accounts.filter((a) => !linked.has(a.id) && [...issuerTokens(a.issuer)].some((t) => labels.has(t)));
}

// The account's linked site that covers this host (e.g. github.com for gist.github.com).
export function linkedSiteFor(account, host) {
  return (account.sites || []).find((s) => siteMatches(s, host)) ?? null;
}
