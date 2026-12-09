import {DiscordSDK} from '@discord/embedded-app-sdk';
const el=id=>document.getElementById(id);
const nums=[4,5,6,8,9,10];
let chip=10, session, current, pending=false, polling=false, generation=0;
let lastSeenRoll, rolling=false;
const faces=['⚀','⚁','⚂','⚃','⚄','⚅'];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function showDice(dice){el('dice').textContent=dice?.length?dice.map(n=>faces[n-1]).join('  '):'⚀  ⚀';}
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
for(const n of [5,10,25,50,100,500,1000]){
  const b=document.createElement('button');b.textContent=n;b.onclick=()=>{chip=n;draw()};el('chips').append(b);
}
function key(b){return b.number ? b.kind+'_'+b.number : b.kind;}
function draw(){
  for(const b of el('chips').children)b.setAttribute('aria-pressed',Number(b.textContent)===chip);
  for(const b of document.querySelectorAll('[data-pick]')){
    const k=b.dataset.pick, place=k.startsWith('place_'),line=['pass','dont'].includes(k);
    b.disabled=!current||pending||(line?!!current.point:place||['come','dontcome'].includes(k)?!current.point:!current.active);
    b.classList.toggle('on',place && current?.point===Number(k.slice(6)));
    b.querySelector('.amount')?.remove();
    const total=current?.bets.filter(w=>key(w)===k).reduce((a,w)=>a+w.stake,0);
    if(total){const tag=document.createElement('span');tag.className='amount';tag.textContent=total.toLocaleString();b.append(tag);}
  }
  el('roll').disabled=!current?.active||pending;el('extraBet').disabled=!current?.active||pending;
  if(!current)return;
  el('phase').textContent=(current.point?'Point on · '+current.point:'Puck off · Come-out')+(current.shooter?' · You shoot':'');
  if(!rolling)showDice(current.dice);
  el('balance').textContent=current.balance.toLocaleString();el('bets').replaceChildren();
  for(const w of current.bets){
    const li=document.createElement('li');li.textContent=(names.get(key(w))||[w.kind,w.number].filter(Boolean).join(' '))+' · '+w.stake.toLocaleString()+' pts';
    if(w.kind==='place'||w.kind==='dont'){const b=document.createElement('button');b.textContent='Take down';b.disabled=pending;b.onclick=()=>act('take',key(w));li.append(b);}
    el('bets').append(li);
  }
  if(!current.bets.length)el('bets').textContent='No chips down.';
}
async function api(route, body){
  const res=await fetch('/'+route,{method:body?'POST':'GET',headers:{...(session?{Authorization:'Bearer '+session}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json();if(!res.ok)throw Error(data.error||'Connection failed.');return data;
}
async function sync(){
  if(pending||polling)return;const version=generation;polling=true;
  try{const data=await api('state');if(version===generation){
    const newRoll=data.lastRoll?.eventId && lastSeenRoll && data.lastRoll.eventId!==lastSeenRoll;
    current=data;draw();
    if(newRoll){lastSeenRoll=data.lastRoll.eventId;pending=true;await animateDice();pending=false;draw();describeRoll(data.lastRoll);}
    else if(data.lastRoll?.eventId)lastSeenRoll=data.lastRoll.eventId;
  }}
  catch(e){if(version===generation){current=null;draw();el('notice').textContent=e.message;}}finally{polling=false;}
}
async function act(action,pick){
  if(!current||pending)return;pending=true;generation++;draw();
  try{
    const animation=action==='roll'?animateDice():null;
    current=await api('play',{action,pick,stake:chip,id:crypto.randomUUID(),revision:current.revision});
    if(animation)await animation;
    if(action==='roll'){
      lastSeenRoll=current.lastRoll?.eventId;
      showDice(current.dice);describeRoll(current.lastRoll);
    }else el('notice').textContent=action==='take'?'Wager returned.':chip+' pts added to '+names.get(pick)+'.';
  }catch(e){el('notice').textContent=e.message;}finally{pending=false;draw();await sync();}
}
for(const b of document.querySelectorAll('[data-pick]'))b.onclick=()=>act('bet',b.dataset.pick);
el('roll').onclick=()=>act('roll');el('extraBet').onclick=()=>act('bet',el('extras').value);
draw();
async function connect(){
  const {clientId}=await api('config');const sdk=new DiscordSDK(clientId);await sdk.ready();
  const {code}=await sdk.commands.authorize({client_id:clientId,response_type:'code',scope:['identify'],prompt:'none',state:''});
  const auth=await api('session',{code});await sdk.commands.authenticate({access_token:auth.access_token});session=auth.session;
  el('notice').textContent='Select a chip, then tap a wager.';await sync();setInterval(sync,2500);
}
connect().catch(e=>{el('phase').textContent='Table unavailable';el('notice').textContent=e.message;});
