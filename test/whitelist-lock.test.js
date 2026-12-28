// With a whitelist set, a network that isn't on it can't change the list, turn it off, or get
// round it with a backup, even with the right password.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault } from '../extension/lib/vault.js';
import { createNetCheck } from '../extension/lib/netcheck.js';
import { networkAccess } from '../extension/lib/access.js';
import { encryptBackup, decryptBackup } from '../extension/lib/crypto.js';
import { suggestEntry, CHANGE_WARNING } from '../extension/lib/whitelist-ui.js';

const OFFICE = '203.0.113.7';
const HOME = '198.51.100.9';
const PW = 'fixture-pw';
const entry = (value) => ({ value, note: '' });
const accounts = [{ issuer: 'GitHub', label: 'me', secret: 'JBSWY3DPEHPK3PXP' }];

function area() {
  const d = {};
  return {
    d,
    get: async (k) => structuredClone(k === null ? d : Object.fromEntries([k].flat().filter((x) => x in d).map((x) => [x, d[x]]))),
    set: async (o) => void Object.assign(d, structuredClone(o)),
    remove: async (k) => [k].flat().forEach((x) => delete d[x]),
  };
}

// One computer: its own session, local storage and network; `sync` may be shared.
function computer(ip, sync = area()) {
  const net = { ip };
  const session = area();
  const check = createNetCheck({
    storage: session,
    fetch: async () => {
      if (!net.ip) throw new Error('offline');
      await net.during?.();
      return { text: async () => `ts=1\nip=${net.ip}\n` };
    },
  });
  const vault = createVault({ sync, session, local: area(), iterations: 1000, check });
  return { vault, net, sync, access: () => networkAccess(vault, { check, force: true }) };
}

async function officeVault() {
  const office = computer(OFFICE);
  await office.vault.setup(PW);
  await office.vault.addAccounts(accounts);
  await office.vault.setPolicy(PW, { entries: [entry(OFFICE)] });
  return office;
}

test('off the list, the password can not add an IP, replace the list or turn it off', async () => {
  const office = await officeVault();
  const home = computer(HOME, office.sync);
  await home.vault.unlock(PW);
  const before = structuredClone(office.sync.d.meta);
  for (const entries of [[entry(OFFICE), entry(HOME)], [entry(HOME)], []]) {
    await assert.rejects(home.vault.setPolicy(PW, { entries }), /only be changed from a whitelisted network/i);
  }
  assert.deepEqual(office.sync.d.meta, before);
  assert.equal((await home.access()).allowed, false);
});

test('when the network can not be checked, the list can not be changed', async () => {
  const office = await officeVault();
  office.net.ip = null;
  await assert.rejects(office.vault.setPolicy(PW, { entries: [] }), /couldn.t check your network/i);
});

test('a cached answer from the office is not reused for a change made elsewhere', async () => {
  const office = await officeVault();
  await office.access();
  office.net.ip = HOME; // the laptop went home within the 30 s cache
  await assert.rejects(office.vault.setPolicy(PW, { entries: [] }), /whitelisted network/i);
});

test('a vault without a network check fails closed', async () => {
  const office = await officeVault();
  const bare = createVault({ sync: office.sync, session: area(), local: area(), iterations: 1000 });
  await assert.rejects(bare.setPolicy(PW, { entries: [] }), /couldn.t check your network/i);
});

test('on the list, it can be extended and turned off', async () => {
  const office = await officeVault();
  await office.vault.setPolicy(PW, { entries: [entry(OFFICE), entry(HOME)] });
  const home = computer(HOME, office.sync);
  await home.vault.unlock(PW);
  assert.equal((await home.access()).allowed, true);
  await office.vault.setPolicy(PW, { entries: [] });
  assert.equal((await home.access()).reason, 'off');
});

test('a list without the current network is refused, the first one too (it would lock everyone out)', async () => {
  const office = await officeVault();
  await assert.rejects(office.vault.setPolicy(PW, { entries: [entry(HOME)] }), /lock you out/i);
  const fresh = computer(HOME);
  await fresh.vault.setup(PW);
  await assert.rejects(fresh.vault.setPolicy(PW, { entries: [entry(OFFICE)] }), /lock you out/i);
  assert.equal((await fresh.access()).reason, 'off');
});

test('a list that synced in during the network check is not overwritten', async () => {
  const office = await officeVault();
  const other = computer(OFFICE, office.sync);
  await other.vault.unlock(PW);
  let once = true;
  office.net.during = async () => {
    if (!once) return;
    once = false;
    await other.vault.setPolicy(PW, { entries: [entry(OFFICE), entry('203.0.113.8')] });
  };
  await assert.rejects(office.vault.setPolicy(PW, { entries: [] }), /changed on another computer/i);
  assert.equal((await other.vault.getPolicy()).entries.length, 2);
});

test('a rolled-back list still protects itself', async () => {
  const office = await officeVault();
  const old = structuredClone(office.sync.d.meta);
  await office.vault.setPolicy(PW, { entries: [entry(OFFICE), entry('203.0.113.8')] });
  office.sync.d.meta = old;
  office.net.ip = HOME;
  await assert.rejects(office.vault.setPolicy(PW, { entries: [] }), /whitelisted network/i);
  office.net.ip = OFFICE;
  await office.vault.setPolicy(PW, { entries: [entry(OFFICE)] });
  assert.equal((await office.access()).allowed, true);
});

const backupOf = async (office) =>
  decryptBackup(PW, await encryptBackup(PW, accounts, 1000, (await office.vault.getPolicy()).entries));

test('a backup carries the list: off the list it restores nothing', async () => {
  const backup = await backupOf(await officeVault());
  assert.deepEqual(backup, { accounts, entries: [entry(OFFICE)] });
  const fresh = computer(HOME);
  await assert.rejects(fresh.vault.checkRestore(backup), /only be restored on/i); // before a vault is made
  await fresh.vault.setup('other-pw');
  await assert.rejects(fresh.vault.restore(backup), /only be restored on/i);
  assert.equal((await fresh.vault.listAccounts()).length, 0);
});

test('on the list a backup restores with its list, so codes stay off other networks', async () => {
  const backup = await backupOf(await officeVault());
  const laptop = computer(OFFICE);
  await laptop.vault.setup('other-pw');
  assert.deepEqual(await laptop.vault.restore(backup), { added: 1, duplicates: 0, listRestored: true });
  laptop.net.ip = HOME;
  assert.equal((await laptop.access()).allowed, false);
  await assert.rejects(laptop.vault.setPolicy('other-pw', { entries: [] }), /whitelisted network/i);
});

test('restoring keeps a list the vault already has', async () => {
  const office = await officeVault();
  const backup = await backupOf(office);
  await office.vault.setPolicy(PW, { entries: [entry(OFFICE), entry(HOME)] });
  assert.equal((await office.vault.restore(backup)).listRestored, false);
  assert.equal((await office.vault.getPolicy()).entries.length, 2);
});

test('a backup without a list restores anywhere, as before', async () => {
  const backup = await decryptBackup(PW, await encryptBackup(PW, accounts, 1000));
  const fresh = computer(null);
  await fresh.vault.setup('other-pw');
  assert.deepEqual(await fresh.vault.restore(backup), { added: 1, duplicates: 0, listRestored: false });
});

test('"Add my current IP" avoids short-lived IPv6 addresses', () => {
  assert.equal(suggestEntry(['2001:db8:1:2:aaaa:bbbb:cccc:dddd', OFFICE]), OFFICE);
  assert.equal(suggestEntry(['2001:db8:1:2:aaaa:bbbb:cccc:dddd']), '2001:db8:1:2::/64');
  assert.equal(suggestEntry(['2001:db8::5']), '2001:db8:0:0::/64');
  assert.equal(suggestEntry([]), '');
  assert.match(CHANGE_WARNING, /even with the password/);
});
