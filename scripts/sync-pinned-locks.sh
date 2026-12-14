#!/usr/bin/env bash
# Resolve every Cargo dependency represented by a repo pin, then prove the
# committed lock agrees.  The desktop/node MyOwnMesh dependency is a release
# sidecar rather than a Rust crate; the mobile workspace is the one Cargo lock
# that must resolve `.myownmesh-rev`.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIN="$(tr -d '[:space:]' < "$ROOT/.myownmesh-rev")"
MANIFEST="$ROOT/gui/mobile/Cargo.toml"
LOCK="$ROOT/gui/mobile/Cargo.lock"
MODE="${1:-sync}"

fail() { echo "error: $*" >&2; exit 1; }

case "$MODE" in
  sync|--check) ;;
  *) fail "usage: $0 [--check]" ;;
esac

[[ "$PIN" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.-]+)?$ ]] \
  || fail ".myownmesh-rev contains invalid release pin '$PIN'"

if [[ "$MODE" == "sync" ]]; then
  # `.myownmesh-rev` is the suite source of truth. A release must not rely
  # on somebody remembering to edit the mobile git dependencies and patches
  # after advancing it. Keep this rewrite deliberately narrow so it cannot
  # disturb unrelated manifest formatting or dependency options.
  tmp="${MANIFEST}.tmp.$$"
  trap 'rm -f "$tmp"' EXIT
  awk -v pin="$PIN" '
    /^(myownmesh(-core)?|interceptor|turn|webrtc-mdns|webrtc-util) = .*tag = "/ {
      sub(/tag = "[^"]+"/, "tag = \"" pin "\"")
    }
    { print }
  ' "$MANIFEST" > "$tmp"
  mv "$tmp" "$MANIFEST"
  trap - EXIT
fi

for package in myownmesh myownmesh-core interceptor turn webrtc-mdns webrtc-util; do
  grep -Eq "^${package} = .*tag = \"${PIN}\"" "$MANIFEST" \
    || fail "$MANIFEST does not pin $package to .myownmesh-rev ($PIN)"
done

lock_matches_pin() {
  [[ -f "$LOCK" ]] || return 1
  grep -q 'source = "git+https://github.com/mrjeeves/MyOwnMesh?tag=' "$LOCK" \
    && ! grep 'source = "git+https://github.com/mrjeeves/MyOwnMesh?tag=' "$LOCK" \
      | grep -Fvq "?tag=${PIN}#"
}

if [[ "$MODE" == "sync" ]] && ! lock_matches_pin; then
  # Cargo resolves all crates from this tagged git source together, including
  # the transitive services/signaling/updater packages recorded in the lock.
  cargo update --manifest-path "$MANIFEST" -p myownmesh -p myownmesh-core
fi

[[ -f "$LOCK" ]] || fail "$LOCK is missing"
source_count=0
while IFS= read -r source; do
  source_count=$((source_count + 1))
  [[ "$source" == *"?tag=${PIN}#"* ]] \
    || fail "$LOCK disagrees with .myownmesh-rev ($PIN): $source"
done < <(grep 'source = "git+https://github.com/mrjeeves/MyOwnMesh?tag=' "$LOCK" || true)
((source_count > 0)) || fail "$LOCK contains no pinned MyOwnMesh packages"

# Cargo can leave an unused patch in the lock while resolving WebRTC to the
# registry version. Only a real package entry counts, and no second copy
# may bypass the mDNS socket fix.
awk -v source="source = \"git+https://github.com/mrjeeves/MyOwnMesh?tag=${PIN}#" '
  /^\[\[/ { package = /^\[\[package\]\]/; mdns = 0 }
  package && /^name = "webrtc-mdns"/ { mdns = 1; seen++ }
  mdns && index($0, source) == 1 { patched++ }
  END { exit !(seen == 1 && patched == 1) }
' "$LOCK" || fail "$LOCK must resolve webrtc-mdns only from MyOwnMesh $PIN"

echo "pinned Cargo locks agree with MyOwnMesh $PIN"
