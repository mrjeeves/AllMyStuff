# Device credentials and recovery

## Desktop and Always On

AMS uses MyOwnMesh's local profile. Existing installations keep their current
storage until you opt in from the MyOwnMesh CLI. Check the profile with
`myownmesh identity storage`. Take a private backup of the whole profile
before changing it.

1. Update every local client and service using the same profile. An older
   device across the network can remain on its current release. An older
   application reading converted files on this machine cannot.
2. Check which account and profile directory the service uses. Stop AMS,
   MyOwnMesh and their clients, then follow the
   [MyOwnMesh enrollment steps](https://github.com/mrjeeves/MyOwnMesh/blob/main/docs/SECRET-STORAGE.md).
   Keep the recovery file and passphrase separately.
3. Restart under the real service account. Check the device ID, owner,
   fleet and Chat archive. Check the service logs for migration errors
   before retiring old keys or moving devices.
4. For a new backup, stop the services again and copy the whole protected
   directory, including hidden files. Retain the header in `.secrets`,
   `allmystuff-ownership.json`, `.secrets/ams-chat.key` and the Chat database.
   The encrypted recovery file by itself cannot recreate these records.

For unattended Windows startup, machine DPAPI can be shared between the
service and desktop. Restrict filesystem access to trusted users and the
service. For unattended Linux startup, both services and maintenance tools
need the same systemd credential. Login keyrings and user DPAPI are suitable
only when all processes have access at startup. Rehearse a cold boot before
relying on remote access. No internet connection or runtime passphrase is
required with an available local provider.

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
