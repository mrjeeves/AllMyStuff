# Mapped-drive platform and transfer verification

## Release/platform matrix

CI covers the shared node and desktop backend on all five native release
targets: Windows x64, macOS ARM64/x64, and Linux ARM64/x64 (Ubuntu 22.04 floor).
It exercises unit tests and loopback SMB negotiation. Unix jobs also mount with
the native SMB client and verify sparse data beyond 4 GiB, mutation and cleanup.
Windows drive creation still needs the manual check below.
Install matching node and desktop builds on both endpoints. The GUI reuses an
already-running Always On node, so opening a development GUI alone does not
replace that node. Update/restart the installed node through the normal AMS
controls before testing; record the running node build as well as the GUI build.
Use the following matrix for manual runtime acceptance; record the exact build,
OS version, package type, and CPU for both endpoints. A passing build does not
mark a runtime row as passed.

| Source | Windows receiver (SMB) | macOS receiver (SMB) | Linux receiver (SMB) |
| --- | --- | --- | --- |
| Windows | Manual | Manual | Manual |
| macOS | Manual | Manual | Manual |
| Linux | Manual | Manual | Manual |

For each receiving OS, cover both shipped CPU architectures where applicable.
On Linux, include a `.deb` installation, an RPM installation on an RPM-based
distribution, and AppImage/portable installation. The kernel CIFS client must
be available. Debian/RPM packages must provide polkit/pkexec; portable users need
the same host authorization facility. Authorize the one-shot mount from the
user node. A hardened service's private mount namespace must fail clearly
instead of reporting an invisible desktop mount. New mappings use no rclone or
FUSE helper. Check missing kernel/client authorization errors too.
On macOS, verify Auto creates the ordinary user mount location and allows the
native NetFS consent dialog when required. Approve it, then check the mounted
volume appears in Finder. Also verify cancellation preserves the recovery
lease and existing volumes. CI uses a prepared volume under `/Volumes` to test
the native client unattended; it does not exercise the consent dialog.
Use a disposable subfolder for read/write/seek/rename/delete, reconnect,
revocation, source capacity, and a >4 GiB round trip with hash comparison. Clean
each pair's test copies before moving on. A successful sparse large-offset test
is not a full multi-gigabyte two-machine transfer result.

Windows 10, Windows 11 before 24H2, and a non-elevated receiver without the AMS
service must return a clear compatibility/privilege error before migrating an
existing Cloud Files mapped-drive alias. iOS/Android do not provide native drive
mounts. Mobile Files Browser/Fleetfiles testing is a separate transfer surface;
the Android shell-only CI build does not verify the embedded node engine.

## Windows SMB acceptance

Use a build containing this change on both the source and receiver. Windows
receivers need Windows 11 24H2 / Server 2025 or later, the installed AMS service
or an elevated node, and a signed-in user. Source folders can be hosted on
Windows, macOS, or Linux. No Windows share, local account, driver, firewall
rule, WinFsp, or rclone installation is needed.

1. Record the existing Z: mapping and its contents. Keep Z: mapped to its
   existing SMB share throughout the test. Record any other occupied letters.
2. In AMS, map an authorized source folder with **Auto**. Expect Y: when Z:
   is occupied and Y: is free. Otherwise expect the next free letter. Choose
   an explicitly occupied letter and expect an error with the existing drive
   intact. Choose a known free letter and verify the exact letter in Explorer
   and both AMS windows after the receiver confirms the mount. Try typing the
   free letter in both uppercase and lowercase, without a colon. Repeat from
   the source and the receiver, including a Windows source's secondary volume.
   Repeat with an existing disconnected mapping still assigned to its letter
   (do not unmap it). Auto must skip it even when its server is unreachable.
   No letter is generically reserved, and stale AMS bookkeeping must not hold
   an otherwise free letter. Lower-letter exhaustion is covered automatically;
   do not remove real mappings or volumes to manufacture that case manually.
3. Compare its capacity with the actual source volume. It should report the
   source filesystem, rather than the receiver's C: capacity.
4. In a new disposable test subfolder, copy a file larger than 4 GiB in each
   direction. Compare source and destination lengths and `Get-FileHash` SHA-256
   values. Exercise seeking beyond 4 GiB with a suitable application. Keep the
   original source file intact.
5. Create, edit, rename, and delete small files and nested directories in that
   disposable subfolder. Verify changes at the source, including external
   source edits becoming visible in the mapped drive. Check that sibling
   folders outside the granted root remain inaccessible.
6. Disconnect/reconnect the source or restart AMS. I/O should fail while the
   source is unreachable and recover through the saved mapping relationship.
   Z: must remain intact. Explicit unmap or share revocation should close the
   private SMB endpoint and remove only this AMS mapping.
7. Open Fleetfiles separately. Its Cloud Files placeholders, hydration, and
   synchronization should still work. It should not become an SMB drive.
8. For a prior Cloud Files mapped folder, verify unsent journal entries block
   migration with the recovery path shown. After recovering those edits, verify
   the old drive alias/provider registration is removed and SMB is used. Old
   cache directories and journals must remain available for recovery.
9. Remove only the disposable test copies and test subfolder. Check Z: again.

Automated checks cover SMB negotiation, required signing, encryption
capability, private endpoint lifecycle, credential redaction, native endpoint
ownership, and the existing occupied-letter selection behavior. The full
Windows mapping and two-machine transfer checks above are manual.

## Windows Cloud Files on a mapped source

Run the Windows unit tests with `cargo test --locked --lib smb_drives::` in
`node`. On an isolated Windows test account with NTFS and the Cloud Files
filter, run `cargo test --locked --lib native_filter_reads_beyond_four_gib -- --ignored`.
This fixture creates a temporary sync root and drive alias. Its provider
blocks implicit hydration. The mapped-drive check verifies that a listing
and stat leave the test file online-only and that a seek returns the
expected bytes and materializes that range.

On a test machine, check a real provider separately with a Windows Always
On host and an existing, authorized receiver. Use a disposable file with
known bytes. Leave the file online-only and turn off preview panes. List
the folder, check the size and confirm no contents downloaded. From the
mapped drive read a small range near the end first, then the start. Compare
both ranges with the known bytes. Confirm downloads happen on the host,
the pin has not changed, and a neighboring untouched file stays online-only.
Repeat with the provider disconnected and an uncached file. Expect a read
error, then a successful retry after reconnection. Repeat with another
Windows Cloud Files provider and a receiver without that provider installed.

## Performance verification

The receiver uses its OS SMB client. AMS still wraps the stream in 40 KiB
chunks over the reliable mesh media channel. Base64 adds roughly one-third
to the byte count before JSON, mesh, and SMB framing. The tunnel closes a
connection if its socket writer cannot drain the bounded inbound queue.
SMB leases are disabled to keep external source edits visible. The Linux
CIFS mount also disables client file and attribute caching, which can increase
round trips for small files and directory-heavy work.

Run the same disposable workloads on a direct LAN path and a forced TURN path.
Record throughput in each direction for a hashed file larger than 4 GiB.
Record median and 95th-percentile directory listing and open times across
repeated runs on a nested small-file tree. Record endpoint CPU use, transfer
errors, and whether a simultaneous remote console stays responsive. Use the
same source storage and test data for comparisons. A loopback mount and a
sparse seek past 4 GiB establish interoperability and addressing.
Two-machine runs establish throughput and responsiveness.
