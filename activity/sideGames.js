import {chipPicker} from './chipPicker';
import {flipQuarter} from './casinoMotion';

const el=id=>document.getElementById(id);
const titled=value=>value[0].toUpperCase()+value.slice(1);
const signed=value=>(value>0?'+':'')+value.toLocaleString()+' pts';

export function setupSideGames(api,balance){
  const opponent=el('duel-opponent'), duelStake=el('duel-wager'), challenge=el('duel-challenge');
  chipPicker(duelStake);
  const duelStatus=el('duel-status');
  let polling=false, pending=false, duelVersion=0, lastDuel, signature;
  const visible=game=>!el(game).hidden;

  function cards(side,cards,total){
    el('baccarat-'+side).replaceChildren(...cards.map(rank=>{
      const card=document.createElement('span');
      card.className='card';
      card.textContent=({1:'A',11:'J',12:'Q',13:'K'})[rank]||rank;
      return card;
    }));
    el('baccarat-'+side+'-total').textContent='Total '+total;
  }

  for(const game of ['baccarat','coinflip']){
    const stake=el(game+'-wager'), status=el(game+'-status');
    const picks=[...el(game).querySelectorAll('[data-pick-'+game+']')];
    let request, playing=false;
    const picker=chipPicker(stake,{targets:picks});
    const play=document.createElement('button');
    play.type='button';
    play.textContent=game==='coinflip'?'Flip':'Deal';
    play.className='casino-submit';
    picks.at(-1).parentElement.after(play);
    play.onclick=async()=>{
      const button=picker.target;
      if(!button||!stake.checkValidity()){status.textContent='Place a chip on a betting spot first.';return;}
      if(playing||!stake.checkValidity())return;
      const pick=button.getAttribute('data-pick-'+game), amount=stake.valueAsNumber;
      if(request?.pick!==pick||request?.stake!==amount)request={id:crypto.randomUUID(),pick,stake:amount};
      playing=true;
      for(const control of [...picks,stake,play])control.disabled=true;
      status.textContent=game==='coinflip'?'Flipping…':'Dealing…';
      try{
        const result=await api(game,request);
        request=undefined;
        if(game==='coinflip'){
          await flipQuarter(el('quarter'),el('quarter-stage'),result.landed);
          el('coinflip-face').textContent=titled(result.landed);
        }
        if(visible(game))balance(result.balance);
        if(game==='baccarat'){
          cards('player',result.player,result.playerTotal);
          cards('banker',result.banker,result.bankerTotal);
        }
        const outcome=game==='coinflip'?titled(result.landed):result.outcome==='tie'?'Tie':titled(result.outcome)+' wins';
        status.textContent=outcome+' · '+signed(result.returned-result.stake)+' net';
      }catch(error){status.textContent=error.message;}
      finally{
        playing=false;
        for(const control of [...picks,stake,play])control.disabled=false;
      }
    };
  }

  function drawDuels(data){
    lastDuel=data;
    if(visible('duel'))balance(data.balance);
    const next=JSON.stringify([data.players,data.challenges,pending]);
    if(next===signature)return;
    signature=next;
    const selected=opponent.value;
    opponent.replaceChildren(new Option(data.players.length?'Choose a player':'No other players here',''));
    for(const player of data.players)opponent.add(new Option(player.name,player.id,false,player.id===selected));
    opponent.disabled=duelStake.disabled=pending;
    challenge.disabled=pending||!opponent.value;
    const list=el('duel-challenges');
    list.replaceChildren(...data.challenges.map(item=>{
      const row=document.createElement('li');
      const label=document.createElement('span');
      const detail=item.status==='pending'?'Pending':item.status==='declined'?'Declined':item.outcome==='duel_win'?'You won':'You lost';
      label.textContent=(item.incoming?'From ':'To ')+item.name+' · '+item.stake+' pts · '+detail;
      row.append(label);
      if(item.incoming&&item.status==='pending'){
        const controls=document.createElement('div');
        for(const act of ['accept','decline']){
          const control=document.createElement('button');
          control.textContent=titled(act);control.disabled=pending;
          control.onclick=()=>playDuel({action:act,challengeId:item.id});
          controls.append(control);
        }
        row.append(controls);
      }
      return row;
    }));
  }

  async function poll(){
    if(polling||pending||!visible('duel'))return;
    polling=true;
    const version=duelVersion;
    try{
      const data=await api('duel');
      if(version===duelVersion)drawDuels(data);
    }catch(error){if(visible('duel'))duelStatus.textContent=error.message;}
    finally{polling=false;}
  }

  let duelRequest;
  async function playDuel(fields){
    if(pending)return;
    pending=true;duelVersion++;
    const key=JSON.stringify(fields);
    if(duelRequest?.key!==key)duelRequest={id:crypto.randomUUID(),key};
    if(lastDuel)drawDuels(lastDuel);
    try{
      const data=await api('duel',{...fields,id:duelRequest.id});
      duelRequest=undefined;pending=false;
      drawDuels(data);
      duelStatus.textContent={challenge:'Challenge sent. It expires in two minutes.',accept:'Duel settled.',decline:'Challenge declined.'}[fields.action];
    }catch(error){
      pending=false;
      if(lastDuel)drawDuels(lastDuel);
      duelStatus.textContent=error.message;
    }
  }
  opponent.onchange=()=>{challenge.disabled=pending||!opponent.value;};
  challenge.onclick=()=>{
    if(opponent.value&&duelStake.checkValidity())void playDuel({action:'challenge',opponentId:opponent.value,stake:duelStake.valueAsNumber});
  };
  return {poll,setLimit(limit){
    if(!Number.isSafeInteger(limit)||limit<1)return;
    for(const input of [duelStake,el('baccarat-wager'),el('coinflip-wager')]){
      input.max=String(limit);input.value=String(Math.min(input.valueAsNumber,limit));
    }
  }};
}
