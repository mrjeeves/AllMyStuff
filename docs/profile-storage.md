# Device credentials and recovery

## Desktop and Always On

AMS uses MyOwnMesh's local profile. Existing installations keep their current
storage until you opt in from the MyOwnMesh CLI. Check the profile with
`myownmesh identity storage`. Take a private backup of the whole profile
before changing it.

1. Update every local client and service using the same profile. An older
   device across the network can remain on its current release. An older
   application reading converted files on this machine cannot.
2. Confirm the service account and profile directory. Stop all profile
   readers. Follow the [MyOwnMesh enrollment steps](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SECRET-STORAGE.md)
   with `--backend auto`. Store the recovery file and passphrase separately.
3. If verification is pending, start the installed services. The supervised
   node and its paired MyOwnMesh executable must both open the proposed
   key. Check `myownmesh identity storage`. If the check fails, keep the
   active profile and use `myownmesh identity cancel-protection` before
   retrying. A GUI launch alone cannot approve the change.
4. Once verified, stop all profile readers, run
   `myownmesh identity finish-protection`, then restart. Check the device
   ID, owner, fleet and Chat archive before retiring the old backup.
5. Stop the services before making a new backup. Include hidden files,
   especially the header in `.secrets`, `allmystuff-ownership.json`,
   `.secrets/ams-chat.key` and the Chat database. The recovery file alone
   cannot recreate these records.

Always On checks the active profile before installing or restarting. Windows
uses machine DPAPI. Restrict access to the profile to trusted users and the
service. Linux system units use a host credential delivered by systemd.
User units require systemd user credential support or a manually supplied
credential. Keep portable storage on unsupported hosts, including macOS
services that could require a login Keychain prompt. Per-user services
retain their existing login requirements.

### Unattended access release check

Use a disposable machine with an independent way back in. Compare the same
device before and after enrollment from a second, authorized device.

- Reboot Windows and connect before local sign-in. Confirm the same device
  ID and fleet permissions. Sign in through the normal OS screen.
- Lock and reconnect. Exercise a UAC consent prompt, cancel it and check
  that the desktop returns. Sign out, reconnect and sign in again.
- Restart Always On with the GUI closed. Verify the same device comes
  back without a credential prompt, including with internet access off
  on a shared LAN. Confirm an unauthorized device still cannot connect.
- On Linux, verify service startup and identity continuity without an
  unlocked desktop keyring. Screen access still depends on the OS session.

The node seals its ownership record, including the fleet key, roster and
claim code, the first time it opens an enrolled profile. A locked or invalid
record stops startup. Restore access to the original credential store.
Do not clear the profile to retry. Chat keeps the existing SQLCipher key
and changes its wrapper only after verifying the database. If that check
fails, keep the original archive, key and machine together while recovering
Chat. Other AMS features remain available.

## Browser and Home Screen

The first launch upgrades the existing IndexedDB signing key without changing
the public device ID. New keys are non-exportable from creation. The browser
signs peer proofs and TLS transcripts with WebCrypto. Each connection has
its own TLS instance and shares the compiled code. The app caches these
modules with the rest of the offline shell.

Saved fleet credentials and private ICE server settings are sealed with
non-exportable AES-GCM keys in IndexedDB. This limits accidental disclosure
and ordinary key export. Code running on the same origin can still ask the
browser to sign or decrypt. Protect the browser profile and the origin that
serves the app. Close older tabs and reopen the updated app together.

Clearing site data or losing the browser profile can lose this device. Keep
another authorized owner available to approve a replacement. A native
MyOwnMesh recovery file cannot restore a browser identity. Existing browser
Chat keys keep their separate storage format.
