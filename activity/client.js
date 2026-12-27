import {setupStandings} from './standings';
import {decorateCasino} from './marquee';
import {DiscordSDK} from '@discord/embedded-app-sdk';
import {casinoGames} from './casinoGames';
import {setupSideGames} from './sideGames';
const el=id=>document.getElementById(id);
const startupNotice=el('casino-startup-notice');
const nums=[4,5,6,8,9,10];
let chip=el('craps-chip').valueAsNumber, session, current, pending=false, polling=false, generation=0;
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
const names=new Map();
const spots=new Map();
const pointBoxes=new Map();
const lines=el('craps-lines');
const center=el('craps-center-bets');
const switchable=new Set(['place','hardway','buy','lay','odds_pass','odds_dont','odds_come','odds_dontcome']);

function workingNow(wager, point){
  return wager.working==='on' || (wager.working==='auto' &&
    (!!point || !['place','buy','hardway','odds_come'].includes(wager.kind)));
}

function spot(parent, pick, label, payout, canBet=state=>state.active, displayOnly=false){
  const numbered=pick.match(/^(?:odds_)?(?:dontcome|come|lay|buy)_(\d+)$/);
  names.set(pick,numbered?label+' '+numbered[1]:label);
  const box=document.createElement('div');
  box.className='craps-spot';
  const target=document.createElement(displayOnly?'div':'button');
  target.className='craps-target';
  target.append(label);
  const odds=document.createElement('small');
  target.append(odds);
  if(!displayOnly){
    target.type='button';
    target.onclick=()=>act('bet',pick);
  }
  const stack=document.createElement(switchable.has(pick.replace(/_\d+$/,''))?'button':'span');
  stack.className='craps-stack';
  if(stack.tagName==='BUTTON'){
    stack.type='button';
    stack.onclick=()=>{
      const wager=current?.bets.find(w=>key(w)===pick);
      if(wager)void act('working',undefined,{
        kind:wager.kind,number:wager.number,working:workingNow(wager,current.point)?'off':'on',
      });
    };
  }
  box.append(target,stack);
  parent.append(box);
  spots.set(pick,{target,stack,odds,payout,canBet});
  return box;
}

function trueOdds(n, dark){
  const ratio=[4,10].includes(n)?[2,1]:[5,9].includes(n)?[3,2]:[6,5];
  return (dark?[...ratio].reverse():ratio).join(':');
}
const hasBet=(state, pick)=>state.bets.some(w=>key(w)===pick);
const canLine=state=>!state.point && !state.bets.some(w=>w.kind==='pass'||w.kind==='dont');

for(const n of nums){
  const column=document.createElement('section');
  column.className='craps-number';
  column.setAttribute('aria-label','Point '+n);
  el('craps-numbers').append(column);
  const payout=[4,10].includes(n)?'9:5':[5,9].includes(n)?'7:5':'7:6';
  const pointBox=spot(column,'place_'+n,String(n),'Place · '+payout,state=>!!state.point);
  pointBox.classList.add('craps-point');
  pointBoxes.set(n,pointBox);
  if([4,5,9,10].includes(n)){
    spot(column,'buy_'+n,'Buy',trueOdds(n,false)+' less vig',state=>state.active&&!hasBet(state,'buy_'+n));
  }else{
    const space=document.createElement('div');
    space.className='buy-spacer';
    if(n===6){
      const brand=document.createElement('span');
      brand.textContent='No Name Craps';
      space.append(brand);
    }
    column.append(space);
  }
  spot(column,'lay_'+n,'Lay',trueOdds(n,true)+' less vig',state=>state.active&&!hasBet(state,'lay_'+n));
  for(const [kind,label] of [['come','Come'],['dontcome','Don’t Come']]){
    spot(column,kind+'_'+n,label,'1:1',undefined,true);
    spot(column,'odds_'+kind+'_'+n,label+' odds',trueOdds(n,kind==='dontcome'),state=>hasBet(state,kind+'_'+n));
  }
}
spot(lines,'dontcome','Don’t Come Bar','1:1 · 12 pushes',state=>!!state.point);
spot(lines,'come','Come','1:1',state=>!!state.point);
spot(lines,'field','Field','3, 4, 9, 10, 11 pay 1:1 · 2 and 12 pay 3:1').classList.add('craps-field');
for(const [kind,label] of [['dont','Don’t Pass'],['pass','Pass Line']]){
  spot(lines,kind,label,kind==='dont'?'1:1 · 12 pushes':'1:1',canLine);
}
for(const [kind,label] of [['dont','Don’t Pass'],['pass','Pass Line']]){
  spot(lines,'odds_'+kind,label+' odds',state=>state?.point?trueOdds(state.point,kind==='dont'):'True odds',
    state=>!!state.point && hasBet(state,kind));
}
spot(center,'anyseven','Any Seven','One roll · 4:1').classList.add('wide','one-roll');
const pairs={4:'⚁ ⚁',6:'⚂ ⚂',8:'⚃ ⚃',10:'⚄ ⚄'};
for(const n of [4,6,8,10]){
  spot(center,'hardway_'+n,'Hard '+n,pairs[n]+' · '+([4,10].includes(n)?'7:1':'9:1'),
    state=>state.active&&!hasBet(state,'hardway_'+n));
}
for(const n of [2,3,11,12])spot(center,'prop_'+n,'Roll '+n,[2,12].includes(n)?'30:1':'15:1');
spot(center,'anycraps','Any Craps','2, 3, 12 · 7:1').classList.add('wide','one-roll');
spot(center,'horn','Horn','2 / 12 pay 27:4 · 3 / 11 pay 3:1 · Multiples of 4');
spot(center,'fire','Fire','4 points pay 24:1 · 5 pay 249:1 · 6 pay 999:1',
  state=>state.fireOpen&&!hasBet(state,'fire'));
for(const n of [10,25,100,500,1000]){
  const b=document.createElement('button');b.textContent=n;b.onclick=()=>{chip=n;el('craps-chip').value=n;draw()};el('chips').append(b);
}
el('craps-chip').oninput=()=>{chip=el('craps-chip').valueAsNumber;draw();};
function key(b){
  return b.number && !['odds_pass','odds_dont'].includes(b.kind) ? b.kind+'_'+b.number : b.kind;
}
const removable=new Set(['place','dont','field','prop','anycraps','anyseven','horn','fire','hardway','buy','lay','dontcome','odds_pass','odds_dont','odds_come','odds_dontcome']);
let historySignature;
function canRepeat(bet){
  const target=spots.get(bet.pick)?.target;
  return target && !target.disabled && bet.stake<=current.balance;
}
function repeatBet(bet){
  return act('bet',bet.pick,{stake:bet.stake,working:bet.working});
}
function drawRebet(){
  const button=el('craps-rebet');
  const choice=el('craps-rebet-choice');
  const latest=current.rollHistory.find(roll=>roll.results.some(b=>b.pick));
  const bets=latest?.results.filter(canRepeat) || [];
  choice.replaceChildren(...bets.map((bet,i)=>new Option(bet.name+' · '+bet.stake.toLocaleString(),i)));
  choice.hidden=bets.length<2;
  button.disabled=pending||!bets.length;
  button.textContent=bets.length===1?'Rebet · '+bets[0].stake.toLocaleString():'Rebet';
  button.title=bets.length===1?bets[0].name:'Repeat a settled wager';
  button.onclick=()=>repeatBet(bets[choice.selectedIndex]);
}
function drawHistory(){
  // Keep keyboard focus and scroll position across unchanged table polls.
  const signature=JSON.stringify([current.rollHistory,current.revision,current.balance,current.bets,current.fireOpen,pending]);
  if(signature===historySignature)return;
  historySignature=signature;
  drawRebet();
  const panel=el('craps-history');
  panel.replaceChildren();
  for(const roll of current.rollHistory){
    const row=document.createElement('section');
    const total=document.createElement('strong');
    total.textContent=roll.dice.join(' + ')+' = '+roll.sum;
    row.append(total);
    if(!roll.results.length)row.append(' · —');
    for(const bet of roll.results){
      const line=document.createElement('div');
      const amount=document.createElement('b');
      amount.textContent=(bet.net>0?'+':'')+bet.net.toLocaleString();
      amount.className=bet.net<0?'loss':bet.net>0?'win':'';
      line.append(bet.name+' ',amount);
      row.append(line);
      if(!bet.pick)continue;
      const button=document.createElement('button');
      button.textContent='Rebet '+bet.stake.toLocaleString();
      button.disabled=pending||!canRepeat(bet);
      button.onclick=()=>repeatBet(bet);
      row.append(button);
    }
    panel.append(row);
  }
  if(!panel.childElementCount)panel.textContent='Waiting for the first roll.';
}
function draw(){
  el('back').disabled=pending;
  for(const b of el('chips').children){b.setAttribute('aria-pressed',Number(b.textContent)===chip);b.disabled=pending;}
  el('craps-chip').disabled=pending;
  const puck=el('craps-puck');
  const point=current?.point;
  const puckHome=pointBoxes.get(point)||document.querySelector('.craps-puck-rest');
  if(puck.parentNode!==puckHome)puckHome.prepend(puck);
  puck.textContent=point?'ON':'OFF';
  puck.classList.toggle('working',!!point);
  for(const [pick,{target,stack,odds,payout,canBet}] of spots){
    const active=current?.bets.filter(w=>key(w)===pick)||[];
    const wager=active[0];
    const total=active.reduce((sum,w)=>sum+w.stake,0);
    const toggle=stack.tagName==='BUTTON';
    const working=toggle&&wager&&workingNow(wager,point);
    const displayOnly=target.tagName!=='BUTTON';
    target.parentNode.hidden=displayOnly&&!total;
    target.disabled=pending||!current||!canBet(current)||(pick.startsWith('odds_')&&!!wager);
    odds.textContent=typeof payout==='function'?payout(current):payout;
    stack.hidden=!total;
    stack.textContent=total ? total.toLocaleString()+' pts'+(toggle?(working?' · ON':' · OFF'):'') : '';
    if(toggle){
      stack.disabled=pending||!wager;
      stack.setAttribute('aria-pressed',!!working);
      stack.setAttribute('aria-label',names.get(pick)+': '+stack.textContent+'. Turn '+(working?'off':'on'));
    }
  }
  el('roll').disabled=!current?.canRoll||pending;
  el('pass-shooter').hidden=!current?.canPass;
  el('pass-shooter').disabled=pending;
  el('craps-cancel').hidden=!current?.canCancel;
  el('craps-cancel').disabled=pending;
  if(!current){
    historySignature=undefined;
    el('craps-rebet').disabled=true;
    el('craps-rebet-choice').hidden=true;
    return;
  }
  el('craps-shooter').textContent=current.shooterName&&current.shooterName!=='Another player'?current.shooterName+(current.shooter?' (you)':''):current.shooter?'You':current.shooterName||'Waiting for a shooter';
  drawHistory();
  el('phase').textContent=(current.point?'Point on · '+current.point:'Puck off · Come-out')+
    (current.shooter?' · You shoot':current.shooterName?' · '+current.shooterName+' shoots':'');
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
    if(removable.has(w.kind)&&(w.kind!=='fire'||current.fireOpen)){const b=document.createElement('button');b.textContent='Take down';b.disabled=pending;b.onclick=()=>act('take',undefined,{kind:w.kind,number:w.number});controls.append(b);}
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
    el('notice').textContent='Tap a spot to bet. Tap an ON or OFF chip stack to change whether it works.';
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
  if(action==='bet' && fields.stake===undefined && !el('craps-chip').checkValidity()){
    el('notice').textContent='Choose a whole chip value of at least 1.';
    el('craps-chip').focus();
    return;
  }
  pending=true;generation++;draw();
  const animation=action==='roll'?animateDice():null;
  try{
    current=await api('play',{tableId,action,pick,stake:action==='bet'?chip:undefined,id:crypto.randomUUID(),revision:current.revision,...fields});
    if(animation)await animation;
    if(action==='roll'){
      lastSeenRoll=current.lastRoll?.eventId;
      showDice(current.dice);describeRoll(current.lastRoll);
    }else el('notice').textContent={take:'Wager returned.',working:'Wager setting updated.',cancel:'Round cancelled. Wagers returned.','pass-shooter':'Dice passed.'}[action]||(fields.stake??chip)+' pts added to '+names.get(pick)+'.';
  }catch(e){
    if(animation)await animation;
    if(e.status===410)backToRoom(e.message);
    else el('notice').textContent=e.message;
  }finally{pending=false;draw();await sync();}
}
el('roll').onclick=()=>act('roll');
el('pass-shooter').onclick=()=>act('pass-shooter');
el('craps-cancel').onclick=()=>{if(confirm('Cancel this round and return the wagers?'))void act('cancel');};
draw();
const otherGames=casinoGames(api, value=>{el('balance').textContent=value.toLocaleString();});
const sideGames=setupSideGames(api,value=>{el('balance').textContent=value.toLocaleString();});
import {setupRocket} from './rocket';
const rocket=setupRocket(api);
import {setupArcade} from './arcade';
const arcade=setupArcade(api, refreshHistory);
const gameButtons=[...el('casino-games').querySelectorAll('button')];
const standings=setupStandings(api,gameButtons);
decorateCasino(gameButtons);
let checkingPresence=false, lastRoster;
async function syncPresence(){
  if(checkingPresence||!session)return;
  checkingPresence=true;
  try{
    const {players,incomingDuels}=await api('presence',{game:activeGame,tableId:activeGame==='craps'?tableId:null});
    el('casino-games').querySelector('[data-game=duel] span').textContent=incomingDuels?'Duels ('+incomingDuels+')':'Duels';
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
  if (activeGame === 'slots' && el('slots').querySelector('.arcade-stage').inert) return;
  const game = activeGame, request = ++historyRequest;
  const status = el('casino-history-status');
  try {
    const mine = game === 'slots' && el('slots-history-view').value === 'mine';
    const {games} = await api('history/' + game + (mine ? '/mine' : ''));
    if (request !== historyRequest || activeGame !== game) return;
    const rows = games.map(({outcome,players,stake,returned}) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = outcome;
      const summary = document.createElement('span');
      summary.textContent = mine
        ? 'Cost ' + stake.toLocaleString() + ' · Returned ' + returned.toLocaleString() +
          ' · Net ' + players[0].net.toLocaleString() + ' pts'
        : players.map(({name,net}) =>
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
el('slots-history-view').onchange = () => {
  historyRequest++;
  el('casino-history-list').replaceChildren();
  void refreshHistory();
};
el('casino-history').ontoggle = () => void refreshHistory();

async function selectGame(game){
  if(!gameButtons.some(button=>button.dataset.game===game))game='casino';
  if(activeGame==='craps'&&pending)return;
  if (activeGame !== game) {
    el('casino-history-list').replaceChildren();
    el('casino-history-status').textContent = '';
  }
  el('slots-history-view').hidden = game !== 'slots';
  if (game === 'slots' && activeGame !== game) el('casino-history').open = true;
  activeGame=game;
  el('casino-history').hidden = game === 'casino'||game === 'rocket';
  rocket.select(game);
  void refreshHistory();
  generation++;
  el('room').hidden=game!=='craps'||!!tableId;
  el('table').hidden=game!=='craps'||!tableId;
  el('casino-home').hidden=game!=='casino';
  for(const name of ['blackjack','roulette','keno','coinflip','baccarat','duel'])el(name).hidden=game!==name;
  arcade.select(game);
  standings(game==='casino');
  for(const button of gameButtons)button.setAttribute('aria-pressed',button.dataset.game===game);
  void syncPresence();
  if(game==='blackjack')await otherGames.pollBlackjack();
  else if(game==='craps')await sync();
  else if(game==='duel')await sideGames.poll();
}
for(const button of gameButtons)button.onclick=()=>void selectGame(button.dataset.game);
async function connect(){
  const {clientId,maxStake,rouletteMaxStake,rocketMaxStake}=await startupStep('load the casino settings',()=>api('config'));
  otherGames.setLimit(maxStake,rouletteMaxStake);
  sideGames.setLimit(maxStake);
  arcade.limit(maxStake);
  rocket.limit(rocketMaxStake);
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
  el('casino-startup').hidden=true;
  el('casino-games').hidden=false;
  await selectGame(auth.game || 'craps');
  setInterval(syncPresence,5000);
  setInterval(refreshHistory,5000);
  setInterval(()=>activeGame==='blackjack'?otherGames.pollBlackjack():activeGame==='duel'?sideGames.poll():sync(),2000);
}
async function startupStep(step, run){
  startupNotice.textContent=`Waiting to ${step}…`;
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
startupNotice.dataset.started='true';
connect().catch(error=>{startupNotice.textContent=error.message;});
