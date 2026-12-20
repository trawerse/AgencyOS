#!/usr/bin/env bash
# One-time setup of Trawerse ERP on a server whose own Nginx already serves other sites (docs/HETZNER.md).
# Run as root ON THE SERVER, from a copy of this folder (deploy/hetzner/). Safe to run again.
#   sudo bash setup-server.sh app.example.com you@example.com
#   sudo bash setup-server.sh 203.0.113.10 you@example.com      no domain yet: serve on the IP, plain HTTP
#
# Does: installs Docker + Compose, creates the `deploy` user and /opt/fyndbiz, adds the Nginx site for the
# domain (other sites untouched), and gets a Let's Encrypt certificate with Certbot once DNS points here.
# Does NOT touch other Nginx sites, pm2, or the firewall (80/443 are already open for Nginx).
set -euo pipefail

domain=${1:?usage: setup-server.sh <domain> <email for Let\'s Encrypt>}
email=${2:?usage: setup-server.sh <domain> <email for Let\'s Encrypt>}
here=$(cd "$(dirname "$0")" && pwd)
app_dir=/opt/fyndbiz

[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

echo "== Docker"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io docker-compose-v2 docker-buildx
fi
systemctl enable --now docker
docker --version
docker compose version

echo "== deploy user and $app_dir"
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -o deploy -g deploy -m 755 "$app_dir"
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh

echo "== Nginx site for $domain"
sed "s/__SERVER_NAME__/$domain/g" "$here/nginx-fyndbiz.conf" > /etc/nginx/sites-available/fyndbiz
ln -sf /etc/nginx/sites-available/fyndbiz /etc/nginx/sites-enabled/fyndbiz
if ! nginx -t; then
  # Never leave a broken file enabled: the next reload (a Certbot renewal for another site) would fail too.
  rm -f /etc/nginx/sites-enabled/fyndbiz
  echo "Nginx rejected the FyndBiz site; it was disabled again and nothing was reloaded." >&2
  exit 1
fi
systemctl reload nginx

echo "== HTTPS certificate"
if [[ $domain =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  echo "$domain is an IP address: no certificate (Certbot needs a domain). The site is served on http://$domain."
  echo "Connect a domain later: docs/HETZNER.md, \"Connecting a domain later\"."
else
server_ip=$(curl -4 -fsS https://ifconfig.me || true)
dns_ip=$(getent ahostsv4 "$domain" | awk 'NR==1 {print $1}' || true)
if [ -n "$server_ip" ] && [ "$server_ip" = "$dns_ip" ]; then
  certbot --nginx -d "$domain" --non-interactive --agree-tos -m "$email" --redirect
else
  echo "DNS for $domain points to '${dns_ip:-nothing}', this server is '${server_ip:-unknown}'."
  echo "Add an A record for $domain -> $server_ip, wait for it to resolve, then run:"
  echo "  certbot --nginx -d $domain --non-interactive --agree-tos -m $email --redirect"
fi
fi

cat <<EOF

Done. Next (docs/HETZNER.md, step 3 onward), as the deploy user:
  cd $app_dir && ./deploy/init-env.sh $domain
  echo 'DEPLOY_OVERLAY=deploy/compose.hetzner.yml' >> .env
EOF
