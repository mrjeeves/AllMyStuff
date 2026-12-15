#!/usr/bin/env bash
# Run only on disposable GitHub VMs. The binaries may come from the Intel
# cross-build, so all platform setup and signing happen on the test host.
set -euo pipefail
helper_binary=$1
test_binary=$2
if [[ "$RUNNER_OS" == "macOS" ]]; then
  # Match release identity. Apple Silicon's linker signs ad hoc;
  # Intel's unsigned cargo executables need the explicit step.
  codesign --force --sign - "$helper_binary"
  codesign --force --sign - "$test_binary"
  codesign --verify --strict "$helper_binary"
  # Fresh headless VMs may not have loaded Apple's built-in SMB
  # filesystem yet. Load the OS component, as Linux does for cifs;
  # the actual mount still runs as the unprivileged desktop user.
  sudo /usr/bin/kmutil load --bundle-identifier com.apple.filesystems.smbfs
  sudo /usr/bin/kmutil showloaded --bundle-identifier com.apple.filesystems.smbfs
fi
test_name=unix_smb_mount::tests::native_smb_client_reads_and_writes_beyond_four_gib
if [[ "$RUNNER_OS" == "Linux" ]]; then
  sudo modprobe cifs
  sudo env ALLMYSTUFF_TEST_NATIVE_SMB_HELPER="$helper_binary" "$test_binary" --exact "$test_name" --ignored --test-threads=1 --nocapture
else
  # NetFS authorizes custom locations with UI. Prepare one empty
  # standard volume so unattended CI needs no consent dialog;
  # mounting and all file I/O still run as the ordinary user.
  fixture="/Volumes/AMS SMB CI ${GITHUB_RUN_ID}"
  sudo install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$fixture"
  trap 'if [[ -e "$fixture" ]]; then sudo rmdir "$fixture"; fi' EXIT
  export ALLMYSTUFF_TEST_NATIVE_SMB_MOUNT="$fixture"
  if ! ALLMYSTUFF_TEST_NATIVE_SMB_HELPER="$helper_binary" "$test_binary" --exact "$test_name" --ignored --test-threads=1 --nocapture; then
    id
    stat -f 'Console owner: %Su (%u)' /dev/console
    ls -l /dev/nsmb* 2>/dev/null || true
    # Only this disposable fixture runs here. Redact generated
    # credentials if an OS diagnostic happens to include one.
    sudo /usr/bin/log show --last 1m --style compact --info --debug \
      --predicate '(process == "kernel" OR process == "NetAuthSysAgent" OR process == "NetAuthAgent" OR process == "allmystuff-serve") AND (eventMessage CONTAINS[c] "smb" OR eventMessage CONTAINS[c] "mount")' \
      | sed -E 's/[[:xdigit:]]{64}/<redacted>/g' | tail -80 || true
    exit 1
  fi
fi
