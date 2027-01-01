"use strict";

const { downloadAndUploadLogs } = require("../services/hldsTransfer");
const { sendRecapWithDemos } = require("../services/discordUpload");
const { getRecord } = require("./records");
const { parseOneVOneLogLine } = require("./logParser");

function hasMatchingResult(text, evt) {
  return text.split(/\r?\n/).some(line => {
    if (!line.includes("1V1_MATCH_END")) return false;
    const end = parseOneVOneLogLine(line);
    return end?.type === "one_v_one_match_end" &&
      ["server", "map", "winner", "loser", "winner_score", "loser_score", "duration",
        "kill_goal", "rounds_won", "rounds_required"].every(key => end[key] === evt[key]);
  });
}

function createCompletionHandler({ client, matchesStore, logsChannelId, manager, transfer = downloadAndUploadLogs }) {
  return async function completeOneVOne(evt, match) {
    const reservation = match.reservation;
    const matchId = reservation.id;
    const result = await transfer({
      filenames: reservation.logFiles || [],
      matchId,
      map: evt.map,
      maxLogs: 1,
      hasDuelResult: text => hasMatchingResult(text, evt),
      server: reservation.serverKey || evt.server,
    }).catch(error => {
      console.error(`[1v1] log transfer failed id=${matchId}; posting score without uploads`, error);
      return {};
    });
    console.log(`[1v1] uploads id=${matchId} hampalyzer=${!!result.upload?.ok} tfcstats=${!!result.tfcstats?.ok} noname=${!!result.noname?.ok}`);
    const hampalyzerUrl = result.upload?.url || null;
    const tfcstatsUrl = result.tfcstats?.url || null;
    matchesStore.db.prepare(`UPDATE matches SET hampalyzer_url=?, tfcstats_url=?, status='completed', processed_at=? WHERE match_id=?`)
      .run(hampalyzerUrl, tfcstatsUrl, Math.floor(Date.now() / 1000), matchId);
    matchesStore.db.prepare(`UPDATE one_v_one_matches SET winner_steam_id=?, loser_steam_id=?,
      winner_score=?, loser_score=?, duration_seconds=?, status='completed', cancelled_at=NULL, cancellation_reason=NULL,
      completed_at=? WHERE match_id=?`)
      .run(evt.winner, evt.loser, evt.winner_score, evt.loser_score, evt.duration, Date.now(), matchId);
    const [p1Discord, p2Discord] = reservation.playerDiscordIds;
    const [p1Steam, p2Steam] = reservation.playerSteamIds;
    const winnerIsP1 = String(evt.winner).toUpperCase() === String(p1Steam).toUpperCase();
    await sendRecapWithDemos(client, logsChannelId, {
      matchInfo: {
        matchType: "1v1", matchId, map: evt.map, server: reservation.serverKey || evt.server,
        winnerSteamId: evt.winner, duration: evt.duration, killGoal: evt.kill_goal,
        roundsWon: evt.rounds_won, roundsRequired: evt.rounds_required,
        player1: { discordId: p1Discord, steamId: p1Steam, record: getRecord(matchesStore.db, p1Discord), score: winnerIsP1 ? evt.winner_score : evt.loser_score },
        player2: { discordId: p2Discord, steamId: p2Steam, record: getRecord(matchesStore.db, p2Discord), score: winnerIsP1 ? evt.loser_score : evt.winner_score },
      },
      hampalyzer: { url: hampalyzerUrl }, tfcstats: { url: tfcstatsUrl }, zipPath: null,
    });
    console.log(`[1v1] Discord recap sent id=${matchId}`);
    // Offline recovery must never issue RCON commands to a reused server.
    const cleanup = await manager?.restoreAndComplete(match.serverIp, reservation);
    return { matchId, hampalyzerUrl, tfcstatsUrl, cleanup };
  };
}

module.exports = { createCompletionHandler };
