'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomBytes} = require('node:crypto');
const felt = require('../predictions/crapsFelt');
const {options} = require('../predictions/crapsPanel');
const {createRoom, shooterKey, IDLE_MS} = require('./room');
const {createPresence} = require('./presence');
const blackjack = require('./blackjack');
const duels = require('./duels');
const {recentGames} = require('./history');
const arcade = require('../predictions/arcade');
const arcadeRoutes = new Map(Object.keys(require('../predictions/arcadeRules').names).map(game=>['/'+game,game]));
const wagers = new Map([...arcadeRoutes,['/roulette','roulette'],['/keno','keno'],['/baccarat','baccarat'],['/coinflip','coinflip']]);
const SESSION_MS = 2 * 60 * 60 * 1000;

function nextShooter(players, current) {
  if (!players.some(player=>player.id!==current)) return null;
  return players[(players.findIndex(player=>player.id===current)+1)%players.length].id;
}

function rollHistory(last, userId) {
  if (!last) return [];
  return [last, ...(last.history || [])].map(roll => {
    const results = [];
    function add(b, kind, pick, net) {
      if (b.userId !== userId) return;
      const name = options.get(pick) || kind;
      results.push({name, stake:b.stake, net, pick, working:b.working});
    }
    for (const b of roll.lineResults || []) add(b,b.pick,b.pick,b.returned-b.stake);
    for (const b of roll.placeLosses || []) add(b,'place','place_'+b.number,-b.stake);
    for (const b of roll.placePayouts || []) add(b,'Place '+b.number,null,b.profit);
    for (const b of roll.wagerResults || []) {
      const numbered = ['buy','lay','hardway','prop','odds_come','odds_dontcome'].includes(b.kind);
      const pick = b.kind + (numbered ? '_'+b.number : '');
      // Winning hardways and Place bets stay on the felt.
      add(b, options.get(pick) || b.kind, b.returned == null ? null : pick, b.profit ?? b.returned-b.stake);
    }
    return {dice:roll.dice, sum:roll.sum, results};
  });
}

function state(games, table, players = [], now = Date.now()) {
  const {round, bets} = felt.snapshot(games, table);
  const fire=round&&games.store.db.prepare('SELECT made_mask, started FROM point_craps_fire_hands WHERE guild_id=? AND channel_id=? AND active=1').get(table.guildId,table.channelId);
  const last = JSON.parse(games.store.metadata(felt.rollKey(table), 'null'));
  const reserved=games.store.metadata(shooterKey(table));
  const shooter=round?.shooter || (players.some(player=>player.id===reserved)?reserved:null);
  const yours=shooter===table.userId;
  const payout = last && [
    ...(last.lineResults || []).filter(b => b.userId === table.userId).map(b => ({name: b.pick === 'dont' ? 'Don’t Pass' : 'Pass Line', amount: b.returned, stake: b.stake})),
    ...(last.placePayouts || []).filter(b => b.userId === table.userId).map(b => ({name: `Place ${b.number}`, amount: b.profit, stake: 0})),
    ...(last.wagerResults || []).filter(b => b.userId === table.userId).map(b => ({name: `${b.kind}${b.number ? ` ${b.number}` : ''}`, amount: b.returned ?? b.profit, stake: b.stake || 0})),
  ];
  return {
    revision: felt.revision(round), point: round?.point || 0, active: !!round,
    shooter:yours, shooterName:players.find(player=>player.id===shooter)?.name ?? (shooter?'Another player':null),
    canRoll:!!round&&(yours||now-round.updated_at>=IDLE_MS&&bets.some(b=>b.user_id===table.userId)),
    canPass:yours&&!!nextShooter(players,shooter),
    rollHistory: rollHistory(last, table.userId),
    dice: last?.dice || [],
    lastRoll: last ? {eventId: last.eventId, dice: last.dice, sum: last.sum, outcome: last.outcome, payout} : null,
    balance: games.store.account(table.userId)?.balance ?? 1000,
    bets: bets.filter(b => b.user_id === table.userId).map(({kind, number, stake, working}) => ({kind, number, stake, working})),
    canCancel:round?.shooter===table.userId&&round.state==='open'&&!bets.some(b=>b.working&&b.kind!=='place'),
    fireOpen:!!fire&&!fire.started,
    firePoints:[4,5,6,8,9,10].filter((_,i)=>fire?.made_mask&(1<<i)),
  };
}

function play(games, table, body, players = []) {
  if (!/^[a-f0-9-]{36}$/.test(body.id) || !['roll', 'bet', 'take', 'working', 'cancel','pass-shooter'].includes(body.action))
    throw Error('Choose a valid table action.');
  const context = {operationKey: 'activity:' + table.userId + ':' + body.id, actorId: table.userId, now: Date.now()};
  const {action, pick, stake, revision, working} = body;
  games.store.operation(context, JSON.stringify([table.guildId, table.channelId, action, pick, stake, revision,working,body.kind,body.number]), () => {
    const round = games.crapsStatus(table);
    if (felt.revision(round) !== revision) throw Error('Craps table changed. Check the point and try again.');
    const args = {...table, stake, context: {...context, operationKey: context.operationKey + ':apply'}};
    const reserved=games.store.metadata(shooterKey(table));
    function assignShooter(userId) {
      if(games.crapsStatus(table))games.crapsTakeover({...args,userId,context:{...args.context,operationKey:args.context.operationKey+':shooter'}});
      games.store.setMetadata(shooterKey(table),userId);
    }
    if (action === 'roll') {
      if (!round) throw Error('Craps table has no active round.');
      const result=felt.roll(games, table, round.id, args.context);
      if(result.outcome){
        const next=nextShooter(players,table.userId);
        if(next)assignShooter(next);
        else games.store.setMetadata(shooterKey(table),table.userId);
      }
      return result;
    }
    if(action==='pass-shooter'){
      if((round?.shooter||reserved)!==table.userId)throw Error('Only the shooter can pass the dice.');
      const next=nextShooter(players,table.userId);
      if(!next)throw Error('Craps needs another player at this table to pass the dice.');
      return assignShooter(next);
    }
    if(action==='cancel')return games.crapsCancel(args);
    if(action==='take'||action==='working'){
      const {kind,number}=body;
      if (kind!==undefined&&(typeof kind!=='string'||number!=null&&!Number.isInteger(number)))throw Error('Choose a valid wager.');
      const [legacyKind,legacyNumber]=typeof pick==='string'?pick.split('_'):[];
      const wagerKind=kind??legacyKind;
      const wagerNumber=kind===undefined&&legacyNumber!==undefined?Number(legacyNumber):number;
      if(action==='working')return games.crapsWorking({...args,kind:wagerKind,number:wagerNumber,working});
      if(wagerKind==='place')return games.crapsTake({...args,number:wagerNumber});
      if(wagerKind==='dont')return games.crapsTakeLine(args);
      return games.crapsTakeWager({...args,kind:wagerKind,number:wagerNumber});
    }
    if (!options.has(pick)) throw Error('Choose a valid wager.');
    const [kind, target, oddsNumber] = pick.split('_');
    const number = target ? Number(target) : null;
    if (pick === 'pass' || pick === 'dont') {
      const shooterId=players.some(player=>player.id===reserved)?reserved:table.userId;
      return games.crapsJoin({...args, pick, shooterId});
    }
    function placeBet() {
      if (kind === 'place') return games.crapsPlace({...args, number});
      if (kind === 'odds') return games.crapsOdds({...args, target, number: oddsNumber ? Number(oddsNumber) : null});
      return games.crapsWager({...args, kind, number});
    }
    const result = placeBet();
    if (working === 'on' || working === 'off') {
      games.crapsWorking({...args,kind:kind==='odds'?'odds_'+target:kind,number:result.number,working,
        context:{...context,operationKey:context.operationKey+':working'}});
    }
    return result;
  });
}

function start(games, onBlackjackChange = () => {}) {
  const {CRAPS_ACTIVITY_PORT: port, DISCORD_ACTIVITY_CLIENT_ID: clientId, DISCORD_ACTIVITY_CLIENT_SECRET: secret} = process.env;
  if (!port) return null;
  if (!clientId || !secret) throw Error('Configure Discord Activity credentials before enabling the craps Activity.');
  const asset = file => fs.readFileSync(path.join(__dirname, file));
  let bundle;
  try { bundle = asset('dist/craps-room.js'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.error('[craps activity] Bundle missing. Run npm run build --prefix activity and restart the bot.');
    return null;
  }
  const grants = new Map(), sessions = new Map();
  const room = createRoom(games);
  const leaderboard = require('./leaderboard').createLeaderboard(games.store);
  const rocket = require('../predictions/rocket').createRocket(games);
  const presence = createPresence(room);
  const style = asset('style.css');
  const version = data => createHash('sha256').update(data).digest('hex').slice(0, 16);
  const script = `craps-room-${version(bundle)}.js`;
  const stylesheet = `craps-room-${version(style)}.css`;
  const page = asset('index.html').toString()
    .replace('__CRAPS_CLIENT__', script)
    .replace('__CRAPS_STYLE__', stylesheet);
  const assets = new Map([
    ['/', {type:'text/html', data:page}],
    ['/style.css', {type:'text/css', data:style}],
    ['/' + stylesheet, {type:'text/css', data:style}],
    ['/' + script, {type:'text/javascript', data:bundle}],
    ['/quarter.jpg', {type:'image/jpeg', data:asset('quarter.jpg')}],
  ]);
  const discord = 'https://discord.com/api/v10';
  const server = http.createServer(async (req, res) => {
    const url = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    function json(status, value) { res.writeHead(status, {'Content-Type':'application/json'}); res.end(JSON.stringify(value)); }
    try {
      if (req.method === 'GET' && assets.has(url)) {
        const asset = assets.get(url); res.writeHead(200, {'Content-Type':asset.type}); return res.end(asset.data);
      }
      if (req.method === 'GET' && url === '/config') return json(200, {clientId, maxStake:games.maxStake, rouletteMaxStake:games.rouletteMaxStake, rocketMaxStake:games.rocketMaxStake});
      if (url === '/session' && req.method === 'POST') {
        const {code} = await readBody(req);
        if (typeof code !== 'string' || !code.length || code.length > 512) return json(400, {error:'Invalid authorization code.'});
        const token = await fetch(discord + '/oauth2/token', {method:'POST', body:new URLSearchParams({
          client_id:clientId, client_secret:secret, grant_type:'authorization_code', code
        }), signal:AbortSignal.timeout(10000)});
        if (!token.ok) {
          console.warn('[craps activity] Discord token exchange rejected', token.status);
          return json(401, {error:'Discord rejected the sign-in. Reopen the Activity to try again.'});
        }
        const {access_token} = await token.json();
        const who = await fetch(discord + '/users/@me', {headers:{Authorization:'Bearer ' + access_token}, signal:AbortSignal.timeout(10000)});
        if (!who.ok) {
          console.warn('[craps activity] Discord identity lookup rejected', who.status);
          return json(401, {error:'Discord sign-in expired.'});
        }
        const {id,global_name,username} = await who.json(), grant = grants.get(id);
        const now = Date.now();
        if (!grant || grant.until <= now) return json(403, {error:'Launch the Activity from a casino command to join.'});
        // Pop-out and refresh can create a new iframe. Reuse the room session
        // only after the new iframe independently signs in as the same user.
        if (!grant.session) {
          grant.session = randomBytes(32).toString('hex');
          grant.until = now + SESSION_MS;
          sessions.set(grant.session, {table:grant.table, until:grant.until});
        }
        sessions.get(grant.session).name = global_name || username || 'Player';
        games.store.setMetadata('casino:player-name:' + id, sessions.get(grant.session).name);
        return json(200, {session:grant.session, access_token, game:grant.game});
      }
      const session = sessions.get((req.headers.authorization || '').replace(/^Bearer /, ''));
      if (!session || session.until <= Date.now()) return json(401, {error:'Launch the Activity from a casino command to sign in again.'});
      if (url === '/leaderboard' && req.method === 'GET') {
        return json(200, {players:leaderboard(session.table.userId)});
      }
      if (url === '/rocket' && ['GET','POST'].includes(req.method)) {
        const body = req.method === 'POST' ? await readBody(req) : null;
        try { return json(200, rocket.visit(session, body)); }
        catch (error) {
          const safe = /^(Rocket |Choose |Stake must|Insufficient funds|Point games are paused)/.test(error.message);
          if (!safe) console.error('[rocket]', error);
          return json(400, {error:safe ? error.message : 'Unable to update Rocket.'});
        }
      }
      const solo = arcadeRoutes.get(url);
      if (solo && req.method === 'GET') {
        const user = session.table.userId;
        return json(200,{round:arcade.current(games.store,solo,user),balance:games.store.account(user)?.balance ?? 1000});
      }
      if (url === '/history/slots/mine' && req.method === 'GET')
        return json(200, {games:recentGames(games.store,'slots',Date.now(),session.table.userId)});
      const history = /^\/history\/([a-z]+)$/.exec(url);
      if (history && req.method === 'GET') return json(200, {games:recentGames(games.store,history[1])});
      if (url === '/presence' && req.method === 'POST') {
        const body = await readBody(req);
        const now=Date.now();
        return json(200, {players:presence.visit(session,body,now),incomingDuels:duels.incoming(games,session.table,now)});
      }
      if (url === '/blackjack' && req.method === 'GET') return json(200, blackjack.snapshot(games, session.table));
      if (url === '/duel' && req.method === 'GET') {
        const now=Date.now();
        return json(200,duels.snapshot(games,session.table,presence.players(session.table,now),now));
      }
      if ((wagers.has(url)||url==='/duel'||url==='/blackjack') && req.method === 'POST') {
        const body = await readBody(req);
        if (!/^[a-f0-9-]{36}$/.test(body?.id || '')) throw Error('Choose a valid table action.');
        const context = {operationKey:`activity:${url}:${session.table.userId}:${body.id}`, actorId:session.table.userId, now:Date.now()};
        if (url === '/blackjack') {
          const {id} = blackjack.play(games, session.table, body, context);
          onBlackjackChange(games.blackjackStatusById(id));
          return json(200, blackjack.snapshot(games, session.table));
        }
        if(url==='/duel'){
          const players=presence.players(session.table,context.now);
          duels.play(games,session.table,body,players,context);
          return json(200,duels.snapshot(games,session.table,players,context.now));
        }
        if (solo) {
          const user = session.table.userId;
          const result = arcade.play(games,solo,user,body,context);
          if (solo === "slots" && body.action === "reveal") return json(200,result);
          return json(200,{result,round:arcade.current(games.store,solo,user),balance:games.store.account(user).balance});
        }
        const {pick,stake,bets,picks}=body;
        const args = {...session.table,pick,stake,bets,picks,context};
        const result = url==='/roulette'&&bets!==undefined ? games.rouletteSpin(args) : games[wagers.get(url)](args);
        return json(200, {...result, balance:games.store.account(session.table.userId).balance});
      }
      const joining = url === '/enter' && req.method === 'POST';
      const playing = url === '/play' && req.method === 'POST';
      const reading = /^\/state(?:\/([a-f0-9-]{36}))?$/.exec(url);
      if (!joining && !playing && !(reading && req.method === 'GET')) return json(404, {error:'Unknown request.'});
      const body = joining || playing ? await readBody(req) : null;
      const now = Date.now();
      room.expire(now);
      if (reading && !reading[1]) return json(200, room.lobby(session.table,now));
      let entry = joining ? room.enter(session.table, body.slot, now)
        : room.get(session.table, playing ? String(body.tableId ?? '') : reading[1]);
      if (!entry) return json(410, {error:'This table closed after 10 minutes idle. Any unresolved stakes were returned.'});
      const players=presence.players(session.table,now,entry.id);
      if (playing) entry = room.play(entry, now, table => play(games, table, body,players));
      json(200, {...state(games, entry.table,players,now), tableId:entry.id, slot:entry.slot, deadline:entry.deadline});
    } catch (err) {
      if (url === '/session') console.warn('[craps activity] session setup failed', err.name);
      if (wagers.has(url)||url==='/duel'||url==='/blackjack') {
        const safe = /^(Blackjack |Only the |A blackjack |No players |You already |Double |Split |Choose |Stake must|Insufficient funds|Point games are paused|Duel is no longer pending|Both players need)/.test(err.message);
        return json(400, {error:safe ? err.message : 'Unable to use the table right now.'});
      }
      json(400, {error:felt.publicError(err)});
    }
  });
  server.listen(Number(port), '127.0.0.1');
  const expire = () => {
    try { rocket.tick(); }
    catch (error) { console.error('[rocket] settlement failed', error); }
    try { room.expire(Date.now()); }
    catch (error) { console.error('[craps activity] idle close failed', error); }
  };
  expire();
  setInterval(expire, 1000).unref();
  const clean = setInterval(() => {
    presence.prune(Date.now());
    for (const map of [grants, sessions]) for (const [key, value] of map) if (value.until < Date.now()) map.delete(key);
  }, 60000);
  clean.unref();
  return async (i, game = 'craps') => {
    const grant = grants.get(i.user.id);
    if (grant?.until > Date.now() && grant.table.guildId === i.guildId && grant.table.channelId === i.channelId) grant.game = game;
    else grants.set(i.user.id, {table:{guildId:i.guildId, channelId:i.channelId, userId:i.user.id}, game, until:Date.now()+300000});
    await i.launchActivity();
  };
}

async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') throw Error('Choose a valid request.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw Error('Choose a smaller request.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
module.exports = {start, play, state};
