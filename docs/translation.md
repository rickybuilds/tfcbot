# On-demand Discord translation on the HLTV host

## Operating contract

The two message menus run in one PM2 tfcbot process. Guild, role, channel, text and rolling rate checks precede the SQLite cache. A hit works during analysis and does not wake or extend LibreTranslate. Identical misses share a job per destination. Uncached callers see a private preparation notice. The bot waits up to TRANSLATION_STARTUP_TIMEOUT_MS (60000), then uses TRANSLATION_TIMEOUT_MS (30000) across detection and all translation steps. Each setting is capped at 90000 ms with a 120-second total queue and execution budget. Failed requests get a private generic reply. English and Spanish share the bounded queue, quotas and TTL. Spanish goes through Portuguese for English. French and Portuguese go through English for Spanish. Gaming terminology may lose precision.

Only the small systemd supervisor stays up. It never receives text, user IDs or Docker arguments. The bot needs only its socket. Never mount docker.sock, add the bot to docker, or give it sudo. The supervisor runs separately with fixed Docker commands for the pre-created libretranslate container. The current root PM2 account already has full host privileges. The socket design adds none and also works for an unprivileged PM2 account. It cannot sandbox an existing root bot.

The supervisor takes an exclusive Linux flock before its final read of hltv_upstream_runs in the **same** registry as the worker. Queued and processing runs (automatic statistics, manual, targeted and batch) veto new uncached work. Unreadable registry or insufficient Linux MemAvailable also veto startup. The supervisor polls while running, aborts warming for analysis, and stops an idle container as soon as pending work appears. A live lease spans every HTTP step. A disconnect or abort requires a successful probe of the single synchronous worker or confirmation that Docker has exited before shutdown. Keep one Gunicorn sync worker. Normal idle shutdown is 60 seconds from last release, within a polling interval plus Docker stop time. Cache hits do not reset it.

The companion nonamepickup-web change commits processing before waiting on the lock and keeps the heartbeat alive. It checks the original disk and memory limits after release. If the interlock cannot drain within 90 seconds the run goes back to queued with its evidence hold. Without a supervisor the worker operates normally. It never starts Docker. A permanently unresponsive worker, missing lock permissions or failed Docker stop needs operator attention. Inspect logs if translation_drain_deferred repeats. Keep the two components on the same host and mount namespace.

## Deployment after approval only

Use a quiet window with no active analysis or pickup. Stage **both** reviewed revisions before activation. This guide assumes the existing root deployment and the website path from the worker installer. Confirm service paths and registry first. Do not print tokens or copy an entire .env into the supervisor.

```bash
BOT=/root/tfcbot
WEB=/var/www/tfcbot
cd "$BOT"
git status --short
git rev-parse HEAD
git -C "$WEB" status --short
git -C "$WEB" rev-parse HEAD
systemctl show noname-hltv-worker -p User -p ExecStart
grep -E '^HLTV_(REGISTRY_DB|UPSTREAM_MEMORY_BYTES)=' "$WEB/api/.env"
docker inspect -f '{{.HostConfig.RestartPolicy.Name}} {{range .Mounts}}{{.Name}} {{.Destination}}{{end}}' libretranslate
free -h
command -v python3 /usr/bin/flock /usr/bin/docker
```

Save previous Git hashes and private backups. Do not reset modified production files. Apply the two approved patches to their respective checkouts or use reviewed Git revisions. Example for patch delivery to /root:

```bash
umask 077
backup=$(mktemp -d /root/translation-backup.XXXXXX)
echo "$backup"
cp -p "$BOT/.env" "$backup/bot.env"
cp -p /opt/libretranslate/docker-compose.yml "$backup/docker-compose.yml"
git -C "$WEB" apply --check /root/hltv-priority.patch && git -C "$WEB" apply /root/hltv-priority.patch
git -C "$BOT" apply --check /root/translation-demand.patch && git -C "$BOT" apply /root/translation-demand.patch
cd "$BOT"
node --test test/translation.test.js
python3 -B deploy/translation/test_broker.py
(cd "$WEB/api" && node --test --test-name-pattern 'HLTV publishes' test/hltv.test.js)
```

Stop on errors. Disable translation first, restart only tfcbot in the quiet window and allow any existing HTTP work to finish. The updated code will also refuse uncached work if the supervisor is absent. Do not interrupt an active scan when restarting the worker.

```bash
cd "$BOT"
sed -i 's/^TRANSLATION_ENABLED=.*/TRANSLATION_ENABLED=false/' .env
pm2 restart tfcbot --update-env
systemctl restart noname-hltv-worker.service
systemctl is-active noname-hltv-worker.service
cd /opt/libretranslate
docker update --restart=no libretranslate
sed -i -E 's/^([[:space:]]*)restart:.*/\1restart: "no"/' docker-compose.yml
docker compose config -q
docker compose config | grep restart
docker stop libretranslate
docker inspect -f '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' libretranslate
```

Expect exited and no. Do not run compose up, create a second project, or remove the named volume. Keep the existing /home/libretranslate/.local volume, loopback 127.0.0.1:5000, INT8, 0.35 CPU, 600 MiB RAM and combined 856 MiB RAM plus swap. For a fresh Ubuntu Docker host only, use docker compose -f compose.translation.yaml create in the bot checkout, then pre-download models once in an isolated maintenance window, verify /languages, and stop. The first download can exceed the cold-start timeout. Never use down -v.

### Install the supervisor

Set registry to the exact absolute database path used by the worker. The 900 MiB translation-only floor reserves 300 MiB beyond the container RAM cap. Measure under pickup load. Do not change HLTV_UPSTREAM_MEMORY_BYTES. Its configured allocation plus 256 MiB must fit actual available memory even with translation stopped. An unset 2 GiB default plus reserve cannot fit a 1.9 GiB host. Provision memory if necessary. Never count swap as available RAM.

```bash
cd "$BOT"
registry=$(cd "$WEB/api" && node -e 'require("dotenv").config({quiet:true});process.stdout.write(process.env.HLTV_REGISTRY_DB || "")')
test -n "$registry" && test -f "$registry" && echo "$registry"
```

Stop if the path is absent or does not match the worker. For non-root accounts, grant only the bot and worker access to the pug-translation group and restart their process managers in the maintenance window to refresh supplementary groups. The root deployment needs no account change.

```bash
getent group pug-translation >/dev/null || groupadd --system pug-translation
install -D -m 0755 deploy/translation/broker.py /usr/local/libexec/pug-translation.py
install -m 0644 deploy/translation/pug-translation.service /etc/systemd/system/
cat > /etc/pug-translation.conf <<EOF
HLTV_REGISTRY_DB=$registry
TRANSLATION_IDLE_SECONDS=60
TRANSLATION_MIN_AVAILABLE_MIB=900
TRANSLATION_PORT=5000
EOF
chmod 600 /etc/pug-translation.conf
systemd-analyze verify /etc/systemd/system/pug-translation.service
systemctl daemon-reload
systemctl enable --now pug-translation.service
systemctl status pug-translation --no-pager
ls -l /run/pug-translation/
docker inspect -f '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' libretranslate
```

Only the supervisor starts at boot. Match TRANSLATION_PORT to the bot's loopback LIBRETRANSLATE_URL. Change supervisor settings via /etc/pug-translation.conf and restart pug-translation when idle. Leave TRANSLATION_ENABLED=false until installation and worker verification succeed. Existing menu registration and cache need no migration. Set a test channel ID in TRANSLATION_CHANNEL_IDS for a restricted trial if desired.

```bash
cd "$BOT"
sed -i 's/^TRANSLATION_ENABLED=.*/TRANSLATION_ENABLED=true/' .env
pm2 restart tfcbot --update-env
pm2 status
```

For a new guild only, configure TRANSLATION_GUILD_ID and DISCORD_TOKEN and run node scripts/register-translation.js. The script manages Translate to English and Traducir al español. Append --spanish-only for the latter or --remove to unregister.

### Acceptance and diagnostics

1. With Docker showing exited, repeat a known cached message. Verify a private response without a start event. During a real queued analysis, an uncached message must fail privately without starting Docker.
2. Outside analysis, translate a new synthetic message. Confirm the loading notice, a single start, one private result, then exited after 60 seconds of inactivity. Repeat for Spanish. A cold start failure should not leave a running container.
3. Observe the next authorized HLTV job during translation idle. Confirm Docker stops before the worker's headroom check. During active translation verify that the current request finishes first. Verify a fresh analysis succeeds or inspect the actual host headroom. Previous failed runs need explicit retry via the existing admin workflow.
4. After the next planned reboot verify Docker reports exited and restart policy no before any uncached request. Do not reboot just for this test.

```bash
docker events --filter container=libretranslate --filter event=start --filter event=stop
# Ctrl+C ends observation only
journalctl -u pug-translation --since '10 minutes ago' --no-pager
tail -40 /var/log/noname-hltv-worker.log
docker inspect -f '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' libretranslate
free -h
```

### Rollback

Disable the feature and wait for active work to finish. Leave translations offline to protect HLTV. Do not reintroduce the old automatic restart policy or delete the model volume. Use the saved directory printed earlier if opening a new shell.

```bash
cd /root/tfcbot
sed -i 's/^TRANSLATION_ENABLED=.*/TRANSLATION_ENABLED=false/' .env
pm2 restart tfcbot --update-env
systemctl disable --now pug-translation.service
docker update --restart=no libretranslate
docker stop libretranslate
```

For patch installs only, first check both reversals and stop on conflicts. For Git releases revert the specific reviewed commits instead. Restart the worker only between analyses.

```bash
git -C "$BOT" apply -R --check /root/translation-demand.patch
git -C "$WEB" apply -R --check /root/hltv-priority.patch
git -C "$BOT" apply -R /root/translation-demand.patch
git -C "$WEB" apply -R /root/hltv-priority.patch
pm2 restart tfcbot --update-env
systemctl restart noname-hltv-worker.service
```
