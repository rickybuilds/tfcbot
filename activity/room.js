'use strict';
const {randomUUID} = require('node:crypto');
const {rollKey} = require('../predictions/crapsFelt');

const IDLE_MS = 10 * 60 * 1000;
const slots = [1, 2, 3];
const carryoverSlot=4;
const shooterKey=table=>rollKey(table)+':next-shooter';
const tableContext = (row, userId) => ({
  guildId: row.guild_id, channelId: 'craps-activity:' + row.instance_id, userId,
});

function createRoom(games) {
  const {store} = games;
  const find = store.db.prepare('SELECT * FROM point_craps_activity_tables WHERE guild_id=? AND channel_id=? AND instance_id=?');
  const list = store.db.prepare('SELECT * FROM point_craps_activity_tables WHERE guild_id=? AND channel_id=?');
  const due = store.db.prepare('SELECT * FROM point_craps_activity_tables WHERE deadline<=?');
  const insert = store.db.prepare('INSERT INTO point_craps_activity_tables VALUES (?,?,?,?,?)');
  const touch = store.db.prepare('UPDATE point_craps_activity_tables SET deadline=? WHERE instance_id=?');
  const remove = store.db.prepare('DELETE FROM point_craps_activity_tables WHERE instance_id=?');
  const removeRoll = store.db.prepare('DELETE FROM prediction_meta WHERE key=?');
  const removeFire = store.db.prepare('DELETE FROM point_craps_fire_hands WHERE guild_id=? AND channel_id=?');
  const moveRound=store.db.prepare('UPDATE point_craps_rounds SET channel_id=? WHERE id=?');
  const moveFire=store.db.prepare('UPDATE point_craps_fire_hands SET channel_id=? WHERE guild_id=? AND channel_id=?');

  function expire(now) {
    for (const row of due.all(now)) {
      store.atomic(() => {
        const current = find.get(row.guild_id, row.channel_id, row.instance_id);
        if (!current || current.deadline > now) return;
        const context = {operationKey: 'craps-idle:' + row.instance_id, actorId: 'system', now};
        const table = tableContext(row, context.actorId);
        const round = games.crapsStatus(table);
        if (round) games.crapsRefundRound(round, context);
        removeRoll.run(rollKey(table));
        removeRoll.run(shooterKey(table));
        removeFire.run(table.guildId, table.channelId);
        remove.run(row.instance_id);
      });
    }
  }

  function importChatTable(table,now) {
    store.atomic(()=>{
      const round=games.crapsStatus(table);
      if(!round)return;
      const {guildId,channelId}=table;
      if(list.all(guildId,channelId).some(row=>row.slot===carryoverSlot))return;
      const id=randomUUID();
      const entry=tableContext({guild_id:guildId,instance_id:id});
      insert.run(guildId,channelId,carryoverSlot,id,now+IDLE_MS);
      moveRound.run(entry.channelId,round.id);
      moveFire.run(entry.channelId,guildId,channelId);
      const last=store.metadata(rollKey(table));
      if(last)store.setMetadata(rollKey(entry),last);
      removeRoll.run(rollKey(table));
    });
  }

  function lobby({guildId, channelId, userId},now=Date.now()) {
    importChatTable({guildId,channelId},now);
    const opened = list.all(guildId, channelId);
    return {
      balance: store.account(userId)?.balance ?? 1000,
      tables: [...slots,...opened.filter(row=>row.slot===carryoverSlot).map(row=>row.slot)].map(slot => {
        const row = opened.find(table => table.slot === slot);
        return {slot, open: !!row, point: row ? games.crapsStatus(tableContext(row))?.point || 0 : 0};
      }),
    };
  }

  function enter({guildId, channelId, userId}, slot, now) {
    return store.atomic(() => {
      const existing = list.all(guildId, channelId).find(row => row.slot === slot);
      if (existing) return view(existing, userId);
      if (!slots.includes(slot)) throw Error('Choose a table from the room.');
      const instanceId = randomUUID();
      insert.run(guildId, channelId, slot, instanceId, now + IDLE_MS);
      return view(find.get(guildId, channelId, instanceId), userId);
    });
  }

  function view(row, userId) {
    return {id: row.instance_id, slot: row.slot, deadline: row.deadline, table: tableContext(row, userId)};
  }

  return {
    expire, lobby, enter,
    get({guildId, channelId, userId}, id) {
      const row = find.get(guildId, channelId, id);
      return row && view(row, userId);
    },
    play(entry, now, apply) {
      return store.atomic(() => {
        apply(entry.table);
        touch.run(now + IDLE_MS, entry.id);
        return {...entry, deadline: now + IDLE_MS};
      });
    },
  };
}

module.exports = {createRoom, IDLE_MS, shooterKey};
