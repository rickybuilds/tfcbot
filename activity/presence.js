'use strict';
const IDLE_MS = 20000;
const areas = new Map([
  ...Object.entries(require('../predictions/arcadeRules').names),
  ['rocket','Rocket'], ['casino','Lobby'], ['craps','Craps room'], ['blackjack','Blackjack'],
  ['roulette','Roulette'], ['keno','Keno'],
  ['coinflip','Coin Flip'], ['baccarat','Baccarat'], ['duel','Duels'],
]);

function createPresence(room) {
  const channels = new Map();
  function prune(now) {
    for (const [key,people] of channels) {
      for (const [id,person] of people) if (person.until<=now) people.delete(id);
      if (!people.size) channels.delete(key);
    }
  }
  return {
    prune,
    players(table,now,tableId) {
      prune(now);
      return [...(channels.get(JSON.stringify([table.guildId,table.channelId]))||[])]
        .filter(([,person])=>tableId===undefined||person.tableId===tableId)
        .map(([id,person])=>({id,name:person.name}));
    },
    visit({table,name}, body, now) {
      const area=areas.get(body?.game);
      if (!area) throw Error('Choose a casino game.');
      prune(now);
      const key=JSON.stringify([table.guildId,table.channelId]);
      let people=channels.get(key);
      if (!people) channels.set(key,people=new Map());
      const entry=body.game==='craps'&&typeof body.tableId==='string' ? room.get(table,body.tableId) : null;
      const slot=entry?.deadline>now ? entry.slot : null;
      people.set(table.userId,{name,area,slot,tableId:slot?entry.id:undefined,until:now+IDLE_MS});
      return [...people].map(([id,person])=>({
        name:person.name, location:person.slot ? 'Craps · Table '+person.slot : person.area,
        you:id===table.userId,
      })).sort((a,b)=>Number(b.you)-Number(a.you)||a.name.localeCompare(b.name));
    },
  };
}

module.exports = {createPresence};
