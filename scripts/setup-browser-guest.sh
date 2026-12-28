#!/bin/bash
# Run as root only inside the newly provisioned AMS-Browser distribution.
set -euo pipefail
[[ "$(id -u)" == 0 && "$WSL_DISTRO_NAME" == AMS-Browser && "$(uname -m)" == x86_64 ]]
export DEBIAN_FRONTEND=noninteractive
if ! id amsbrowser >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash amsbrowser
fi
cat >/etc/wsl.conf <<'CONF'
[boot]
systemd=false
[automount]
enabled=false
mountFsTab=false
[interop]
enabled=false
appendWindowsPath=false
[user]
default=amsbrowser
CONF

apt-get -o Acquire::Retries=3 update
apt-get install -y --no-install-recommends ca-certificates curl gnupg ffmpeg \
    xvfb xauth xdotool openbox dbus pulseaudio pulseaudio-utils fonts-liberation \
    fonts-noto-color-emoji fonts-noto-core python3
# Keep the vendor's scoped source after Chrome takes ownership of updates.
if [[ ! -e /etc/apt/sources.list.d/google-chrome.sources ]]; then
# Use only the current Linux Packages Signing Authority, scoped to Chrome.
keys="$(mktemp -d)"
trap 'rm -f "$keys/key.asc"' EXIT
curl -fsSL --retry 3 https://dl.google.com/linux/linux_signing_key.pub -o "$keys/key.asc"
gpg --batch --homedir "$keys" --import "$keys/key.asc"
gpg --batch --homedir "$keys" --export EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796 >/usr/share/keyrings/ams-google.gpg
test -s /usr/share/keyrings/ams-google.gpg
echo 'deb [arch=amd64 signed-by=/usr/share/keyrings/ams-google.gpg] https://dl.google.com/linux/chrome/deb/ stable main' >/etc/apt/sources.list.d/google-chrome.list
# Keep package updates on the scoped key above.
mkdir -p /etc/default
printf 'repo_add_once="false"\nrepo_reenable_on_distupgrade="false"\n' >/etc/default/google-chrome
apt-get -o Acquire::Retries=3 update
fi
apt-get install -y --no-install-recommends google-chrome-stable
google-chrome-stable --version
ffmpeg -hide_banner -encoders 2>/dev/null | grep 'libx264 '
touch /etc/ams-browser-v1
apt-get clean
