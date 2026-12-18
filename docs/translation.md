# Private message translation on Ubuntu

Run as the existing PM2 owner (root in ecosystem.config.js). Use a maintenance window for bot restarts. No production changes are automatic. These steps assume a host-based bot, one tfcbot process, Node 22+ and the existing installed dependencies. Check that the bot is installed with applications.commands in the intended server. No additional gateway intent is needed for the selected message.

## Spanish context menu

After restarting the updated bot, run `node scripts/register-translation.js --spanish-only` to add Traducir al español to an existing English installation. Append `--remove` to withdraw just Spanish. Without --spanish-only both commands are managed together. Both use the same limits and worker pool. Cached results are separate by destination. English translates directly to Spanish. French and Portuguese go through English to reuse loaded models, which can affect accuracy. Check memory.events after first use because en_es adds memory demand.

## Existing VPS installation

The running instance uses /opt/libretranslate/docker-compose.yml. Keep that file as the sole deployment configuration. Skip Docker installation, image pull and container creation on this host. Define lt() { docker compose -f /opt/libretranslate/docker-compose.yml "$@"; } for operations including rollback. After load testing, change restart from "no" to unless-stopped in that file and run lt up -d --wait during a maintenance window. Keep translation disabled until verified. The repository Compose file is for fresh installs.

## Prepare the host

From local PowerShell, upload the patch if the changes have not already been merged. Substitute your SSH alias.

```powershell
scp "$HOME/OneDrive/Documents/ChatGPT/TFCBot/translation.patch" root@YOUR_VPS:/root/translation.patch
```

On the VPS, check for local changes and conflicting listeners. Stop if the checkout has conflicting edits, port 5000 is occupied or there is insufficient spare capacity for the website and bot alongside 0.35 CPU and 600 MiB RAM. Leave several GiB of disk space for the image, models, cache and logs. Check active games before restarting.

```bash
cd /root/tfcbot
git status --short
git rev-parse HEAD
node -v
pm2 describe tfcbot
nproc
free -h
df -h / /var
ss -ltnp 'sport = :5000'
docker --version
docker compose version
```

For a checkout without these changes (base 4f730db), apply once. Skip if already deployed by Git. No npm install is needed.

```bash
git apply --check /root/translation.patch && git apply /root/translation.patch
node --test test/translation.test.js
```

Use current Docker Engine (28+ for loopback publishing isolation) and Compose v2 or newer. If both already work, skip installation. For a fresh supported Ubuntu host use the [official apt instructions](https://docs.docker.com/engine/install/ubuntu/). If another Docker distribution or container runtime is installed, review conflicts before changing packages. Do not remove a working runtime used by other services.

```bash
apt-get update
apt-get install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

## Start and verify before enabling

Uses the [upstream image, model volume and health probe](https://github.com/LibreTranslate/LibreTranslate/blob/main/docker-compose.yml) and [load-only option](https://docs.libretranslate.com/guides/installation/). The first run needs network access to download models. No translation requests go to a cloud provider. Keep port 5000 out of proxy and tunnel configuration. Other local processes can access this unauthenticated port.

```bash
cd /root/tfcbot
systemctl enable --now docker
lt() { if [ -f /opt/libretranslate/docker-compose.yml ]; then docker compose -f /opt/libretranslate/docker-compose.yml "$@"; else docker compose --env-file /dev/null -f /root/tfcbot/compose.translation.yaml "$@"; fi; }
lt config -q
lt pull
lt up -d --wait --wait-timeout 900
lt ps
docker inspect --format '{{.State.Health.Status}} {{.Image}}' "$(lt ps -q libretranslate)"
lt port libretranslate 5000
curl -fsS http://127.0.0.1:5000/languages
curl -fsS http://127.0.0.1:5000/detect -H 'Content-Type: application/json' -d '{"q":"Hola, ¿cómo estás hoy?"}'
curl -fsS http://127.0.0.1:5000/translate -H 'Content-Type: application/json' -d '{"q":"Hola, ¿cómo estás hoy?","source":"es","target":"pt","format":"text"}'
```

Translate the Portuguese result with source pt and target en. Spanish goes through Portuguese because direct es_en 1.9 produced repetitive output. This can reduce accuracy for game terms. Both steps share the 30-second timeout. Test with active voice services before enabling.

Require healthy, 127.0.0.1:5000, only en/es/fr/pt, Spanish detection and readable English in translatedText. Record the image ID for rollback. The latest tag is mutable. Pin a tested digest in Compose before repeat deployments if reproducibility is important.

## Enable and register

Back up .env outside the checkout. Append defaults only once. If keys already exist, edit those instead. Copy the server ID from Discord Developer Mode. Empty allowlists permit all channels and roles in that guild. If both are configured, the exact channel (including thread ID) and at least one role must match.

```bash
cd /root/tfcbot
umask 077
cp -n .env /root/tfcbot-before-translation.env
grep -q '^TRANSLATION_ENABLED=' .env || sed -n '/^# Private Discord message translation/,$p' .env.example >> .env
nano .env
```

Set TRANSLATION_GUILD_ID and TRANSLATION_ENABLED=true only after verification. Keep the numeric IPv4 loopback URL. PM2 environment overrides dotenv, so clear conflicting exported values. The script uses DISCORD_TOKEN and upserts only these translation commands. Restart during a safe window, then register.

```bash
pm2 restart tfcbot --update-env
pm2 status
node scripts/register-translation.js
```

Select Apps → Translate to English on Spanish and English messages. Confirm only the requester sees the response. Try a restricted role and repeat immediately to verify denial. Detection of short or mixed text can be inaccurate. Discord entities, links, long numeric identifiers and @ handles are stripped. Free text can still contain names. Output beyond Discord's embed limit is truncated.

Limits are rolling per process and reset on restart. Use one instance. Each eligible invocation counts, including cache hits, duplicates and queue rejections. A job includes detection and optional translation sharing one timeout after leaving the FIFO queue. Client timeout cannot cancel computation already executing inside LibreTranslate. Keep queue wait plus processing below Discord's interaction lifetime. Cache keys hash sanitized text. English results store only the language and an empty string. Translations are plaintext in translation.db, potentially including private text after message deletion. Restrict filesystem access and exclude from backups. TTL zero disables caching. Expiration is enforced on read and cleanup runs at startup and periodically while enabled. Cleanup is logical deletion, not secure erasure.

## Operations and rollback

Redefine lt in new shells. Docker restarts exited containers and restores running ones at boot. An unhealthy status alone needs investigation. Avoid debug request logging.

```bash
lt() { if [ -f /opt/libretranslate/docker-compose.yml ]; then docker compose -f /opt/libretranslate/docker-compose.yml "$@"; else docker compose --env-file /dev/null -f /root/tfcbot/compose.translation.yaml "$@"; fi; }
lt ps
docker stats --no-stream "$(lt ps -q libretranslate)"
lt logs --tail 80 libretranslate
pm2 monit
```

For an immediate service stop use lt stop. To disable the bot feature, remove the command while the guild ID is still configured, set the toggle false and reload PM2. If PM2 has a stale override, explicitly set TRANSLATION_ENABLED=false on the restart command and update it again on re-enable.

```bash
cd /root/tfcbot
lt stop
node scripts/register-translation.js --remove
sed -i 's/^TRANSLATION_ENABLED=.*/TRANSLATION_ENABLED=false/' .env
pm2 restart tfcbot --update-env
lt down
```

The models volume survives down. Resume with lt up -d --wait --wait-timeout 900 and repeat verification and enablement. For full code rollback of a patch installation only, after disabling and checking for subsequent edits, run the following. Retain or privately dispose of the inactive cache according to server policy.

```bash
git apply -R --check /root/translation.patch && git apply -R /root/translation.patch
pm2 restart tfcbot --update-env
```
