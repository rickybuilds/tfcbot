# HLTV retention and remote cleanup

## Inventory and dry run

The bot resolves match events with config/rcon.js. servers.json is the voting list (East, Central and West). It is incomplete for operations. Every runtime registry key is polled independently at startup and every five minutes. New keys inherit that behavior on the next bot start.

| Key | Registration | Recording directory | Local dry run | Recoverable |
| --- | --- | --- | --- | --- |
| east | Registered unconditionally. Game host from TFC_RCON_EAST_HOST | HL_REMOTE_HLTV_DIR_EAST, then HL_REMOTE_HLTV_DIR, then the existing HLTVEAST default | Registered locally. SFTP settings unavailable for disk check | Unknown |
| central | TFC_RCON_CENTRAL_HOST | HL_REMOTE_HLTV_DIR_CENTRAL or global | Absent locally | Unknown |
| west | TFC_RCON_WEST_HOST | HL_REMOTE_HLTV_DIR_WEST or global | Absent locally | Unknown |
| fortaleza | TFC_RCON_FORTALEZA_HOST | HL_REMOTE_HLTV_DIR_FORTALEZA or global | Absent locally | Unknown |
| eastSkill | Base and host required | No instance declared. Explicit HL_REMOTE_HLTV_DIR_EASTSKILL if present | Absent locally | Unknown |
| centralSkill | Base and host required | No instance declared. Explicit HL_REMOTE_HLTV_DIR_CENTRALSKILL if present | Absent locally | Unknown |
| westSkill | Base and host required | No instance declared. Explicit HL_REMOTE_HLTV_DIR_WESTSKILL if present | Absent locally | Unknown |

The tracking-only entries attribute log events on the skill port. A shared host does not establish that it has a second HLTV instance. Without a directory the worker can probe the SFTP home filesystem but cannot establish a recording volume. Avoid adding disk estimates from aliases of the same filesystem. No production environment, private registry or remote credentials were present in the development checkout. Only east resolved and returned unconfigured with null bytes. No production inventory or free-space figure was inferred from tests.

## Data flow

The external recording owner controls finalization. Both services/autoRecap.js and commands/admin.js call the same collector. Existing two-demo, 12-entry lookback, minimum size and 50 MiB ZIP limits remain. Lifecycle jobs require the requested map and refuse the old unrelated-map fallback. A late discovery without pinned filenames expires after 15 minutes. This does not establish log round order. Only the registered round_id is used.

The collector checks finalized HLDEMO header and directory, size and modification time, and compares a streamed source SHA-256 with the local partial file. A checksum read consumes bandwidth. A private handoff publishes ready.json for the existing website worker. The Discord embed and ZIP are separate messages. The ZIP needs its own attachment, channel and message receipt. A deterministic nonce and recent-message lookup reduce duplicates after a crash. Discord and SQLite cannot commit atomically. History lookup covers the latest 100 messages.

In rickybuilds/nonamepickup-web, api/src/hltv/registry.js and schema.sql identify available storage by server, match, storage_key and SHA-256. The worker, analysis queue, review router and recovery tools continue using centrally retained bytes. No change to holds, central retention, decoder, log pairing, pickup replay uploader or web routes. Container checks do not certify that every packet will decode. Cleanup requires the actual registry row and rehashed central file even after Discord success. A disabled or unavailable handoff permits a temporary ZIP delivery and leaves the source unretained and protected.

The bot creates hltv-lifecycle.db beside HLTV_REGISTRY_DB (bot working directory fallback) with WAL, jobs, source claims and health cooldowns. No website schema migration. Back up this database with SQLite online backup alongside the private registry. All workers must see the same local SQLite files. Each job has a renewable three-minute lease. Failures retry up to eight attempts per stage with exponential delay capped at one hour, then enter held. Connection outages are probed on the next polling cycle. Review held jobs and their data.error, data.failedStage and data.files in the private database. Do not discard receipts or reset jobs to download after delivery.

Remote deletion rechecks the endpoint, configured directory, canonical path, regular file, finalization, stable size, modification time at least 60 seconds old, and SHA-256. The worker records a unique .cleanup-UUID name before renaming in the same directory and repeats verification before unlinking that isolated path. A failed unlink can leave the protected bytes under that name. Do not purge hidden files. If an unlink succeeded but its acknowledgment was lost, missing files remain unresolved instead of being counted as reclaimed. SFTP has no atomic compare-and-unlink or portable open-writer query. Use trusted recording directories with exclusive recorder and bot access. A finalized directory and stable identity are the recorder completion signals.

## Validation and rollout

1. Confirm the bot environment points to the same private HLTV_STORAGE_ROOT and HLTV_REGISTRY_DB as the website worker. Enable HLTV_REGISTRY_ENABLED and check headroom and worker ingestion. Confirm LOGS_CHANNEL_ID, HEALTH_CHANNEL_ID and the bot's attachment, history and health-post permissions. Only the bot process needs updating. Leave TFC and HLTV running.
2. Check each registry key against the inventory on the live host. Reuse HL_SSH_HOST, HL_SSH_PORT, HL_SSH_USER, HL_SSH_PASS or HL_SSH_KEY_FILE and HL_REMOTE_HLTV_DIR. Uppercase key suffixes override globals. Use distinct recording directories for distinct instances. SFTP must support canonical paths, lstat, streaming, rename and unlink. Disk reporting uses statvfs@openssh.com. Unsupported telemetry is unavailable. Disk pressure never authorizes deletion.
3. Run the following in the bot checkout with its normal environment. Check the JSON lines for every live key and verify eligible files and byte totals. Dry run reads full files and performs no bot writes, sends or remote changes.

~~~sh
node --test test/hltv*.test.js
node services/hltvLifecycle.js --dry-run
~~~

4. Previous recap code saved no Discord ZIP receipt. For older matches provide a private JSON array of lookup hints such as [{"server":"east","matchId":"MATCH_ID","message":"DISCORD_ZIP_MESSAGE_ID"}]. Use the ZIP message, not the embed. Run the first command below before queueing anything. The bot verifies the author, logs channel and exact Discord CDN ZIP digest against the reconstructed archive from one or two available registry originals, then checks the remote bytes. Different archive metadata, ambiguous rows, missing receipts and changed originals are preserved. The queue command only writes verified jobs. A running worker may act on them at its next poll. Known incomplete lifecycle jobs retry automatically. Unknown legacy transfers without a trustworthy match association require investigation.

~~~sh
node services/hltvLifecycle.js --dry-run /private/receipts.json
node services/hltvLifecycle.js --queue-receipts /private/receipts.json
~~~

5. For staged validation set HLTV_CLEANUP_PAUSED=true before starting the updated bot. This pauses remote mutation only. Verify a real recap, registered central download, Discord ZIP and dry-run match. Remove the pause and reload the bot environment in a maintenance window. Cleanup defaults on. Inspect deleted events and subsequent free space. Estimates are logical file sizes. The health report shows pending counts, estimates and failures. Discord thresholds are 95%, 97% and 98% with immediate level changes, hourly reminders and recovery below 95%.

## Rollback

Set HLTV_CLEANUP_PAUSED=true and reload the bot environment to stop new deletions. Allow in-flight operations to settle. Back up the ledger, registry and retained storage before reverting bot files. Preserve staged filenames and the ledger for reconciliation. A code rollback cannot restore deleted remote files. If needed, restore from the verified central copy to an unused name only after checking for new recordings. Do not restart game servers, delete central evidence or run an age-based purge.

## Automatic Discord history check

Run from the bot directory so dotenv loads the production configuration. The bot needs View Channel and Read Message History on LOGS_CHANNEL_ID. Use the same Discord bot that sent the original attachments. The history scanner needs yauzl 3.4.0 from the lockfile.

~~~sh
node services/hltvLifecycle.js --dry-run --discord-history
~~~

The read-only scan lists untracked regular demos across registered servers, then pages through the logs channel once, newest first. It stops two days before the oldest candidate modification time. Append --full-history for restored files or unreliable timestamps. This can download many older ZIPs. It checks the authenticated bot's single HLTV ZIP posts, reads up to two demo entries per archive in memory, and compares each candidate by exact filename, length and SHA-256. It never extracts files, sends messages, creates jobs or deletes demos. The history flag is rejected in queue mode.

- discordMatches counts finalized remote demos with one matching Discord attachment. A duplicate match is ambiguous.
- historyVerified additionally requires one available registry row, matching server and map where recorded, and the same hash in private storage.
- verifiedReclaimableGiB includes verified history and any eligible previously tracked cleanup jobs. The historical scan is a report only. Do not use the count as a deletion list.
- preserved events give a reason per unmatched candidate. An unreadable archive produces archive_unreadable and exit status 2 after the report. A missing or inaccessible channel can prevent the scan. Check permissions and retry before drawing conclusions from partial coverage.

The automatic check supersedes the need for manual message IDs during investigation. The explicit receipt queue above remains separate and uses stricter whole-archive checks.

## One-time historical exception

Run `node services/hltvLifecycle.js --one-time-cleanup` in a terminal before enabling the new worker. This lists standard -YYMMDDHHMM-map.dem files older than 24 hours, skipping unfinished recordings and pending tracked sources. Press Enter to cancel. Typing the exact displayed DELETE count permits irreversible removal of those previewed originals without requiring a Discord receipt or central copy. The command checks finalization, map, path, modification time, size and SHA-256 again before and after isolation. Preserve staging logs in case of a failed unlink. This mode never runs in the scheduler. Normal automatic cleanup still requires verified central storage and delivery.
