# Runner access and Discord command audit

Set `RUNNER_ROLE_ID` in the server .env to the numeric Discord role ID. Leave it blank to disable. Use a distinct role without Discord Administrator or other staff roles. Existing permissions stack. Deploy with `npm run deploy` from `/root/tfcbot` on main.

This review covers the Discord message command registry in index.js. It assumes a regular member with only the runner role added. Channel visibility, bans, mutes, cooldowns, match state, feature flags and individual account checks still apply. Live Discord permissions and in-game commands are outside this review. Related aliases are grouped below.

## Four additional controls

| Command | Effect |
| --- | --- |
| !fv | Start the map/server vote in pickup. Existing vote and queue checks apply. |
| !clear | Empty both queues and cancel the vote in pickup. |
| !kick @user | Remove a player from the regular or offense queue. Keeps their Discord membership. |
| !rcon server command | Same game console access as an admin. Replies appear in the invoking channel. |

Treat RCON as full game-server trust. The handler blocks exact quit, exit and restart commands, but has no general allowlist. It can change server settings and affect players independently of Discord moderation. An unrecognized server key falls back to the first public server. Neither kick nor general RCON has a pickup channel check.

## Already available without runner

| Area | Commands and conditions |
| --- | --- |
| Pickup | !add (++), !remove (--), !addadl (++adl or **), !removeadl (--adl), !addoff (!addoffense or ++off), !removeoff (!removeoffense or --off), !addcap for self (++cap or **cap), !status, !notice, !admin |
| Vote and servers | !vote reminds missing voters, !servers, !timeleft (also the timeleft form of !rcon), !health, !reloadservers in pickup. The last command reloads server data without an admin check. |
| Maps and matches | !maplist (!maps), !adlmaplist (!adlmaps), !tfcmap (!map), !lastmaps in the maps channel, !lastmatches (!lastgames or !last) |
| Player data | !elo, !ranks, !elowith (!with or !elowpartner), !eloagainst (!against or !elo_vs), !permapelo (!pmelo) for self, !elocsv, !steamids, !whoissteam |
| Community | !help, !rules, !privacy, !idea, !settings for viewing, !botch, !kix (!rufio), !light (!colors), !emilio (!lag) |
| Optional and account features | !bank (!points), !casino, !give, !1v1, !accept, !decline, !1v1status, !1v1cancel subject to feature and participant checks. Seasonal !wrapped and !donate depend on configuration. |

## No extra access from runner

| Area | Commands that retain separate checks |
| --- | --- |
| Queue and voting | !cancelvote, !requeue, !addplayer, !removeplayer, !addcap targeting others, !filltest, !setqueue (!queue) |
| Matches | !sub, !unlock, !shuffle, !setmap, !report, !fixreport, !fixscores, !delmatch, !purgematches |
| Moderation and roles | !ban, !permaban, !unban, !listbans, !jail, !jaillist, !reducejail, !unjail, !rule8, !rule8clear, !mute (!pmute or !pickupmute), !unmute (!punmute), !mutelist, !tfc, !mapper, !addsupport |
| Data | !searchelo, !allelo, !deluser, !eloof, !elowithdev, querying others via !permapelo, !linksteam, !unlinksteam, !missinglink, !linkprogress. !setelo, !bumpelo and !setname require the Elo manager role and channel. |
| Maps | !addmap (!mapadd), !mapedit, !mapdelete (!mapdel or !mapremove), !reloadmaps, !adladdmap, !adlmapedit, !adlmapdelete (!adlmapdel or !adlmapremove), !reloadadlmaps, !mapcaps, !allmapcaps, !editmapcap, !addmapcap, !delmapcap |
| Other controls | !set (!cfg or !settings:set), !logs, !serverhealth, !tfcadmin, !tfcadmins, !spintest, !selfdestruct, !pred, !loan, !refund, !fixbj, seasonal release and review tools |

If runners need to stop a bad vote while keeping the queue, consider !cancelvote separately. The four commands above leave that decision with admins.
