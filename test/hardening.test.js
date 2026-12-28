// Holes found in the 1.3.1 review, each with the way it was reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, NEVER } from '../extension/lib/vault.js';
import { createGate } from '../extension/lib/gate.js';
import { createAttempts } from '../extension/lib/attempts.js';
import { parseOtpauthUri } from '../extension/lib/otpauth.js';
import { codesForWindow } from '../extension/lib/share.js';
import { isSecureUrl } from '../extension/lib/sites.js';
import { manualPickPatch } from '../extension/lib/identity.js';

const PW = 'fixture-pw';
const account = { issuer: 'Bank', label: '', secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1', sites: ['bank.example'] };

function area() {
  const d = {};
  return {
    d,
    get: async (k) => structuredClone(k === null ? d : Object.fromEntries([k].flat().filter((x) => x in d).map((x) => [x, d[x]]))),
    set: async (o) => void Object.assign(d, structuredClone(o)),
    remove: async (k) => [k].flat().forEach((x) => delete d[x]),
  };
}

function setup() {
  const env = { sync: area(), session: area(), local: area(), ip: '203.0.113.7' };
  const check = {
    check: async ({ entries }) => {
      if (!env.ip) return { allowed: false, reason: 'error' };
      const allowed = !entries.length || entries.some((e) => e.value === env.ip);
      return { allowed, reason: allowed ? 'ok' : 'not-listed' };
    },
  };
  env.open = (session = area()) => createVault({ sync: env.sync, session, local: env.local, iterations: 1000, check });
  env.vault = env.open(env.session);
  return env;
}

// ---------- 1. a network that isn't listed can't damage the vault ----------

test('off the list, the password, accounts and links can not be changed or deleted', async () => {
  const env = setup();
  await env.vault.setup(PW);
  await env.vault.addAccounts([account]);
  await env.vault.setPolicy(PW, { entries: [{ value: env.ip, note: '' }] });
  const [{ id }] = await env.vault.listAccounts();
  const before = structuredClone(env.sync.d);

  for (const ip of ['198.51.100.9', null]) {
    env.ip = ip; // elsewhere, then unable to check
    await assert.rejects(env.vault.changePassword(PW, 'outsider-pw'), /whitelisted network|check your network/i);
    await assert.rejects(env.vault.deleteAccount(id), /whitelisted network|check your network/i);
    await assert.rejects(env.vault.updateAccount(id, { sites: ['evil.example'] }), /whitelisted network|check your network/i);
  }
  assert.deepEqual(env.sync.d, before);

  env.ip = '203.0.113.7';
  await env.vault.updateAccount(id, { label: 'me' });
  await env.vault.changePassword(PW, 'new-fixture-pw');
  await env.vault.deleteAccount(id);
  assert.equal((await env.vault.listAccounts()).length, 0);
});

test('without a list nothing changes: edits need no network', async () => {
  const env = setup();
  env.ip = null;
  await env.vault.setup(PW);
  await env.vault.addAccounts([account]);
  await env.vault.deleteAccount((await env.vault.listAccounts())[0].id);
  await env.vault.changePassword(PW, 'new-fixture-pw');
});

// ---------- 2. asking for the password less often takes the password ----------

test('a longer lock time or "Never" needs the password, locked or not', async () => {
  const env = setup();
  await env.vault.setup(PW);
  for (const lock of [false, true]) {
    if (lock) await env.vault.lock();
    for (const lockMinutes of [30, 0, NEVER]) {
      await assert.rejects(env.vault.saveSettings({ lockMinutes }), /password/i);
      await assert.rejects(env.vault.saveSettings({ lockMinutes }, 'wrong'), /wrong password/i);
    }
  }
  assert.equal((await env.vault.getSettings()).lockMinutes, 15);
  await env.vault.unlock(PW);
  assert.equal(env.local.d.vaultKey, undefined);
  assert.equal(await env.open().isUnlocked(), false);
});

test('with the password it is saved; a stricter time and other settings need none', async () => {
  const env = setup();
  await env.vault.setup(PW);
  await env.vault.saveSettings({ lockMinutes: NEVER }, PW);
  assert.equal(await env.open().isUnlocked(), true);
  await env.vault.saveSettings({ theme: 'dark', lockMinutes: NEVER }); // the same value isn't a change
  await env.vault.saveSettings({ lockMinutes: 5 });
  assert.equal(env.local.d.vaultKey, undefined);
});

test('nonsense lock times and "Never" before there is a vault are refused', async () => {
  const env = setup();
  await assert.rejects(env.vault.saveSettings({ lockMinutes: NEVER }));
  await env.vault.setup(PW);
  for (const lockMinutes of [NaN, -2, 1.5, '5', null]) await assert.rejects(env.vault.saveSettings({ lockMinutes }, PW));
});

// ---------- 3 and 4. where codes may go ----------

function gateFor(sites) {
  return createGate({
    vault: {
      isSetUp: async () => true, isUnlocked: async () => true, touch: async () => {},
      getSettings: async () => ({ autoFill: true }), listAccounts: async () => [{ ...account, id: 'a', sites }],
    },
    networkAccess: async () => ({ allowed: true }),
    attempts: createAttempts({ storage: area(), now: Date.now }),
    codeNow: async () => ({ code: '123456', step: 1, secondsLeft: 9 }),
    runtimeId: 'x',
  });
}
const auto = (gate, url) => gate.onContentMessage({ type: 'otp:found' }, { id: 'x', url, tab: { id: 1 }, frameId: 0 });

test('no code goes to a plain http page, automatically or by hand', async () => {
  const gate = gateFor(['bank.example']);
  const http = 'http://bank.example/login';
  for (const r of [
    await auto(gate, http),
    await gate.resolveForUrl(http),
    await gate.resolveAccount(account, http),
    await gate.onContentMessage({ type: 'otp:fill-suggested' }, { id: 'x', url: http, tab: { id: 1 }, frameId: 0 }),
  ]) {
    assert.equal(r.status, 'insecure');
    assert.equal(r.code, undefined);
  }
  assert.equal((await auto(gate, 'http://other.example/')).status, 'none'); // unlinked sites still learn nothing
  assert.equal((await auto(gate, 'https://bank.example/login')).status, 'fill');
});

test('isSecureUrl: https, or this computer itself', () => {
  for (const u of ['https://a.example/', 'http://localhost:3000/', 'http://app.localhost/', 'http://127.0.0.1:8/', 'http://[::1]/']) assert.equal(isSecureUrl(u), true, u);
  for (const u of ['http://a.example/', 'http://localhost.evil.example/', 'http://127.0.0.1.evil.example/', 'http://192.168.1.1/', 'ftp://a.example/', 'nope', undefined]) assert.equal(isSecureUrl(u), false, String(u));
});

test('automatic only on the exact linked site; a subdomain takes one click, which links it', async () => {
  const gate = gateFor(['bank.example']);
  const sub = 'https://pages.bank.example/';
  const r = await auto(gate, sub);
  assert.equal(r.status, 'choose');
  assert.equal(r.code, undefined);
  assert.equal((await gate.resolveForUrl(sub)).status, 'fill'); // the user's own click
  assert.deepEqual(manualPickPatch(account, 'pages.bank.example', '').sites, ['bank.example', 'pages.bank.example']);
  assert.equal((await auto(gateFor(['bank.example', 'pages.bank.example']), sub)).status, 'fill');
  assert.equal((await auto(gateFor(['bank.example']), 'https://www.bank.example/')).status, 'fill');
});

// ---------- 5. periods ----------

test('only sensible periods are accepted, and a share link never computes endless codes', async () => {
  const link = (p) => `otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=${p}`;
  for (const p of ['0.000001', '1', '14', '30.5', '301', 'Infinity', '-30', 'x']) assert.throws(() => parseOtpauthUri(link(p)), /period/i, p);
  for (const p of ['15', '30', '60', '300']) assert.equal(parseOtpauthUri(link(p)).period, Number(p));
  await assert.rejects(codesForWindow({ ...account, period: 0.000001 }, Date.now(), 5), /period/i);
});
