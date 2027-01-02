#!/usr/bin/env bash
# Desktop fetches a daemon release. Native, browser and mobile builds
# compile protocol code from the same tag and must resolve the same commit.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIN="$(tr -d '[:space:]' < "$ROOT/.myownmesh-rev")"
MODE="${1:-sync}"
SOURCE='git+https://github.com/mrjeeves/MyOwnMesh'
fail() { echo "error: $*" >&2; exit 1; }

case "$MODE" in
  sync|--check|--check-preview) ;;
  *) fail "usage: $0 [--check|--check-preview]" ;;
esac

[[ "$PIN" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.-]+)?$ ]] \
  || fail ".myownmesh-rev contains invalid release pin '$PIN'"

# Only PR validation can test a companion MoM change before a tag exists.
# Release validation always requires the daemon tag and refuses a preview.
FIELD=tag
if [[ -f "$ROOT/.myownmesh-preview" ]]; then
  if [[ "$MODE" == --check-preview ]]; then
    PIN="$(tr -d '[:space:]' < "$ROOT/.myownmesh-preview")"
    [[ "$PIN" =~ ^[0-9a-f]{40}$ ]] || fail "invalid MyOwnMesh preview commit"
    FIELD=rev
  elif [[ "$MODE" == --check ]]; then
    fail "replace the MoM preview with a released daemon tag before publishing"
  fi
fi

# A stale rev dependency or a second version must fail, even when another
# package in the workspace points at the expected tag.
locked_source() {
  local lock="$1"
  [[ -f "$lock" ]] || return 1
  awk -v repo="$SOURCE" -v pin="$PIN" -v field="$FIELD" '
    { sub(/\r$/, "") }
    index($0, "source = \"" repo) == 1 {
      if (index($0, "source = \"" repo "?" field "=" pin "#") != 1) exit 1
      if (field == "rev" && $0 != "source = \"" repo "?rev=" pin "#" pin "\"") exit 1
      if (found && $0 != found) exit 1
      found = $0
    }
    END { if (!found) exit 1; print found }
  ' "$lock"
}

sync_manifest() {
  local manifest="$1" package
  shift
  if [[ "$MODE" == "sync" ]]; then
    tmp="${manifest}.tmp.$$"
    trap 'rm -f "$tmp"' EXIT
    awk -v pin="$PIN" '
      /^(myownmesh(-core|-protocol|-signaling|-secrets)?|interceptor|turn|webrtc-mdns|webrtc-util) = .*(tag|rev) = "/ {
        sub(/(tag|rev) = "[^"]+"/, "tag = \"" pin "\"")
      }
      { print }
    ' "$manifest" > "$tmp"
    mv "$tmp" "$manifest"
    trap - EXIT
  fi
  for package in "$@"; do
    awk -v name="$package" -v tag="$PIN" -v field="$FIELD" '
      index($0, name " = ") == 1 && index($0, field " = \"" tag "\"") { found = 1 }
      END { exit !found }
    ' "$manifest" || fail "$manifest does not pin $package to .myownmesh-rev ($PIN)"
  done
}

sync_workspace() {
  local manifest="$1" lock="$2" package
  shift 2
  sync_manifest "$manifest" "$@"
  if [[ "$lock" == "$ROOT/node/Cargo.lock" || "$lock" == "$ROOT/Cargo.lock" || "$lock" == "$ROOT/gui/src-tauri/Cargo.lock" ]]; then
    set -- "$@" myownmesh-secrets
  fi
  if [[ "$MODE" == "sync" ]] && ! locked_source "$lock" >/dev/null; then
    # Cargo updates all crates from the same Git source together.
    cargo update --manifest-path "$manifest" --workspace
  fi
  local source
  source="$(locked_source "$lock")" || fail "$lock disagrees with .myownmesh-rev ($PIN)"
  # Ignore unused patches and reject registry copies shadowing the pinned crates.
  for package in "$@"; do
    awk -v source="$source" -v name="$package" '
      { sub(/\r$/, "") }
      /^\[\[/ { pkg = /^\[\[package\]\]/; selected = 0 }
      pkg && $0 == "name = \"" name "\"" { selected = 1; seen++ }
      selected && $0 == source { pinned++ }
      END { exit !(seen == 1 && pinned == 1) }
    ' "$lock" || fail "$lock must resolve $package only from MyOwnMesh $PIN"
  done
}

sync_manifest "$ROOT/crates/allmystuff-service/Cargo.toml" myownmesh-secrets
# Update both manifests in the node workspace before Cargo resolves either one.
sync_manifest "$ROOT/node/Cargo.toml" myownmesh-protocol myownmesh-secrets
sync_workspace "$ROOT/node/lan/Cargo.toml" "$ROOT/node/Cargo.lock" \
  myownmesh-signaling myownmesh-protocol
sync_workspace "$ROOT/gui/src-tauri/Cargo.toml" "$ROOT/gui/src-tauri/Cargo.lock" \
  myownmesh-protocol
sync_workspace "$ROOT/gui/mobile/Cargo.toml" "$ROOT/gui/mobile/Cargo.lock" \
  myownmesh myownmesh-core interceptor turn webrtc-mdns webrtc-util
sync_workspace "$ROOT/crates/allmystuff-browser-core/Cargo.toml" "$ROOT/Cargo.lock" \
  myownmesh-protocol
sync_workspace "$ROOT/crates/browser-tls/Cargo.toml" "$ROOT/crates/browser-tls/Cargo.lock" myownmesh-protocol
[[ "$(locked_source "$ROOT/Cargo.lock")" == "$(locked_source "$ROOT/crates/browser-tls/Cargo.lock")" ]] \
  || fail "browser TLS and browser core resolve different MyOwnMesh commits for $PIN"
[[ "$(locked_source "$ROOT/Cargo.lock")" == "$(locked_source "$ROOT/gui/mobile/Cargo.lock")" ]] \
  || fail "browser and mobile resolve different MyOwnMesh commits for $PIN"

[[ "$(locked_source "$ROOT/Cargo.lock")" == "$(locked_source "$ROOT/node/Cargo.lock")" ]] \
  || fail "browser and LAN bridge resolve different MyOwnMesh commits for $PIN"
[[ "$(locked_source "$ROOT/Cargo.lock")" == "$(locked_source "$ROOT/gui/src-tauri/Cargo.lock")" ]] \
  || fail "browser and desktop resolve different MyOwnMesh commits for $PIN"
echo "pinned Cargo locks agree with MyOwnMesh $PIN"
