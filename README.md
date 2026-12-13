# TFCBot

A custom Discord bot and server automation platform for Team Fortress Classic pickups and league play.

## HLDS crash dump cleanup

On the Linux game server, install the cleanup script from this checkout and
preview the files it would remove. The script uses GNU `find` and targets regular
`core.hlds*` and `core.<number>` files last modified at least 48 hours ago.
It checks `/root/steamcmd`, `/root/steamcmd/tfc`, and
`/root/steamcmd/tfc-conc`, including each directory's `crashlogs` subdirectory
when present.

```sh
sudo install -m 0755 scripts/cleanup-hlds-cores.sh /usr/local/sbin/cleanup-hlds-cores
sudo /usr/local/sbin/cleanup-hlds-cores --dry-run
```

Run `sudo crontab -e` and add the following to root's crontab. The cleanup runs
daily at 9:30 a.m. Eastern time and follows daylight saving time.

```cron
CRON_TZ=America/New_York
30 9 * * * /usr/local/sbin/cleanup-hlds-cores
```

Use one cleanup entry per host. Remove any `HLDS_CORE_DIR=...` override from
existing entries to let the script check all three locations. For a script
uploaded to `/root` by SFTP, use `/bin/sh /root/cleanup-hlds-cores.sh` as the command.

`CRON_TZ` applies to the entries that follow it. Give this job its own file in
`/etc/cron.d` if other jobs use a different timezone, and put `root` between the
schedule and command in that file. If your cron daemon lacks `CRON_TZ` support,
use the schedule alone on a host whose cron timezone is already `America/New_York`.

## Local match parsing

Collected logs go to TFCStats and public Hampalyzer for their result links, and
to our local copy of Hampalyzer for direct SQLite imports. The database retains
the complete structured result plus SG uptime, lifetimes and player kills by
level. The existing website remains the frontend; automatic HTML scraping is
removed. See [parser setup and operation](parser/README.md) for the required
service token, persistent log archive, deployment and reprocessing commands.

## Features
- Queue and matchmaking system
- Elo tracking and rankings

To show Aron PUGs' queue in a separate channel, set
`ARON_PICKUP_CHANNEL_ID=your_discord_channel_id` in `.env` and restart the bot.
The bot checks their API every 30 seconds and posts a board even when the queue
is empty, then updates it as the queue changes. The bot needs access
to view the channel, read its message history, send messages, and embed links.

Private 4v4 match predictions are available behind `PREDICTIONS_ENABLED=0` by default. Points are separate from ELO; betting closes a full two minutes after all eight roster players are confirmed on the assigned server. Use `!bank` or `!points` for a private DM with your balance, recent bets and player rewards. See [prediction rules, owner controls and rollout checks](docs/match-predictions.md).

New games start each person's maximum bet at 100 points, increasing by 10 for each distinct settled game they bet on, without a fixed upper cap. My Bet privately shows the applicable limit. Owners can use `!pred unresolved` to list unfinished prediction games, including while the feature is disabled. A [future standings website brief](docs/prompts/prediction-standings-website.md) records the privacy and ranking decisions still needed before website implementation.
The runtime SQLite database is intentionally not committed. See the
[Elo database schema and fork notes](docs/elo-db.md) for table conventions,
migrations, and backup guidance.

## Captain drafts

Players can volunteer as captains while joining a pickup with `!addcap`, `++cap`,
or `**cap`. When exactly two queued players are marked, the full match uses a
captain draft after the server/map votes. Team 1 is the first captain who joins
with a captain command; Team 2 is the second. The captains select the remaining
players with Discord buttons. Before the draft, the captains play blind Rock
Paper Scissors; ties repeat and the winner picks first. The resulting rosters
are the teams used for the match and its ELO result. With fewer than two
captains, the normal ELO balance remains active.

Admins can use `!addcap @player` in the pickup channel to add a player as a
captain or mark someone already queued. This uses the same `ADMIN_ROLE_ID`
restriction as `!addplayer`, respects the two-captain limit, and is blocked
during voting. Without a mention, `!addcap` still volunteers yourself.

## Full-time offense

Players can join the next pickup as a dedicated extra attacker with `!addoff`,
`!addoffense`, or `++off` (leave with `!removeoff` / `--off`; `!remove` / `--`
also works). Full-time offense players:

- do not count toward filling the queue and never trigger the vote;
- cannot vote on servers or maps, and may add while a vote is running;
- are added after teams are balanced or drafted, alternating sides so each team
  gets at most `offense:max_per_team` of them (default 1; `0` disables);
- are stored in `matches.offense_ids`, never in `blue_ids`/`red_ids`, so they
  gain or lose no Elo and do not affect team averages, odds, or streaks.

Full-time offense requires current Elo strictly below 1000, including for admins.
The bot checks Elo when adding and again when assigning offense players to a match.
Denial replies do not disclose the player's rating and are limited to once per
player every 60 seconds across all addoff aliases. An unavailable Elo blocks the add.
Set `OFFENSE_ROLE_ID` to additionally require that Discord role (the admin role
bypasses only the role requirement). Without it, only the Elo requirement applies.
Change the per-team cap with `!set offense:max_per_team <0-4>`.

- Match reporting and history
- Admin and moderation tools
- RCON server integration
- Voice relay / spectator support

The spectator voice relay merges Blue and Red team comms with bounded PCM
buffers and no FFmpeg mixing process. See [voice relay details and rollout](docs/voice-relay.md).

## Elo V2 shadow mode

Set `ELO_V2_MODE=shadow` to calculate and persist proposed Elo V2 results
without changing live ratings. After a match report, the worker waits for the
No Name `nn-mvp-v1` player scores, validates them against the official 4v4
roster, and posts current-versus-shadow deltas to `ELOTEST_CHANNEL_ID`. If that
setting is absent, the worker falls back to `RECAP_CHANNEL_ID`.

The shadow keeps the exact Blue and Red team totals already produced by V1 and
only redistributes each total by individual performance. This preserves current
volatility, odds behavior, mode bonuses, caps, and existing inflation/deflation
while isolating the allocation change for evaluation. Each Discord result shows
two side-by-side scenarios: a wide 15%-35% share range with performance strength
0.35, and a gentle 20%-30% range with performance strength 0.20. Both scenarios
preserve the same V1 team totals. Matches with missing official performance scores,
ambiguous identity mappings, or unavailable stats use an equal 25% split and
record the fallback reason. Snapshots are stored in `elo_shadow_results`.

`off` disables V2. `live-gentle` is the controlled live mode: it prepares the
V1 team pools without writing them, waits for validated `nn-mvp-v1` scores, and
then writes the 20%-30% Gentle allocation. If performance data cannot be
validated before the retry limit, it safely applies the equal 25% split. A
rating guard refuses to apply a delayed result if another rating change has
already moved a player's rating.

## Streak and ADL winner bonus

Set the shared streak and ADL winner bonus in the bot's `.env`:

```env
ELO_BONUS_PERCENT=50
```

Use `25` to return to a 25% bonus, or `0` for no extra winnings. Restart the
bot after changing it. Accepted values are 0–100; missing, blank, invalid,
negative, or above-100 values default to 50.

Streak-triggered matches and ADL matches award winners the configured percentage
of extra normal Elo (50% = 1.5×), rounded to whole points before performance allocation. The normal
rating cap is applied before the bonus. Losing deductions are unchanged;
draws receive no winner bonus. ADL and streak bonuses do not stack.

The bot stores the configured multiplier (`1.5` for 50%) for new bonus matches. Old recorded
multiplier values remain in the database, but re-reporting an old bonus match
uses the current configured policy. Already-prepared live results retain their saved
pools; finish pending results before rollout if a clean policy boundary is needed.

`ADL_ELO_MULTIPLIER`, `ADL_ELO_MAX_DELTA`, `HOTSTREAK_MAX_DELTA`,
`HOTSTREAK_STACKING_POLICY`, and `HOTSTREAK_WINNERS_ONLY` are obsolete and can
be removed from the runtime environment after deploying this version.

Keep `ELO_K` and the Gentle performance settings at their desired values;
this change does not configure either. With K=40 and equally rated teams,
the winning pool with a 50% bonus is +120 and the losing pool is -80, creating +40 net Elo
instead of the old +60 for a capped +140 winning pool.

## Tech Stack
- Node.js
- discord.js
- SQLite
- HLDS / RCON

## Automatic pickup clip attachments

Set these variables in the bot's runtime environment to post the rendered replay
clip as a Discord `.webm` attachment in addition to the replay link:

```env
PICKUP_REPLAY_AUTO_CLIPS=1
PICKUP_REPLAY_ATTACH_WEBM=0
# Live cap alerts are link-only on small hosts; opt in only if desired.
PICKUP_REPLAY_LIVE_ATTACH_WEBM=0
# 100 for a Level 3 server; use 250 if the server has the larger-upload tier.
PICKUP_REPLAY_MAX_ATTACHMENT_MB=100
PICKUP_CLIPS_CHANNEL_ID=your_discord_channel_id
PICKUP_REPLAY_BROWSER_PATH=/usr/bin/chromium
```

The bot uses headless Chromium to render the same replay-v2 page and download
the selected clip. Install Chromium on the bot host, restart the bot after
changing the environment, and check for `posted ... clean pickup clip(s)` in
the bot log. If the renderer is unavailable, the bot preserves the existing
link-only post and logs the render error.

Live coast-to-coast alerts are link-only unless `PICKUP_REPLAY_LIVE_ATTACH_WEBM`
is enabled. This avoids starting a Chromium render and VP9 encode for every
capture on small bot hosts.

For manual rendering on a small CPU-only host, enable the faster profile before
running the renderer test:

```bash
export PICKUP_REPLAY_RENDER_FAST=1
```

The fast profile uses an 854x480 software-WebGL viewport, 30 FPS, faster VP9
settings, and skips the VP9 re-encode when the downloaded clip is already close
to the requested duration. Override individual values with
`PICKUP_REPLAY_RENDER_WIDTH`, `PICKUP_REPLAY_RENDER_HEIGHT`,
`PICKUP_REPLAY_RENDER_FPS`, or `PICKUP_REPLAY_RENDER_CPU_USED` if needed.

### Offline replay QA

Inspect a completed match without starting a recorder or posting to Discord:

```bash
node scripts/testPickupReplay.js YZV8LE
node scripts/testPickupReplay.js YZV8LE 1 --base-url https://nonamepickup.servehalflife.com/pickup-replay.html
```

The command reports the first confirmed scoring carry, its carrier session,
clip bounds, and the replay URL. This is the safe path for validating player
selection and clip timing before enabling automatic live posts.

## Status
Actively developed.

---

Original development by Ricky.

## Muted message log

Messages blocked by pickup mute, including edits to allowed commands, are recorded
in `mutedlogs.json` in the bot's working directory. Each entry includes the text,
UTC log time, and user, server, channel, and message identifiers. The log is
local runtime data and is not committed or included in the scheduled backups;
restrict access to it and back it up separately if needed. If logging fails, the
bot reports the error in its console and still attempts to delete the message.
