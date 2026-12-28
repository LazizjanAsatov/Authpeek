# AuthPeek 1.3.1 release

- **Whitelisted IPs can't be bypassed with the password.** In 1.3.0 anyone who knew the vault password could add their own IP or turn the list off from any network, or restore a backup without the list. Now the list only changes on a network that is on it (`writePolicy` in `extension/lib/vault.js`), a list without the current network is refused, and backups carry the list.
- **"Fill codes automatically" is off by default.** Saved settings are kept, so existing users who changed any setting keep it on.
- Permissions unchanged from 1.3.0.

## Known limits

- 1.3.0 doesn't enforce the rule: update every computer that uses the vault.
- Backups made before 1.3.1 don't carry the list. AuthPeek 1.3.0 and older can't restore a backup that does.
- If every listed address changes, the codes can't be opened again. This is deliberate.
- Someone on a listed network with the password can still change the list or export keys.

## Not tested

- A real second network (tests simulate the public IP). Steps: `planning/qa-manual-test.md`, "Whitelist checks".
