import {DiscordSDK} from '@discord/embedded-app-sdk';
import {casinoGames} from './casinoGames';
import {setupSideGames} from './sideGames';
const el=id=>document.getElementById(id);
const roomNotice=el('room-notice');
const nums=[4,5,6,8,9,10];
let chip, session, current, pending=false, polling=false, generation=0;
let lastSeenRoll, rolling=false, tableId;
let activeGame='craps';
const pipPositions=[[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]];
const dice = [0,1].map(()=>{
  const die=document.createElement('span');
  die.className='die';
  die.setAttribute('aria-hidden','true');
  for(let i=0;i<9;i++)die.append(document.createElement('span'));
  el('dice').append(die);
  return die;
});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function showDice(values){
  const rolled=values?.length===2;
  if(!rolling)el('dice').setAttribute('aria-label',rolled?'Dice: '+values.join(' and '):'Dice have not been rolled');
  dice.forEach((die,index)=>{
    die.classList.toggle('unrolled',!rolled);
    const pips=pipPositions[(values?.[index]||1)-1];
    [...die.children].forEach((pip,position)=>pip.classList.toggle('pip',pips.includes(position)));
  });
}
async function animateDice(){
  rolling=true;el('dice').classList.add('rolling');
  for(let frame=0;frame<12;frame++){
    showDice([Math.floor(Math.random()*6)+1,Math.floor(Math.random()*6)+1]);
    await pause(85);
  }
  el('dice').classList.remove('rolling');rolling=false;
  showDice(current?.dice);
}
function describeRoll(roll){
  if(!roll)return;
  const payouts=roll.payout.filter(item=>item.amount>0).map(item=>`${item.name} paid ${item.amount.toLocaleString()} pts`);
  el('notice').textContent=`Rolled ${roll.sum}. ${payouts.length?payouts.join(' · '):'No payout this roll.'}`;
}
const names=new Map([['pass','Pass Line'],['dont','Don’t Pass'],['field','Field'],['come','Come'],['dontcome','Don’t Come']]);
for(const n of nums){
  const b=document.createElement('button');b.dataset.pick='place_'+n;b.textContent=n;
  el('places').append(b);names.set(b.dataset.pick,'Place '+n);
}
function option(value,label){el('extras').add(new Option(label,value));names.set(value,label);}
for(const [key,label] of [['horn','Horn'],['anycraps','Any craps'],['fire','Fire'],['odds_pass','Pass odds'],['odds_dont','Don’t Pass odds']])option(key,label);
for(const n of nums){option('lay_'+n,'Lay '+n);option('odds_come_'+n,'Come odds '+n);option('odds_dontcome_'+n,'Don’t Come odds '+n);}
for(const n of [4,6,8,10])option('hardway_'+n,'Hard '+n);
for(const n of [2,3,11,12])option('prop_'+n,'Roll '+n);
for(const n of [10,25,100,500,1000]){
  const b=document.createElement('button');b.textContent=n;b.onclick=()=>{chip=n;el('craps-chip').value=n;draw()};el('chips').append(b);
}
el('craps-chip').oninput=()=>{chip=el('craps-chip').valueAsNumber;draw();};
function key(b){return b.number ? b.kind+'_'+b.number : b.kind;}
const removable=new Set(['place','dont','field','prop','anycraps','horn','fire','hardway','lay','dontcome','odds_pass','odds_dont','odds_come','odds_dontcome']);
const switchable=new Set(['place','hardway','lay','odds_pass','odds_dont','odds_come','odds_dontcome']);
function draw(){
  el('back').disabled=pending;
  for(const b of el('chips').children){b.setAttribute('aria-pressed',Number(b.textContent)===chip);b.disabled=pending;}
  el('craps-chip').disabled=pending;
  for(const b of document.querySelectorAll('[data-pick]')){
    const k=b.dataset.pick, place=k.startsWith('place_'),line=['pass','dont'].includes(k);
    b.disabled=!current||pending||(line?!!current.point:place||['come','dontcome'].includes(k)?!current.point:!current.active);
    b.classList.toggle('on',place && current?.point===Number(k.slice(6)));
    b.querySelector('.amount')?.remove();
    const total=current?.bets.filter(w=>key(w)===k).reduce((a,w)=>a+w.stake,0);
    if(total){const tag=document.createElement('span');tag.className='amount';tag.textContent=total.toLocaleString();b.append(tag);}
  }
  el('roll').disabled=!current?.active||pending;el('extraBet').disabled=!current?.active||pending;
  el('craps-cancel').hidden=!current?.canCancel;
  el('craps-cancel').disabled=pending;
  if(!current)return;
  el('phase').textContent=(current.point?'Point on · '+current.point:'Puck off · Come-out')+(current.shooter?' · You shoot':'');
  if(current.firePoints?.length)el('phase').textContent+=' · Fire: '+current.firePoints.join(', ');
  if(!rolling)showDice(current.dice);
  el('balance').textContent=current.balance.toLocaleString();el('bets').replaceChildren();
  for(const w of current.bets){
    const li=document.createElement('li');li.textContent=(names.get(key(w))||[w.kind,w.number].filter(Boolean).join(' '))+' · '+w.stake.toLocaleString()+' pts';
    const controls=document.createElement('div');
    if(switchable.has(w.kind)){
      const select=document.createElement('select');
      select.setAttribute('aria-label','Working state for '+key(w));
      for(const mode of ['auto','on','off'])select.add(new Option(mode,mode,false,w.working===mode));
      select.disabled=pending;
      select.onchange=()=>act('working',undefined,{kind:w.kind,number:w.number,working:select.value});
      controls.append(select);
    }
    if(removable.has(w.kind)){const b=document.createElement('button');b.textContent='Take down';b.disabled=pending;b.onclick=()=>act('take',undefined,{kind:w.kind,number:w.number});controls.append(b);}
    if(controls.childElementCount)li.append(controls);
    el('bets').append(li);
  }
  if(!current.bets.length)el('bets').textContent='No chips down.';
}
async function api(route, body){
  const res=await fetch('/'+route,{signal:AbortSignal.timeout(25000),method:body?'POST':'GET',headers:{...(session?{Authorization:'Bearer '+session}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error||'Connection failed.'),{status:res.status});return data;
}
const tableRows=new Map();
function drawRoom(data){
  el('balance').textContent=data.balance.toLocaleString();
  for(const [slot,{row}] of tableRows)if(!data.tables.some(table=>table.slot===slot)){row.remove();tableRows.delete(slot);}
  for(const {slot,open,point} of data.tables){
    if(!tableRows.has(slot)){
      const row=document.createElement('li'), body=document.createElement('div');
      const title=document.createElement('strong'), status=document.createElement('small');
      const button=document.createElement('button');
      title.textContent=slot===4?'Carryover table':'Table '+slot;
      button.setAttribute('aria-label','Open or join table '+slot);
      button.onclick=()=>enter(slot);
      body.append(title,status);row.append(body,button);el('tables').append(row);
      tableRows.set(slot,{row,status,button});
    }
    const {status,button}=tableRows.get(slot);
    status.textContent=open?(point?'Point '+point:'Come-out'):'Available';
    button.textContent=open?'Join table':'Open table';
    button.disabled=pending;
  }
}
function backToRoom(message='Tables close after 10 minutes without play.'){
  generation++;tableId=null;current=null;lastSeenRoll=null;
  el('table').hidden=true;el('room').hidden=false;
  el('room-notice').textContent=message;el('room-title').focus();
  void syncPresence();
}
async function enter(slot){
  if(pending)return;
  pending=true;generation++;
  for(const {button} of tableRows.values())button.disabled=true;
  try{
    current=await api('enter',{slot});tableId=current.tableId;lastSeenRoll=current.lastRoll?.eventId;
    el('room').hidden=true;el('table').hidden=false;
    el('table-title').textContent=slot===4?'Carryover table':'Table '+slot;
    el('notice').textContent='Select a chip, then tap a wager.';
    el('table-title').focus();
    void syncPresence();
  }catch(e){el('room-notice').textContent=e.message;}
  finally{pending=false;draw();for(const {button} of tableRows.values())button.disabled=false;}
}
el('back').onclick=()=>{backToRoom();void sync();};
async function sync(){
  if(activeGame!=='craps'||pending||polling)return;const version=generation;polling=true;
  try{const data=await api(tableId?'state/'+tableId:'state');if(version===generation){
    if(!tableId){drawRoom(data);return;}
    const newRoll=data.lastRoll?.eventId && lastSeenRoll && data.lastRoll.eventId!==lastSeenRoll;
    current=data;draw();
    if(newRoll){lastSeenRoll=data.lastRoll.eventId;pending=true;draw();await animateDice();pending=false;draw();describeRoll(data.lastRoll);}
    else if(data.lastRoll?.eventId)lastSeenRoll=data.lastRoll.eventId;
  }}
  catch(e){if(version===generation){
    if(e.status===410)backToRoom(e.message);
    else if(tableId){current=null;draw();el('notice').textContent=e.message;}
    else el('room-notice').textContent=e.message;
  }}finally{polling=false;}
}
async function act(action,pick,fields={}){
  if(!current||pending)return;
  if(action==='bet' && chip===undefined){el('notice').textContent='Select a chip first.';return;}
  pending=true;generation++;draw();
  const animation=action==='roll'?animateDice():null;
  try{
    current=await api('play',{tableId,action,pick,stake:chip,id:crypto.randomUUID(),revision:current.revision,...fields});
    if(animation)await animation;
    if(action==='roll'){
      lastSeenRoll=current.lastRoll?.eventId;
      showDice(current.dice);describeRoll(current.lastRoll);
    }else el('notice').textContent={take:'Wager returned.',working:'Wager setting updated.',cancel:'Round cancelled. Wagers returned.'}[action]||chip+' pts added to '+names.get(pick)+'.';
  }catch(e){
    if(animation)await animation;
    if(e.status===410)backToRoom(e.message);
    else el('notice').textContent=e.message;
  }finally{pending=false;draw();await sync();}
}
for(const b of document.querySelectorAll('[data-pick]')){
  b.onclick=()=>act('bet',b.dataset.pick);
  b.oncontextmenu=event=>{
    event.preventDefault();
    const bet=current?.bets.find(w=>key(w)===b.dataset.pick && removable.has(w.kind));
    if(bet)void act('take',undefined,{kind:bet.kind,number:bet.number});
  };
}
el('roll').onclick=()=>act('roll');el('extraBet').onclick=()=>act('bet',el('extras').value);
el('craps-cancel').onclick=()=>{if(confirm('Cancel this round and return the wagers?'))void act('cancel');};
draw();
const otherGames=casinoGames(api, value=>{el('balance').textContent=value.toLocaleString();});
const sideGames=setupSideGames(api,value=>{el('balance').textContent=value.toLocaleString();});
const gameButtons=[...el('casino-games').querySelectorAll('button')];
let checkingPresence=false, lastRoster;
async function syncPresence(){
  if(checkingPresence||!session)return;
  checkingPresence=true;
  try{
    const {players,incomingDuels}=await api('presence',{game:activeGame,tableId:activeGame==='craps'?tableId:null});
    el('casino-games').querySelector('[data-game=duel]').textContent=incomingDuels?'Duels ('+incomingDuels+')':'Duels';
    const roster=JSON.stringify(players);
    if(roster===lastRoster)return;
    lastRoster=roster;
    el('presence-count').textContent='Players here ('+players.length+')';
    el('presence-list').replaceChildren(...players.map(({name,location,you})=>{
      const item=document.createElement('li'), label=document.createElement('strong'), place=document.createElement('span');
      label.textContent=name+(you?' (you)':'');
      place.textContent=location;
      item.append(label,place);
      return item;
    }));
    el('presence').hidden=false;
  }catch{
    lastRoster=undefined;
    el('presence').hidden=true;
  }finally{checkingPresence=false;}
}
let historyRequest = 0;
async function refreshHistory() {
  const panel = el('casino-history');
  if (panel.hidden || !panel.open) return;
  const game = activeGame, request = ++historyRequest;
  const status = el('casino-history-status');
  try {
    const {games} = await api('history/' + game);
    if (request !== historyRequest || activeGame !== game) return;
    const rows = games.map(({outcome,players}) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = outcome;
      const summary = document.createElement('span');
      summary.textContent = players.map(({name,net}) =>
        name + ' · ' + (net > 0 ? '+' : '') + net.toLocaleString() + ' pts'
      ).join(' / ');
      row.append(title,summary);
      return row;
    });
    el('casino-history-list').replaceChildren(...rows);
    status.textContent = games.length ? '' : 'No completed games yet.';
  } catch {
    if (request === historyRequest && activeGame === game) status.textContent = 'Could not load recent games.';
  }
}
el('casino-history').ontoggle = () => void refreshHistory();

async function selectGame(game){
  if(!gameButtons.some(button=>button.dataset.game===game))game='casino';
  if(activeGame==='craps'&&pending)return;
  if (activeGame !== game) {
    el('casino-history-list').replaceChildren();
    el('casino-history-status').textContent = '';
  }
  activeGame=game;
  el('casino-history').hidden = game === 'casino';
  void refreshHistory();
  generation++;
  el('room').hidden=game!=='craps'||!!tableId;
  el('table').hidden=game!=='craps'||!tableId;
  el('casino-home').hidden=game!=='casino';
  for(const name of ['blackjack','roulette','keno','coinflip','baccarat','duel'])el(name).hidden=game!==name;
  for(const button of gameButtons)button.setAttribute('aria-pressed',button.dataset.game===game);
  void syncPresence();
  if(game==='blackjack')await otherGames.pollBlackjack();
  else if(game==='craps')await sync();
  else if(game==='duel')await sideGames.poll();
}
for(const button of gameButtons)button.onclick=()=>void selectGame(button.dataset.game);
async function connect(){
  const {clientId,maxStake,rouletteMaxStake}=await startupStep('load the casino settings',()=>api('config'));
  otherGames.setLimit(maxStake,rouletteMaxStake);
  sideGames.setLimit(maxStake);
  const sdk=await startupStep('connect to Discord',async()=>{
    const client=new DiscordSDK(clientId);
    await client.ready();
    return client;
  });
  const {code}=await startupStep('authorize with Discord',()=>sdk.commands.authorize({client_id:clientId,response_type:'code',scope:['identify'],prompt:'none',state:''}));
  const auth=await startupStep('start the casino session',()=>api('session',{code}));
  await startupStep('confirm the Discord sign-in',()=>sdk.commands.authenticate({access_token:auth.access_token}));
  session=auth.session;
  const lobby=await startupStep('load the craps tables',()=>api('state'));
  drawRoom(lobby);
  roomNotice.textContent='Tables close after 10 minutes without play.';
  el('casino-games').hidden=false;
  await selectGame(auth.game || 'craps');
  setInterval(syncPresence,5000);
  setInterval(refreshHistory,5000);
  setInterval(()=>activeGame==='blackjack'?otherGames.pollBlackjack():activeGame==='duel'?sideGames.poll():sync(),2000);
}
async function startupStep(step, run){
  roomNotice.textContent=`Waiting to ${step}…`;
  let timer;
  try{
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out.')),25000);
    });
    return await Promise.race([run(),timeout]);
  }catch(error){
    console.warn('[craps activity] Startup failed:',step,error?.status ?? error?.name ?? 'SDK error');
    const detail=error?.status ? error.message+' ' : '';
    throw Error(`Could not ${step}. ${detail}Close the Activity and reopen it from a casino command.`);
  }finally{clearTimeout(timer);}
}
roomNotice.dataset.started='true';
connect().catch(error=>{roomNotice.textContent=error.message;});
