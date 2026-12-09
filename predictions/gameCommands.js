"use strict";
const amount=s=>/^[1-9]\d*$/.test(s||'')?Number(s):NaN;
function register(registry,games,{clock=Date.now,casinoChannelId='',adminRoleId=''}={}){
 const respond=(m,content)=>m.channel.send({content,allowedMentions:{parse:[]}});
 const wrap=(fn,casinoOnly=false)=>async (m,args)=>{
  if(!m.guild)return;
  if(casinoOnly&&(!casinoChannelId||String(m.channel?.id)!==String(casinoChannelId)))return;
  try{await fn(m,args,{operationKey:`game:${m.id}`,actorId:String(m.author.id),now:clock()});}
  catch(e){
   const known=/^(Stake must|Points must|Choose |Insufficient funds|Only the shooter|Only the challenged opponent|Craps |Duel is no longer pending|Both players need|Point games are paused)/.test(e.message || '');
   await respond(m,known?`Unable to play: ${e.message}`:'Unable to play right now. Please try again later.');
  }
 };
 registry.set('give',wrap(async(m,args,context)=>{
  const recipient=m.mentions?.users?.first();
  const mention=/^<@!?(\d+)>$/.exec(args[0]||'');
  if(args.length!==2||!recipient||recipient.bot||!mention||mention[1]!==String(recipient.id))return respond(m,'Usage: !give @player <points>');
  const r=games.give({userId:m.author.id,recipientId:recipient.id,points:amount(args[1]),context});
  await respond(m,`🎁 <@${r.senderId}> gave <@${r.recipientId}> **${r.points} points**.`);
 }));
 const bjTimers=new Map();
 const scheduleBj=r=>{const previous=bjTimers.get(r?.id);if(previous)clearTimeout(previous);bjTimers.delete(r?.id);if(!r||!['joining','playing'].includes(r.state))return;const delay=Math.max(0,r.deadline-clock()),timer=setTimeout(async()=>{try{const result=games.blackjackExpire({roundId:r.id,expectedDeadline:r.deadline,context:{operationKey:`blackjack-expire:${r.id}:${r.deadline}`,actorId:'system',now:clock()}});await refreshBj(result);scheduleBj(result);}catch(e){console.error('[blackjack timer]',e);}},delay);bjTimers.set(r.id,timer);timer.unref?.();};
 const refreshBj=async r=>{const ch=registry.client?.channels?.cache?.get(String(r.channel_id));if(ch&&r.message_id){const msg=await ch.messages.fetch(r.message_id).catch(()=>null);if(msg)await msg.edit(require('./blackjackPanel').panel(r)).catch(()=>null);}};
 const recoverBj=()=>{for(const r of games.store.db.prepare("SELECT id FROM point_blackjack_rounds WHERE state IN ('joining','playing')").all()){const round=games.blackjackStatusById(r.id);if(round){scheduleBj(round);if(round.deadline<=clock())void Promise.resolve().then(async()=>{const result=games.blackjackExpire({roundId:round.id,expectedDeadline:round.deadline,context:{operationKey:`blackjack-expire:${round.id}:${round.deadline}`,actorId:'system',now:clock()}});await refreshBj(result);scheduleBj(result);}).catch(e=>console.error('[blackjack recovery]',e));}}};
 registry.set('fixbj',async(m,args)=>{
  if(!m.guild)return;
  if(!adminRoleId||!m.member?.roles?.cache?.has(String(adminRoleId)))return respond(m,'Only admins can use `!fixbj`.');
  if(!casinoChannelId||String(m.channel?.id)!==String(casinoChannelId))return respond(m,`Use \`!fixbj\` in <#${casinoChannelId}>.`);
  if(args.length)return respond(m,'Usage: `!fixbj`');
  const context={operationKey:`game:${m.id}`,actorId:String(m.author.id),now:clock()};
  try{
   const result=games.blackjackCancel({guildId:m.guild.id,channelId:m.channel.id,context});
   if(!result)return respond(m,'No open blackjack table was found in this channel.');
   const timer=bjTimers.get(result.id);if(timer)clearTimeout(timer);bjTimers.delete(result.id);
   const cancelled={...games.blackjackStatusById(result.id),...result};
   await refreshBj(cancelled);
   await respond(m,`🃏 Blackjack table **${result.id}** cancelled. Refunded **${result.refundedPoints} points** across **${result.refundedPlayers} wagers**.`);
  }catch(e){await respond(m,/Point games are paused/.test(e.message||'')?`Unable to cancel blackjack: ${e.message}`:'Unable to cancel blackjack right now. Please try again.');}
 });
 if(typeof registry.client?.once==='function')registry.client.once('clientReady',recoverBj);else recoverBj();
 const launchActivity=require('../activity/server').start(games,round=>{
   scheduleBj(round);
   void refreshBj(round).catch(error=>console.error('[blackjack activity refresh]',error));
 });
 registry.set('casino',wrap(async(m)=>launchActivity
   ? m.channel.send({content:'**Casino**',components:[{type:1,components:[{type:2,style:1,label:'Open Casino',custom_id:'casino-activity:casino'}]}]})
   : respond(m,'The Casino Activity is unavailable right now.'),true));
 return async function handleInteraction(i){
  if(!i.isButton?.()&&!i.isModalSubmit?.()&&!i.isStringSelectMenu?.())return false;
  const id=String(i.customId||'');
  const launch=id==='craps-activity'||/^casino-activity:(casino|blackjack|roulette|keno)$/.test(id);
  const retired=/^point-(?:bj|felt|craps|duel):/.test(id);
  if(!launch&&!retired)return false;
  if(launch&&launchActivity&&i.isButton?.()&&i.guildId&&String(i.channelId)===String(casinoChannelId))await launchActivity(i,'casino');
  else await i.reply({content:retired?'This game moved to the Casino Activity. Run `!casino` in the casino channel.':'The Casino Activity is unavailable here.',ephemeral:true});
  return true;
 };
}
module.exports={register};
