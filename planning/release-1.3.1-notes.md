# AuthPeek 1.3.1 release

- **Whitelisted IPs can't be bypassed with the password.** In 1.3.0 anyone who knew the vault password could add their own IP or turn the list off from any network, or restore a backup without the list. Now the list only changes on a network that is on it (`writePolicy` in `extension/lib/vault.js`), a list without the current network is refused, and backups carry the list.
- **"Fill codes automatically" is off by default.** Saved settings are kept, so existing users who changed any setting keep it on.
- **Off a listed network nothing can be changed**: accounts can't be edited or deleted, nor the password changed.
- **A longer lock time or "Never" takes the password.** Before, anyone at the computer could choose it, even while locked.
- **No filling on plain http pages**, except localhost.
- **Automatic filling only on the exact linked site.** A subdomain takes one click, which links it.
- **Periods outside 15 to 300 seconds are refused** when adding an account.
- Permissions unchanged from 1.3.0.

## Known limits

- 1.3.0 doesn't enforce the rule: update every computer that uses the vault.
- Backups made before 1.3.1 don't carry the list. AuthPeek 1.3.0 and older can't restore a backup that does.
- If every listed address changes, the codes can't be opened again. This is deliberate.
- Someone on a listed network with the password can still change the list or export keys.

- If someone may have set "Never" before the update, check Settings → Security on each computer.

## Not tested

- A real second network (tests simulate the public IP). Steps: `planning/qa-manual-test.md`, "Whitelist checks".
