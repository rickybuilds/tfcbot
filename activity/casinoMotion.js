import roulette from '../predictions/rouletteRules';

const wheelOrder=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
const slice=360/wheelOrder.length;
const radians=degrees=>degrees*Math.PI/180;
const rotate=degrees=>'rotate('+degrees+'deg)';
const normalized=degrees=>((degrees%360)+360)%360;
const animateMotion=element=>typeof element.animate==='function'&&!matchMedia('(prefers-reduced-motion: reduce)').matches;

export function setupWheel(canvas,orbit,ball){
  const ctx=canvas.getContext('2d');
  const center=canvas.width/2;
  const rim=ctx.createRadialGradient(center,center,82,center,center,center);
  rim.addColorStop(0,'#ba8550');
  rim.addColorStop(.65,'#523521');
  rim.addColorStop(.88,'#93613b');
  rim.addColorStop(1,'#3f291e');
  function circle(radius,fill,stroke,lineWidth=1){
    ctx.beginPath();ctx.arc(center,center,radius,0,2*Math.PI);
    if(fill){ctx.fillStyle=fill;ctx.fill();}
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lineWidth;ctx.stroke();}
  }
  circle(251,rim,'#ddb473',4);
  circle(224,'#25332b','#745935',3);
  for(const [index,number] of wheelOrder.entries()){
    const middle=radians(index*slice-90), half=radians(slice/2);
    ctx.beginPath();
    ctx.moveTo(center,center);
    ctx.arc(center,center,207,middle-half,middle+half);
    ctx.closePath();
    ctx.fillStyle={red:'#a4373d',black:'#252729',green:'#1c6f4d'}[roulette.color(number)];
    ctx.fill();
    ctx.strokeStyle='#e4c188';ctx.lineWidth=1.2;ctx.stroke();
    ctx.save();
    ctx.translate(center,center);
    ctx.rotate(radians(index*slice));
    ctx.font='700 20px system-ui,sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#fff3d6';ctx.fillText(number,0,-187);
    ctx.restore();
  }
  circle(162,'#4a352b','#d7ac61',4);
  circle(151,rim,'#251e1b',4);

  let wheelAngle=0,ballAngle=0;
  return async number=>{
    const endWheel=wheelAngle+830;
    const pocket=endWheel+wheelOrder.indexOf(number)*slice;
    const endBall=ballAngle-1440-normalized(ballAngle-pocket);
    orbit.hidden=false;
    const motion=animateMotion(canvas);
    const animations=motion?[
      canvas.animate([{transform:rotate(wheelAngle)},{transform:rotate(endWheel)}],
        {duration:1800,easing:'cubic-bezier(.14,.62,.21,1)',fill:'both'}),
      orbit.animate([{transform:rotate(ballAngle)},{transform:rotate(endBall)}],
        {duration:1800,easing:'cubic-bezier(.11,.62,.22,1)',fill:'both'}),
      ball.animate([{top:'7%'},{top:'7%',offset:.47},{top:'17%',offset:.8},{top:'14.5%',offset:.9},{top:'16%'}],
        {duration:1800,fill:'both'}),
    ]:[];
    if(motion)await Promise.allSettled(animations.map(animation=>animation.finished));
    wheelAngle=normalized(endWheel);ballAngle=normalized(endBall);
    canvas.style.transform=rotate(wheelAngle);
    orbit.style.transform=rotate(ballAngle);
    ball.style.top='16%';
    for(const animation of animations)animation.cancel();
  };
}

export async function flipQuarter(quarter,stage,landed){
  const from=quarter.dataset.side==='tails'?180:0;
  const face=landed==='tails'?180:0;
  const flip=degrees=>'rotateY('+degrees+'deg)';
  if(animateMotion(quarter)){
    const animations=[
      quarter.animate([{transform:flip(from)},{transform:flip(1080+face)}],
        {duration:840,easing:'cubic-bezier(.28,.45,.56,1)',fill:'both'}),
      stage.animate([{transform:'translateY(0)'},{transform:'translateY(-30px)',offset:.44},{transform:'translateY(0)'}],
        {duration:840,fill:'both'}),
    ];
    await Promise.allSettled(animations.map(animation=>animation.finished));
    quarter.style.transform=flip(face);
    for(const animation of animations)animation.cancel();
  }else quarter.style.transform=flip(face);
  quarter.dataset.side=landed;
}
