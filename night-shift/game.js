'use strict';

const $ = id => document.getElementById(id);
const canvas = $('arena');
const ctx = canvas.getContext('2d');
const tile = 48;
const width = 20;
const height = 12;
const keys = new Set();
const mouse = {x:480,y:288};
const chapters = [
  {name:'Грузовой причал', task:'Зачисти склад, чтобы открыть восточный выход.',
    walls:[[7,1,1,4],[7,7,1,4],[12,3,4,1],[12,8,4,1]], start:[2,6], exit:[18,6], light:[5,9],
    enemies:[['scout',9,4],['scout',11,8],['guard',16,5],['scout',16,9]],
    supplies:[['scatter',9,9],['pistol',14,5]]},
  {name:'Затопленная насосная',task:'Найди запускающий прожектор рубильник. Стены глушат прямой огонь.',
    walls:[[5,3,5,1],[5,8,5,1],[12,1,1,4],[12,7,1,4],[16,5,1,2]],start:[2,5],exit:[18,8],light:[8,5],
    enemies:[['guard',8,2],['scout',9,7],['scout',4,10],['guard',14,3],['scout',17,7],['scout',14,9]],
    supplies:[['scatter',10,6],['pistol',14,7]]},
  {name:'Башня',task:'Уйди из-под рывков Смотрителя и доберись до двери, когда бой закончится.',
    walls:[[5,3,2,2],[5,8,2,2],[13,3,2,2],[13,8,2,2]],start:[2,6],exit:[18,6],light:[10,9],
    enemies:[['boss',15,6],['scout',10,3],['scout',10,8]],
    supplies:[['scatter',8,9],['pistol',11,2],['scatter',16,9]]}
];
const weapons = {
  pistol:{name:'Револьвер',ammo:5,damage:1,range:490,cooldown:.24,spread:[0]},
  scatter:{name:'Картечница',ammo:3,damage:1,range:275,cooldown:.49,spread:[-.15,0,.15]}
};
const types = {
  scout:{hp:1,speed:122,color:'#7fb778',radius:13},
  guard:{hp:2,speed:86,color:'#dd9863',radius:16},
  boss:{hp:9,speed:96,color:'#d47c9a',radius:23}
};
let run, mode, lastTime=0;
const center = (x,y) => ({x:(x+.5)*tile,y:(y+.5)*tile});
const gap = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

function menu(next,title='',description='',label='',action) {
  mode=next;
  keys.clear();
  $('overlay').hidden=next==='play';
  $('title').textContent=title;
  $('body').textContent=description;
  $('action').textContent=label;
  $('action').onclick=action;
  if (next==='play') document.activeElement?.blur();
  else $('action').focus();
}

function load(index) {
  const data=chapters[index];
  const walls=new Set();
  for (const [x,y,w,h] of data.walls) {
    for(let i=x;i<x+w;i++) for(let j=y;j<y+h;j++) walls.add(j*width+i);
  }
  run={index,data,walls,age:0,player:{...center(...data.start),hp:2,angle:0},
    enemies:data.enemies.map(([kind,x,y])=>({kind,...types[kind],...center(x,y),stun:0,attack:0,alert:false,clock:1.9,route:0})),
    loot:data.supplies.map(([kind,x,y])=>({kind,...center(x,y)})),
    exit:center(...data.exit), switch:center(...data.light), power:0, charged:true,
    weapon:'pistol', ammo:weapons.pistol.ammo, cooldown:0, immunity:0, streak:0, streakLeft:0, effects:[]};
}

function start(index=0) {
  load(index);
  menu('play');
}

function cell(x,y) {
  const col=Math.floor(x/tile), row=Math.floor(y/tile);
  return col<1 || col>=width-1 || row<1 || row>=height-1 ? -1 : row*width+col;
}

function blocked(x,y) {
  const id=cell(x,y);
  return id<0||run.walls.has(id);
}

function canStand(x,y,radius) {
  return ![[-1,-1],[1,-1],[-1,1],[1,1]].some(([dx,dy])=>blocked(x+dx*radius,y+dy*radius));
}

function visible(from,to) {
  const steps=Math.ceil(gap(from,to)/12);
  for(let i=1;i<=steps;i++) {
    if(blocked(from.x+(to.x-from.x)*i/steps,from.y+(to.y-from.y)*i/steps)) return false;
  }
  return true;
}

function waypoint(from,to) {
  if(visible(from,to)) return to;
  const initial=cell(from.x,from.y), goal=cell(to.x,to.y);
  const trail=new Map([[initial,initial]]);
  const queue=[initial];
  for(let i=0;i<queue.length;i++) {
    const current=queue[i];
    if(current===goal) {
      let next=goal;
      while(trail.get(next)!==initial && trail.get(next)!==next) next=trail.get(next);
      return center(next%width,Math.floor(next/width));
    }
    for(const next of [current-1,current+1,current-width,current+width]) {
      const point=center(next%width,Math.floor(next/width));
      if(trail.has(next)||blocked(point.x,point.y)) continue;
      trail.set(next,current);
      queue.push(next);
    }
  }
  return from;
}

function move(unit,dx,dy,radius) {
  if(canStand(unit.x+dx,unit.y,radius)) unit.x+=dx;
  if(canStand(unit.x,unit.y+dy,radius)) unit.y+=dy;
}

function toward(unit,target,speed,dt) {
  const length=gap(unit,target);
  if(!length) return;
  const scale=Math.min(1,speed*dt/length);
  move(unit,(target.x-unit.x)*scale,(target.y-unit.y)*scale,unit.radius);
}

function damage(enemy,amount) {
  if(enemy.hp<=0) return;
  enemy.hp-=amount;
  if(enemy.hp>0) return;
  run.streak=run.streakLeft>0?run.streak+1:1;
  run.streakLeft=3;
  if(enemy.kind==='guard') run.loot.push({x:enemy.x,y:enemy.y,kind:'pistol'});
}

function fire() {
  if(mode!=='play'||run.cooldown>0||run.ammo===0) return;
  const {player}=run;
  const weapon=weapons[run.weapon];
  run.ammo--;
  run.cooldown=weapon.cooldown;
  for(const spread of weapon.spread) {
    const angle=player.angle+spread;
    const dx=Math.cos(angle),dy=Math.sin(angle);
    let x=player.x,y=player.y;
    for(let step=9;step<=weapon.range;step+=8) {
      const nextX=player.x+dx*step,nextY=player.y+dy*step;
      if(blocked(nextX,nextY)) break;
      x=nextX;y=nextY;
      const hit=run.enemies.find(enemy=>enemy.hp>0&&gap(enemy,{x,y})<enemy.radius);
      if(hit) { damage(hit,weapon.damage); break; }
    }
    run.effects.push({from:player,to:{x,y},life:.1});
  }
  for(const enemy of run.enemies) if(gap(enemy,player)<330) enemy.alert=true;
}

function strike() {
  if(mode!=='play'||run.cooldown>0) return;
  run.cooldown=.42;
  const {player}=run;
  const target=run.enemies.filter(enemy=>enemy.hp>0&&gap(enemy,player)<50&&visible(player,enemy))
    .sort((a,b)=>gap(a,player)-gap(b,player))[0];
  const goal=target??{x:player.x+Math.cos(player.angle)*42,y:player.y+Math.sin(player.angle)*42};
  run.effects.push({from:player,to:goal,life:.15,melee:true});
  if(target) {
    damage(target,1);
    target.stun=Math.max(target.stun,.48);
    target.alert=true;
  }
}

function nearbyAction() {
  if(gap(run.player,run.exit)<44 && !run.enemies.length) return {type:'exit'};
  if(gap(run.player,run.switch)<43 && run.charged) return {type:'light'};
  const item=run.loot.find(loot=>gap(loot,run.player)<38);
  if(item) return {type:'weapon',item};
}

function interact() {
  if(mode!=='play') return;
  const thing=nearbyAction();
  if(!thing) return;
  if(thing.type==='light') {
    run.charged=false;
    run.power=6;
    for(const enemy of run.enemies) {
      enemy.stun=enemy.kind==='boss'?1.2:2.5;
      enemy.charge=null;
    }
  } else if(thing.type==='weapon') {
    run.weapon=thing.item.kind;
    run.ammo=weapons[run.weapon].ammo;
    run.loot=run.loot.filter(item=>item!==thing.item);
  } else if(run.index+1<chapters.length) {
    const next=run.index+1;
    menu('clear','Сектор чист',chapters[next].task,'Дальше',()=>start(next));
  } else menu('win','Маяк снова горит','Все три сектора зачищены.','Новая смена',()=>start(0));
}

function hurt() {
  if(run.immunity>0) return;
  run.player.hp--;
  run.immunity=.85;
}

function enemyStep(enemy,dt) {
  const {player}=run;
  enemy.attack-=dt;
  enemy.stun-=dt;
  if(enemy.stun>0) return;
  const distance=gap(player,enemy);
  if(distance<(run.power>0?285:148)&&visible(enemy,player)) enemy.alert=true;
  if(enemy.kind==='boss') enemy.alert=true;
  if(!enemy.alert) return;
  if(enemy.kind==='boss') {
    enemy.clock-=dt;
    if(enemy.charge) {
      if(enemy.clock>0) return;
      const line=enemy.charge;
      enemy.charge=null;
      enemy.clock=enemy.hp<=4?1.7:2.7;
      const length=gap(enemy,line);
      if(length) {
        const dx=(line.x-enemy.x)/length,dy=(line.y-enemy.y)/length;
        for(let i=0;i<Math.min(28,Math.ceil(length/8));i++) {
          const old={x:enemy.x,y:enemy.y};
          move(enemy,dx*8,dy*8,enemy.radius);
          if(gap(enemy,player)<35) hurt();
          if(gap(enemy,old)<1) break;
        }
      }
      return;
    }
    if(enemy.clock<=0&&distance<250&&visible(enemy,player)) {
      enemy.charge={x:player.x,y:player.y};
      enemy.clock=enemy.hp<=4?.58:.82;
      return;
    }
  }
  if(distance<enemy.radius+15) {
    if(enemy.attack<=0&&visible(enemy,player)) {
      hurt();
      enemy.attack=.78;
    }
    return;
  }
  enemy.route-=dt;
  if(enemy.route<=0) {
    enemy.next=waypoint(enemy,player);
    enemy.route=.16;
  }
  toward(enemy,enemy.next,enemy.speed,dt);
}

function update(dt) {
  run.age+=dt;
  run.power=Math.max(0,run.power-dt);
  run.immunity-=dt;
  run.cooldown-=dt;
  run.streakLeft-=dt;
  const {player}=run;
  const pressed=(letter,arrow)=>Number(keys.has(letter)||keys.has(arrow));
  const dx=pressed('KeyD','ArrowRight')-pressed('KeyA','ArrowLeft');
  const dy=pressed('KeyS','ArrowDown')-pressed('KeyW','ArrowUp');
  const step=228*dt/(Math.hypot(dx,dy)||1);
  move(player,dx*step,dy*step,11);
  player.angle=Math.atan2(mouse.y-player.y,mouse.x-player.x);
  run.enemies=run.enemies.filter(enemy=>enemy.hp>0);
  for(const enemy of run.enemies) enemyStep(enemy,dt);
  for(const effect of run.effects) effect.life-=dt;
  run.effects=run.effects.filter(effect=>effect.life>0);
  if(player.hp<=0) menu('loss','Смена прервана','Сектор можно перезапустить сразу.','Повторить сектор',()=>start(run.index));
}

function disk(x,y,r,color) {
  ctx.fillStyle=color;
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
}

function line(a,b,color,width) {
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();
  ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
}

function figure(unit,angle,coat,radius) {
  ctx.save();
  ctx.translate(unit.x,unit.y);
  ctx.rotate(angle);
  ctx.fillStyle='#06161788';
  ctx.beginPath();ctx.ellipse(-3,4,radius+4,radius*.85,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle=coat;
  ctx.beginPath();ctx.moveTo(-radius,-radius*.82);ctx.lineTo(7,-radius*.68);
  ctx.lineTo(12,0);ctx.lineTo(7,radius*.68);ctx.lineTo(-radius,radius*.82);
  ctx.lineTo(-radius*.75,0);ctx.closePath();ctx.fill();
  disk(3,0,radius*.48,'#dcdcb0');
  ctx.fillStyle='#271f30';ctx.fillRect(4,-radius*.4,5,radius*.8);
  ctx.restore();
}

function draw() {
  const {player}=run;
  ctx.fillStyle='#112126';ctx.fillRect(0,0,960,576);
  for(let y=1;y<height-1;y++) for(let x=1;x<width-1;x++) {
    ctx.fillStyle=(x+y)%2?'#20363b':'#233b3d';
    ctx.fillRect(x*tile,y*tile,tile,tile);
  }
  for(const id of run.walls) {
    const x=id%width*tile,y=Math.floor(id/width)*tile;
    ctx.fillStyle='#52646a';ctx.fillRect(x,y,tile,tile);
    ctx.fillStyle='#728080';ctx.fillRect(x+2,y+2,tile-4,tile-8);
  }
  const lamp=ctx.createRadialGradient(player.x,player.y,50,player.x,player.y,run.power>0?660:265);
  lamp.addColorStop(0,'#00000000');lamp.addColorStop(1,run.power>0?'#e4be6c26':'#050b13aa');
  ctx.fillStyle=lamp;ctx.fillRect(0,0,960,576);
  const {exit,switch:panel}=run;
  ctx.fillStyle=run.enemies.length?'#854a4a':'#6dc59f';ctx.fillRect(exit.x-17,exit.y-25,34,50);
  disk(panel.x,panel.y,run.charged?12:7,run.charged?'#ffdb85':'#a39871');
  for(const item of run.loot) {
    disk(item.x,item.y,14,'#071c247c');
    line({x:item.x-9,y:item.y},{x:item.x+10,y:item.y},item.kind==='scatter'?'#ffb56f':'#a8e9dc',5);
  }
  for(const enemy of run.enemies) {
    if(enemy.charge) line(enemy,enemy.charge,'#eb627969',20);
    const angle=Math.atan2(player.y-enemy.y,player.x-enemy.x);
    figure(enemy,angle,enemy.stun>0?'#efcf87':enemy.color,enemy.radius);
    if(enemy.kind==='boss') {
      line({x:enemy.x-20,y:enemy.y-29},{x:enemy.x+20,y:enemy.y-29},'#2b1721',5);
      line({x:enemy.x-20,y:enemy.y-29},{x:enemy.x-20+40*enemy.hp/types.boss.hp,y:enemy.y-29},'#f191a9',5);
    }
  }
  figure(player,player.angle,run.immunity>0?'#fff0ad':'#57cebf',13);
  for(const effect of run.effects) line(effect.from,effect.to,effect.melee?'#b4f1dc':'#ffe6a9',effect.melee?4:2);
  if(mode==='play') {
    line({x:mouse.x-5,y:mouse.y},{x:mouse.x+5,y:mouse.y},'#e1ffed',1);
    line({x:mouse.x,y:mouse.y-5},{x:mouse.x,y:mouse.y+5},'#e1ffed',1);
  }
  const hud=weapons[run.weapon].name+' · '+run.ammo+' патр.   |   Здоровье: '+player.hp+'/2   |   Враги: '+run.enemies.length+
    (run.streak>1&&run.streakLeft>0?'   |   Серия ×'+run.streak:'');
  if($('hud').textContent!==hud) $('hud').textContent=hud;
  const thing=nearbyAction();
  const hint=thing?.type==='exit'?'E · выйти из сектора':thing?.type==='light'?'E · вспышка прожектора':
    thing?.type==='weapon'?'E · подобрать '+weapons[thing.item.kind].name.toLowerCase():
    run.enemies.length?'':'Сектор чист. Доберись до открытой двери.';
  if($('hint').textContent!==hint) $('hint').textContent=hint;
}

function frame(time) {
  const dt=Math.max(0,Math.min(.04,(time-lastTime)/1000));
  lastTime=time;
  if(mode==='play') update(dt);
  const sector=(run.index+1)+' / '+chapters.length+' · '+run.data.name;
  if($('sector').textContent!==sector) $('sector').textContent=sector;
  draw();
  requestAnimationFrame(frame);
}

function aim(event) {
  const bounds=canvas.getBoundingClientRect();
  mouse.x=(event.clientX-bounds.left)*canvas.width/bounds.width;
  mouse.y=(event.clientY-bounds.top)*canvas.height/bounds.height;
  run.player.angle=Math.atan2(mouse.y-run.player.y,mouse.x-run.player.x);
}

canvas.addEventListener('pointermove',aim);
canvas.addEventListener('pointerdown',event=>{
  if(event.button!==0) return;
  aim(event);fire();
});
const movement=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
addEventListener('keydown',event=>{
  if(event.code==='Escape'&&!event.repeat) {
    if(mode==='play') menu('pause','Пауза','','Продолжить',()=>menu('play'));
    else if(mode==='pause') menu('play');
  }
  if(event.code==='KeyR'&&mode!=='home'&&!event.repeat) start(run.index);
  if(mode!=='play') return;
  if(movement.has(event.code)) { event.preventDefault(); keys.add(event.code); }
  if(event.code==='KeyE'&&!event.repeat) interact();
  if(event.code==='Space'&&!event.repeat&&event.target.tagName!=='BUTTON') { event.preventDefault(); strike(); }
});
addEventListener('keyup',event=>keys.delete(event.code));
addEventListener('blur',()=>{if(mode==='play') menu('pause','Пауза','','Продолжить',()=>menu('play'));});
for(const button of document.querySelectorAll('[data-key]')) {
  button.onpointerdown=event=>{
    event.preventDefault();button.setPointerCapture(event.pointerId);keys.add(button.dataset.key);
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture']) button.addEventListener(type,()=>keys.delete(button.dataset.key));
}
$('interact').onclick=interact;
$('strike').onclick=strike;
$('restart').onclick=()=>start(run.index);
load(0);
menu('home','Ночная смена','Верни свет на маяк. Следи за патронами, используй укрытия и включай прожекторы в нужный момент.','Начать смену',()=>start(0));
requestAnimationFrame(frame);
