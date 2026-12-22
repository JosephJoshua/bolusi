#!/usr/bin/env bash
# One-time preparation of a fresh Ubuntu 24.04 VPS (docs/production.md "First setup"). Safe to run
# again: each step skips what is already there. Run as root:
#   curl -fsSL https://raw.githubusercontent.com/JosephJoshua/bolusi/main/deploy/setup-host.sh | bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
. /etc/os-release
[ "$VERSION_ID" = 24.04 ] || echo "warning: written for Ubuntu 24.04, this is $PRETTY_NAME" >&2

APP_DIR=/srv/bolusi/app
ETC_DIR=/etc/bolusi
NODE_MAJOR=22
REPO_URL=${BOLUSI_REPO:-https://github.com/JosephJoshua/bolusi.git}

echo "== packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq postgresql-16 pgbackrest caddy git curl gnupg openssl xz-utils ufw unattended-upgrades

echo "== Node.js $NODE_MAJOR (nodejs.org build, checksum verified)"
if ! node --version 2>/dev/null | grep -q "^v$NODE_MAJOR\."; then
  arch=$(uname -m | sed -e 's/x86_64/x64/' -e 's/aarch64/arm64/')
  base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  tmp=$(mktemp -d)
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  file=$(grep -o "node-v[0-9.]*-linux-$arch.tar.xz" "$tmp/SHASUMS256.txt" | head -n 1)
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf /opt/node && mkdir -p /opt/node
  tar -xJf "$tmp/$file" -C /opt/node --strip-components=1 --no-same-owner
  rm -rf "$tmp"
  for bin in node npm npx corepack; do ln -sf "/opt/node/bin/$bin" "/usr/local/bin/$bin"; done
fi
corepack enable --install-directory /usr/local/bin

echo "== swap (builds need it on a 4 GB machine)"
if [ -z "$(swapon --show)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile
  if swapon /swapfile; then
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else
    rm -f /swapfile
    echo "warning: this machine refuses swap; builds may run out of memory below 4 GB" >&2
  fi
fi

echo "== user and directories"
id bolusi > /dev/null 2>&1 || useradd --system --home-dir /var/lib/bolusi --create-home --shell /usr/sbin/nologin bolusi
# The checkout and build belong to root: root runs its scripts, so the server user must not be
# able to change them.
install -d -m 0755 /srv/bolusi
install -d -m 0700 -o bolusi -g bolusi /var/lib/bolusi/system-keys
install -d -m 0700 -o bolusi -g bolusi /var/lib/bolusi/copies
install -d -m 0750 -o root -g bolusi "$ETC_DIR"
[ -d "$APP_DIR/.git" ] || git clone --quiet "$REPO_URL" "$APP_DIR"

echo "== PostgreSQL"
install -m 0644 "$APP_DIR/deploy/postgresql.conf" /etc/postgresql/16/main/conf.d/bolusi.conf
systemctl restart postgresql
runuser -u postgres -- psql -XAtq -c "SELECT 1 FROM pg_database WHERE datname = 'bolusi'" | grep -q 1 ||
  runuser -u postgres -- createdb bolusi

echo "== configuration"
if [ ! -e "$ETC_DIR/server.env" ]; then
  sed -e "s#^PAYMENT_SECRETS_KEY=.*#PAYMENT_SECRETS_KEY=$(openssl rand -base64 32)#" \
    "$APP_DIR/deploy/server.env.template" > "$ETC_DIR/server.env"
  chown root:bolusi "$ETC_DIR/server.env" && chmod 0640 "$ETC_DIR/server.env"
fi
if [ ! -e "$ETC_DIR/backup-passphrase" ]; then
  (umask 077 && openssl rand -base64 32 > "$ETC_DIR/backup-passphrase")
  new_passphrase=1
fi
if [ ! -e "$ETC_DIR/backup.env" ]; then
  install -m 0600 "$APP_DIR/deploy/backup.env.template" "$ETC_DIR/backup.env"
fi

echo "== firewall: SSH, HTTP and HTTPS only"
ufw allow OpenSSH > /dev/null
ufw allow 80/tcp > /dev/null
ufw allow 443/tcp > /dev/null
ufw --force enable > /dev/null

echo
echo "Host ready. Next (docs/production.md): fill in $ETC_DIR/server.env and $ETC_DIR/backup.env,"
echo "then: $APP_DIR/deploy/deploy.sh main"
if [ "${new_passphrase:-}" = 1 ]; then
  echo
  echo "Save the backup passphrase in your password manager NOW. Without it no backup can be read:"
  echo "  cat $ETC_DIR/backup-passphrase"
fi
