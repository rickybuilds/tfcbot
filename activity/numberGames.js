import {chipPicker} from './chipPicker';
import roulette from '../predictions/rouletteRules';
import keno from '../predictions/kenoRules';
import {setupWheel} from './casinoMotion';

const el = id => document.getElementById(id);
const pointText = value => value.toLocaleString() + ' pts';

function button(label, action) {
  const control = document.createElement('button');
  control.textContent = label;
  control.onclick = action;
  return control;
}

export function setupNumberGames(api, balance) {
  let limit = 100;
  const wager = el('roulette-wager'), spin = el('roulette-spin');
  chipPicker(wager,{denominationOnly:true});
  const combo = el('roulette-combo'), add = el('roulette-add'), clear = el('roulette-clear'), repeat = el('roulette-repeat');
  const board = el('roulette-grid'), ball = el('roulette-ball'), status = el('roulette-status');
  const landWheel=setupWheel(el('wheel-rotor'),el('wheel-orbit'),el('wheel-ball'));
  const list = el('roulette-bets'), chips = new Map(), targets = new Map();
  let spinning = false, spinId, lastBets;
  const sumStack = stack => stack?.reduce((sum, chip) => sum + chip, 0) || 0;
  const total = () => [...chips.values()].reduce((sum, stack) => sum + sumStack(stack), 0);

  function removeChip(key) {
    if (spinning || !chips.has(key)) return;
    const stack = chips.get(key);
    stack.pop();
    if (!stack.length) chips.delete(key);
    spinId = undefined;
    drawChips();
  }

  function drawChips() {
    el('roulette-total').textContent = pointText(total()) + ' / ' + pointText(limit);
    spin.disabled = spinning || !chips.size;
    clear.disabled = spinning || !chips.size;
    repeat.disabled = spinning || !!chips.size || !lastBets;
    add.disabled = spinning || !combo.value;
    wager.disabled = combo.disabled = spinning;
    for (const [key,target] of targets) {
      const stake = sumStack(chips.get(key));
      target.disabled = spinning;
      target.classList.toggle('has-chip',!!stake);
      if (stake) target.dataset.chip = String(stake);
      else delete target.dataset.chip;
    }
    list.replaceChildren();
    for (const [key,stack] of chips) {
      const name = roulette.bets.get(key).label;
      const row = document.createElement('li');
      const remove = button('Remove chip',()=>removeChip(key));
      remove.disabled = spinning;
      remove.setAttribute('aria-label','Remove chip from '+name);
      row.append(name+' · '+pointText(sumStack(stack)),remove);
      list.append(row);
    }
  }

  function place(key) {
    if (spinning) return;
    if (!wager.checkValidity()) { status.textContent='Select a chip first.'; return; }
    const value = wager.valueAsNumber;
    if (total()+value>limit) {
      status.textContent='You can bet up to '+pointText(limit)+' total per spin.';
      return;
    }
    chips.set(key,[...(chips.get(key)||[]),value]);
    spinId=undefined;
    status.textContent='Added '+pointText(value)+' to '+roulette.bets.get(key).label+'.';
    drawChips();
  }

  const col = n => 1+Math.floor((n-1)/3);
  const row = n => 2-(n-1)%3;
  function pocket(bet, group, className, label = bet.label) {
    const target = button(label,()=>place(bet.key));
    if (className) target.className=className;
    target.setAttribute('aria-label',bet.group==='Number'?'Bet on '+label:bet.label);
    target.oncontextmenu=event=>{
      event.preventDefault();
      removeChip(bet.key);
    };
    targets.set(bet.key,target);
    group.append(target);
    return target;
  }
  combo.add(new Option('Choose a bet',''));
  const groups = new Map();
  for (const bet of roulette.bets.values()) {
    const [n,m]=bet.numbers;
    if (bet.group==='Number') {
      const target=pocket(bet,board,'pocket '+roulette.color(n));
      target.style.gridColumn=String(n===0?1:col(n)+1);
      target.style.gridRow=n===0?'1 / span 3':String(row(n)+1);
    } else if (bet.group==='Split') {
      const target=pocket(bet,board,'split-target','');
      const x = n===0?1:m-n===1?col(n)+.5:col(n)+1;
      const y = n===0?row(m)+.5:m-n===1?row(n):row(n)+.5;
      target.style.left=(100*x/14)+'%';
      target.style.top=(100*y/3)+'%';
      target.title=bet.label+' · 17 to 1';
    } else if (bet.group==='Column') {
      const target=pocket(bet,board,'outside','2 to 1');
      target.style.gridColumn='14';
      target.style.gridRow=String(row(n)+1);
    } else if (bet.group==='Dozen' || bet.group==='Outside') {
      pocket(bet,el(bet.group==='Dozen'?'roulette-dozens':'roulette-even'),
        ['red','black'].includes(bet.key)?'pocket '+bet.key:'outside');
    }
    if (!groups.has(bet.group)) {
      const group=document.createElement('optgroup');
      group.label=bet.group;groups.set(bet.group,group);combo.append(group);
    }
    groups.get(bet.group).append(new Option(bet.label+' · '+(bet.returns-1)+' to 1',bet.key));
  }
  combo.onchange=()=>{add.disabled=!combo.value;};
  add.onclick=()=>place(combo.value);
  clear.onclick=()=>{chips.clear();spinId=undefined;drawChips();status.textContent='Bets cleared.';};
  repeat.onclick=()=>{
    if(spinning||chips.size||!lastBets)return;
    for(const [pick,stack] of lastBets)chips.set(pick,[...stack]);
    spinId=undefined;
    status.textContent='Last spin’s bets are back on the felt.';
    drawChips();
  };
  spin.onclick=async()=>{
    if(spinning||!chips.size)return;
    spinning=true;spinId??=crypto.randomUUID();drawChips();
    status.textContent='Spinning…';
    try{
      const result=await api('roulette',{id:spinId,bets:[...chips].map(([pick,stack])=>({pick,stake:sumStack(stack)}))});
      await landWheel(result.number);
      if(!el('roulette').hidden)balance(result.balance);
      ball.textContent=result.number;ball.className=result.color;
      const net=result.returned-result.stake;
      const winning=result.bets.filter(bet=>bet.returned).map(bet=>roulette.bets.get(bet.pick).label);
      status.textContent=`${result.number} ${result.color}. ${net>0?'+':''}${pointText(net)} net.`+
        (winning.length?' Paid '+winning.join(', ')+'.':'');
      lastBets=new Map(chips);
      chips.clear();spinId=undefined;
    }catch(error){status.textContent=error.message;}
    finally{spinning=false;drawChips();}
  };

  chipPicker(el('keno-wager'),{denominationOnly:true});
  const kenoWager=el('keno-wager'), kenoDraw=el('keno-draw'), kenoClear=el('keno-clear'), kenoStatus=el('keno-status');
  const spots=el('keno-spots'), quick=el('keno-quick');
  for(const count of Object.keys(keno.returns))spots.add(new Option(count,count,false,count==='5'));
  const numbers=new Map(), picks=new Set();
  let drawing=false, drawn=new Set(), drawId, drawStake;
  const count=()=>Number(spots.value);
  function pickStatus(){
    const extra=picks.size-count();
    kenoStatus.textContent=extra>0 ? 'Remove '+extra+(extra===1?' pick.':' picks.') : picks.size+' of '+count()+' selected';
  }
  function showPaytable(){
    const payouts=keno.returns[count()].flatMap((value,matches)=>value?[matches+' matches → '+value.toLocaleString()+'×']:[]);
    el('keno-payout').textContent='20 numbers drawn · Total return: '+payouts.join(' · ');
  }
  spots.onchange=()=>{
    drawn.clear();drawId=undefined;pickStatus();showPaytable();drawKeno();
  };
  function drawKeno() {
    const hits=[...drawn].filter(n=>picks.has(n));
    el('keno-result').hidden=!drawn.size;
    el('keno-grid').classList.toggle('has-draw',!!drawn.size);
    el('keno-matches').textContent=hits.length?'Your matches: '+hits.join(', '):'No matches';
    el('keno-balls').replaceChildren(...[...drawn].map(n=>{
      const ball=document.createElement('li');
      ball.textContent=n;
      if(picks.has(n)){
        ball.classList.add('hit');
        ball.setAttribute('aria-label',n+' matched');
      }
      return ball;
    }));
    for (const [n,target] of numbers) {
      const landed=drawn.has(n), matched=landed&&picks.has(n);
      target.setAttribute('aria-pressed',picks.has(n));
      target.setAttribute('aria-label',matched?n+' matched':landed?n+' drawn':String(n));
      target.classList.toggle('drawn',landed);
      target.classList.toggle('hit',matched);
      target.disabled=drawing;
    }
    kenoDraw.disabled=drawing||picks.size!==count();
    kenoClear.disabled=drawing||(!picks.size&&!drawn.size);
    kenoWager.disabled=spots.disabled=quick.disabled=drawing;
  }
  for(let n=1;n<=80;n++){
    const target=button(String(n),()=>{
      if(picks.has(n))picks.delete(n);
      else if(picks.size<count())picks.add(n);
      else {kenoStatus.textContent='Remove a pick before selecting another.';return;}
      drawn.clear();drawId=undefined;
      pickStatus();
      drawKeno();
    });
    numbers.set(n,target);el('keno-grid').append(target);
  }
  kenoClear.onclick=()=>{
    picks.clear();drawn.clear();drawId=undefined;
    pickStatus();drawKeno();
  };
  quick.onclick=()=>{
    if(drawing)return;
    const pool=[...numbers.keys()];
    picks.clear();drawn.clear();drawId=undefined;
    while(picks.size<count()){
      const index=Math.floor(Math.random()*pool.length);
      picks.add(pool.splice(index,1)[0]);
    }
    pickStatus();drawKeno();
  };
  kenoDraw.onclick=async()=>{
    if(drawing||picks.size!==count())return;
    if(!kenoWager.checkValidity()){kenoStatus.textContent='Select a wager chip to draw.';return;}
    drawing=true;drawKeno();kenoStatus.textContent='Drawing…';
    const stake=kenoWager.valueAsNumber;
    if(!drawId||stake!==drawStake){drawId=crypto.randomUUID();drawStake=stake;}
    try{
      const result=await api('keno',{id:drawId,picks:[...picks],stake});
      if(!el('keno').hidden)balance(result.balance);
      drawn=new Set(result.drawn);drawId=undefined;
      const net=result.returned-result.stake;
      kenoStatus.textContent=`${result.hits.length} of ${result.selected.length} matched. ${net>0?'+':''}${pointText(net)} net.`;
    }catch(error){kenoStatus.textContent=error.message;}
    finally{drawing=false;drawKeno();}
  };
  pickStatus();showPaytable();drawKeno();
  return (maxStake,rouletteMaxStake=maxStake)=>{
    if(Number.isSafeInteger(rouletteMaxStake)&&rouletteMaxStake>0)limit=rouletteMaxStake;
    wager.max=String(limit);
    if(Number.isSafeInteger(maxStake)&&maxStake>0)kenoWager.max=String(maxStake);
    drawChips();
  };
}
