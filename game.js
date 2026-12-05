'use strict';

const $ = id => document.getElementById(id);
const canvas = $('world');
const ctx = canvas.getContext('2d');
const keys = new Set();
const origin = {x: 0, z: 0};
const arenas = [
  {name:'Туманный причал', sky:'#142735', floor:'#304e50', grid:'#466767', waves:[8,11,14,18]},
  {name:'Топь', sky:'#1b2b29', floor:'#364e35', grid:'#526943', waves:[15,19,23,27]},
  {name:'Ледяная крепость', sky:'#252741', floor:'#414762', grid:'#5a6485', waves:[20,24,28,30]}
];
const guns = {
  'Револьвер': {damage:32, delay:.52, range:13, count:1, color:'#ffe0a1', note:'точный одиночный выстрел'},
  'Дробовик': {damage:39, delay:.7, range:10, count:3, color:'#ffaa75', note:'три цели на близкой дистанции'},
  'Автомат': {damage:17, delay:.18, range:14, count:1, color:'#a9eaff', note:'высокая скорострельность'},
  'Грозовая пушка': {damage:28, delay:.55, range:15, count:4, color:'#cba3ff', note:'разряд по четырём целям'}
};
const drops = Object.keys(guns).slice(1);
const monsters = {
  zombie: {hp:43,speed:2.2,r:.56,damage:6,color:'#8dab53'},
  slime: {hp:27,speed:3.3,r:.6,damage:4,color:'#54d99a'},
  gnome: {hp:64,speed:2.8,r:.62,damage:9,color:'#ed9164'},
  boss: {hp:1040,speed:2.8,r:1.55,damage:14,color:'#c65285'}
};
const rarities = {
  common: {label:'Обычное', color:'#b6c8c0', power:1},
  rare: {label:'Редкое', color:'#79c6ff', power:1.2},
  epic: {label:'Эпическое', color:'#dc9bff', power:1.45}
};
const upgradeOptions = {
  common: [
    ['Запас деталей','Восстанавливает маяку до 32 здоровья', () => state.light = Math.min(100,state.light+32)],
    ['Полевой набор','Восстанавливает герою до 38 здоровья', () => state.player.hp = Math.min(100,state.player.hp+38)]
  ],
  rare: [
    ['Быстрые руки','Интервал между выстрелами −11%, минимум 55% базового', () => state.reload = Math.max(.55,state.reload*.89)],
    ['Лёгкие ботинки','Скорость движения +10%', () => state.speed *= 1.1]
  ],
  epic: [
    ['Крупный калибр','Урон всего оружия +16%', () => state.power += .16],
    ['Дальний дозор','Радиус атаки +2, урон +8%', () => { state.range += 2; state.power += .08; }]
  ]
};
let state, mode, previous = 0;
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);

function screen(next,title='',detail='',buttons=[]) {
  mode = next;
  $('overlay').hidden = next === 'play';
  $('pause').disabled = next !== 'play' && next !== 'pause';
  $('pause').textContent = next === 'pause' ? 'Продолжить' : 'Пауза';
  $('title').textContent = title;
  $('detail').textContent = detail;
  $('actions').replaceChildren(...buttons.map(([label,action,rarity]) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = action;
    if (rarity) button.dataset.rarity = rarity;
    return button;
  }));
  if (next === 'play') document.activeElement?.blur();
  else {
    keys.clear();
    $('actions').firstElementChild?.focus();
  }
}

function reset(level = 0) {
  state = {level, wave:0, player:{x:0,z:4,hp:100}, light:100, enemies:[], drops:[], bolts:[],
    left:0, spawnIn:0, cooldown:0, dash:0, immune:0, gun:'Револьвер', rarity:'common', range:0, power:1, reload:1, speed:6.4, kills:0, clock:0};
}

function home() {
  reset();
  screen('home','Последний маяк','Защити три маяка от ночной орды и победи Хозяина тумана.',
    [['Начать кампанию', () => start(0)],['Выбор арены', select],['Как играть', help]]);
}

function select() {
  screen('select','Выбор арены','Можно сыграть кампанию с любой арены. В кампании улучшения и оружие переносятся между аренами.',
    [...arenas.map((arena,index) => [arena.name,() => start(index)]),['В меню',home]]);
}

function help() {
  screen('help','Как играть','Двигайся на WASD или стрелках. Пробел — рывок. Стрельба автоматическая, когда враг в радиусе. Подойди к ящику и нажми E, чтобы сменить оружие. Между волнами выбирай улучшение. Уходи из красных зон босса.',
    [['В меню',home],['Начать кампанию',() => start(0)]]);
}

function start(level) {
  reset(level);
  if (!soundPreferenceSet) enableMusic();
  nextWave();
}

function nextWave() {
  state.wave++;
  state.left = arenas[state.level].waves[state.wave-1];
  state.spawnIn = .65;
  if (state.level === arenas.length - 1 && state.wave === arenas[state.level].waves.length) spawn('boss');
  tone(587,.36,.065);
  screen('play');
}

function pause() {
  if (mode === 'play') screen('pause','Пауза','',[['Продолжить',pause],['В меню',home]]);
  else if (mode === 'pause') screen('play');
}

function spawn(kind,angle = Math.random()*Math.PI*2) {
  const type = monsters[kind];
  const hp = Math.round(type.hp*(kind === 'boss' ? 1 : 1 + .20*state.level + .06*(state.wave-1)));
  state.enemies.push({kind,...type,hp,max:hp,x:17*Math.cos(angle),z:17*Math.sin(angle),attack:0,special:3});
}

function approach(unit,target,amount) {
  const gap = distance(unit,target);
  if (!gap) return;
  const ratio = Math.min(amount/gap,1);
  unit.x += (target.x-unit.x)*ratio;
  unit.z += (target.z-unit.z)*ratio;
}

function pickup() {
  if (mode !== 'play') return;
  const index = state.drops.findIndex(drop => distance(drop,state.player)<2);
  if (index === -1) return;
  const [drop] = state.drops.splice(index,1);
  state.gun = drop.gun;
  state.rarity = drop.rarity;
  tone(784,.18,.065);
}

function shoot() {
  const gun = guns[state.gun];
  const targets = state.enemies.filter(enemy => distance(enemy,state.player)<gun.range+state.range);
  targets.sort((a,b) => distance(a,state.player)-distance(b,state.player));
  if (!targets.length) return;
  state.cooldown = gun.delay*state.reload;
  for (const target of targets.slice(0,gun.count)) {
    target.hp -= gun.damage*state.power*rarities[state.rarity].power;
    state.bolts.push({from:{...state.player},to:{...target},life:.12,color:gun.color});
  }
  tone(state.gun==='Дробовик'?88:124,.065,.028,'triangle');
}

function updateEnemy(enemy,dt) {
  const player = state.player;
  enemy.attack -= dt;
  if (enemy.kind === 'boss') {
    const enraged = enemy.hp <= enemy.max / 2;
    enemy.special -= dt;
    if (enemy.zone) {
      if (enemy.special > 0) return;
      if (distance(player,enemy.zone)<3 && state.immune<=0) player.hp -= 28;
      if (distance(origin,enemy.zone)<3) state.light -= 13;
      if (enemy.lunge) approach(enemy,enemy.zone,9);
      enemy.zone = undefined;
      enemy.special = enraged ? 2 : 3.4;
    } else if (enemy.special<=0) {
      enemy.lunge = !enemy.lunge;
      const target = enemy.lunge ? player : origin;
      enemy.zone = {x:target.x,z:target.z};
      enemy.special = enraged ? 1 : 1.3;
      return;
    }
  }
  const pursues = enemy.kind === 'gnome' || distance(enemy,player)<(enemy.kind === 'boss' ? 7 : 4.5);
  const target = pursues ? player : origin;
  if (distance(enemy,target)>enemy.r+(pursues?.65:1.05)) {
    approach(enemy,target,enemy.speed*dt);
  } else if (enemy.attack<=0) {
    if (!pursues) state.light -= enemy.damage;
    else if (state.immune<=0) player.hp -= enemy.damage;
    enemy.attack = 1.05;
  }
}

function completeWave() {
  if (state.level === arenas.length - 1 && state.wave === arenas[state.level].waves.length) {
    screen('win','Рассвет над побережьем','Хозяин тумана повержен. Врагов побеждено: '+state.kills+'.',
      [['Новая кампания',() => start(0)],['В меню',home]]);
    return;
  }
  const advance = state.wave === arenas[state.level].waves.length;
  const offset = state.level + state.wave - 1;
  const choices = Object.entries(upgradeOptions).map(([rarity, options]) => [rarity, ...options[offset % options.length]]);
  const recovery = [22,15,10][state.level];
  state.player.hp = Math.min(100,state.player.hp+recovery);
  screen('upgrade',advance?'Арена защищена':'Волна отбита',
    (advance ? 'Дальше — '+arenas[state.level+1].name+'. Маяк на новой арене будет цел. ' : '')+
    'Восстановлено до '+recovery+' здоровья. Выбери улучшение.',choices.map(([rarity,label,note,apply]) => [rarities[rarity].label+' · '+label+' — '+note,() => {
      apply();
      if (advance) {
        state.level++;
        state.wave=0;
        state.light=100;
        Object.assign(state.player,{x:0,z:4});
        state.drops=[];
        state.bolts=[];
      }
      nextWave();
    },rarity]));
}

function update(dt) {
  const p = state.player;
  state.clock += dt;
  const dx = Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'));
  const dz = Number(keys.has('KeyS')||keys.has('ArrowDown'))-Number(keys.has('KeyW')||keys.has('ArrowUp'));
  const norm = Math.hypot(dx,dz)||1;
  state.dash -= dt;
  state.immune -= dt;
  if (keys.has('Space') && state.dash<=0 && (dx||dz)) {
    state.dash = 1.5;
    state.immune = .22;
  }
  const step = state.speed*(state.immune>0?3:1)*dt/norm;
  p.x = Math.min(17,Math.max(-17,p.x+dx*step));
  p.z = Math.min(17,Math.max(-17,p.z+dz*step));
  state.spawnIn -= dt;
  if (state.left && state.spawnIn<=0) {
    const table = [['zombie','zombie','slime'],['slime','zombie','gnome'],['gnome','slime','zombie']];
    const group = state.level > 0 && state.wave >= 2 && state.left % 4 === 0;
    const count = group ? Math.min(state.left, state.level + 1) : 1;
    const angle = Math.random()*Math.PI*2;
    for (let i=0;i<count;i++) {
      state.left--;
      spawn(table[state.level][state.left%3],angle+i*2*Math.PI/count);
    }
    state.spawnIn = 1.25-state.level*.13-(state.wave-1)*.08;
  }
  state.cooldown -= dt;
  if (state.cooldown<=0) shoot();
  state.enemies = state.enemies.filter(enemy => {
    if (enemy.hp>0) return true;
    state.kills++;
    if (state.kills%4===0) {
      const roll = Math.random();
      const rarity = roll < .14 ? 'epic' : roll < .48 ? 'rare' : 'common';
      state.drops.push({x:enemy.x,z:enemy.z,rarity,gun:drops[(state.kills/4-1)%drops.length]});
    }
    return false;
  });
  for (const enemy of state.enemies) updateEnemy(enemy,dt);
  for (const bolt of state.bolts) bolt.life -= dt;
  state.bolts = state.bolts.filter(bolt => bolt.life>0);
  if (p.hp<=0 || state.light<=0) {
    const level = state.level;
    screen('loss',p.hp<=0?'Герой пал':'Маяк погас','Арена: '+arenas[level].name+'. Врагов побеждено: '+state.kills+'.',
      [['Повторить арену',() => start(level)],['В меню',home]]);
  } else if (!state.left && !state.enemies.length) completeWave();
}

// Perspective camera looks down from the south. Objects are built from 3D faces.
function project(x,y,z) {
  const depth = 46-.69*z-.72*y;
  const scale = 745/depth;
  return [500+x*scale,301+(.72*z-.69*y)*scale];
}

function polygon(points,color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  points.forEach(([x,y],i) => i?ctx.lineTo(x,y):ctx.moveTo(x,y));
  ctx.closePath();
  ctx.fill();
}

function surface(vertices,color) {
  polygon(vertices.map(point => project(...point)),color);
}

function box(x,y,z,w,h,d,color,side,top) {
  const a=x-w/2,b=x+w/2,c=z-d/2,e=z+d/2,t=y+h;
  surface([[a,y,c],[a,y,e],[a,t,e],[a,t,c]],side);
  surface([[b,y,c],[b,y,e],[b,t,e],[b,t,c]],side);
  surface([[a,y,e],[b,y,e],[b,t,e],[a,t,e]],color);
  surface([[a,t,c],[b,t,c],[b,t,e],[a,t,e]],top);
}

function disk(x,z,r,color) {
  const vertices = Array.from({length:32},(_,i) => {
    const a = i*Math.PI/16;
    return [x+r*Math.cos(a),.02,z+r*Math.sin(a)];
  });
  surface(vertices,color);
}

function line(a,b,color,width=1) {
  ctx.strokeStyle=color;
  ctx.lineWidth=width;
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.stroke();
}

function drawMonster(e) {
  const {x,z,r,kind,color} = e;
  const slime = kind==='slime';
  const w = r*1.6;
  const body = slime ? .43+Math.sin(state.clock*9+x)*.1 : r*1.65;
  box(x,0,z,w,body,w,color,'#233c3c',color);
  const headY = slime ? body*.78 : body;
  box(x,headY,z,w*.65,w*.65,w*.64,color,'#263838',kind==='gnome'?'#ff6462':color);
  box(x,headY+w*.32,z+w*.33,w*.35,w*.1,.04,'#fff0bb','#fff0bb','#fff0bb');
  if (kind==='boss' || e.hp<e.max) {
    const [sx,sy]=project(x,headY+w+.2,z);
    line([sx-16,sy],[sx+16,sy],'#2b1d30',4);
    line([sx-16,sy],[sx-16+32*e.hp/e.max,sy],kind==='boss'&&e.hp<=e.max/2?'#ffb25f':'#ff8b9b',4);
  }
}

function draw() {
  const arena = arenas[state.level];
  ctx.fillStyle = arena.sky;
  ctx.fillRect(0,0,1000,600);
  surface([[-24,0,-20],[24,0,-20],[24,0,19],[-24,0,19]],arena.floor);
  for (let i=-18;i<=18;i+=3) {
    line(project(i,0,-18),project(i,0,18),arena.grid);
    line(project(-22,0,i),project(22,0,i),arena.grid);
  }
  disk(0,0,4,'#ffcb7433');
  for (const e of state.enemies) if (e.zone) disk(e.zone.x,e.zone.z,3,'#ff424e88');
  const actors = [
    {z:0,paint:() => {
      box(0,0,0,2,2.7,2,'#94754f','#463d35','#c69b68');
      box(0,2.7,0,2.3,.55,2.3,'#ffdd8d','#bb7449','#fff0ac');
      box(0,3.25,0,2.6,.35,2.6,'#513d3c','#322733','#7c614e');
    }},
    {z:state.player.z,paint:() => {
      const {x,z}=state.player;
      box(x,0,z,.85,1.05,.7,state.immune>0?'#ffe5a0':'#59d9c0','#287c78','#8be7d4');
      box(x,1.05,z,.66,.68,.62,'#d7faed','#75aa9f','#ebfff9');
      box(x+.56,.6,z+.23,.32,.28,.8,guns[state.gun].color,'#27424c','#f2daba');
    }},
    ...state.enemies.map(enemy => ({z:enemy.z,paint:() => drawMonster(enemy)})),
    ...state.drops.map(drop => ({z:drop.z,paint:() => {
      disk(drop.x,drop.z,.85,'#ffeeb54f');
      box(drop.x,.25+Math.sin(state.clock*4)*.1,drop.z,.78,.44,.74,rarities[drop.rarity].color,'#536074','#fff4c4');
    }}))
  ];
  const scenery = [
    {size:1.55,height:1.25,face:'#9f7756',side:'#574536',top:'#bea170'},
    {size:1.2,height:2.9,face:'#4f6943',side:'#284637',top:'#77945b'},
    {size:1.7,height:2.4,face:'#8396b8',side:'#414d6a',top:'#b2c8e8'}
  ][state.level];
  for (const [x,z] of [[-19,-12],[19,-11],[-20,1],[20,3],[-19,12],[19,12]]) {
    actors.push({z,paint:()=>box(x,0,z,scenery.size,scenery.height,scenery.size,scenery.face,scenery.side,scenery.top)});
  }
  actors.sort((a,b)=>a.z-b.z);
  for (const actor of actors) actor.paint();
  for (const bolt of state.bolts) line(project(bolt.from.x,.85,bolt.from.z),project(bolt.to.x,.75,bolt.to.z),bolt.color,3);
  $('hp').value = Math.max(0,state.player.hp);
  $('beacon').value = Math.max(0,state.light);
  $('stage').textContent = arena.name+' · Арена '+(state.level+1)+' / 3 · Волна '+(state.wave||1)+' / '+arena.waves.length;
  $('gun').textContent = state.gun;
  const nearby = mode==='play' && state.drops.find(drop => distance(drop,state.player)<2);
  const hint = nearby ? 'E · '+nearby.gun+' · '+rarities[nearby.rarity].label+' — '+guns[nearby.gun].note : '';
  if ($('hint').textContent!==hint) $('hint').textContent=hint;
}

let audio, musicTimer, noteIndex=0, soundPreferenceSet=false;
const custom = new Audio();
custom.loop = true;
custom.volume = .35;
let customUrl;

function playCustom() {
  custom.play().catch(() => {
    custom.pause();
    clearInterval(musicTimer);
    musicTimer = undefined;
    updateMusicButton();
    $('musicStatus').textContent = 'Не удалось запустить файл. Проверь формат или нажми «Музыка вкл.».';
  });
}

function updateMusicButton() {
  $('sound').textContent = musicTimer ? 'Выключить музыку' : 'Включить музыку';
  $('sound').setAttribute('aria-pressed',String(Boolean(musicTimer)));
}

$('track').onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  if (customUrl) URL.revokeObjectURL(customUrl);
  customUrl = URL.createObjectURL(file);
  custom.src = customUrl;
  $('musicStatus').textContent = file.name;
  if (musicTimer) playCustom();
  else enableMusic();
  soundPreferenceSet = true;
};

$('defaultTrack').onclick = () => {
  custom.pause();
  custom.removeAttribute('src');
  custom.load();
  if (customUrl) URL.revokeObjectURL(customUrl);
  customUrl = undefined;
  $('track').value = '';
  $('musicStatus').textContent = 'Встроенная музыка';
};
const melody = [110,0,164.81,130.81,110,0,196,146.83,98,0,146.83,123.47,98,0,164.81,130.81];

function tone(frequency,seconds,volume,type='sine') {
  if (!audio || !musicTimer || audio.state!=='running') return;
  const oscillator=audio.createOscillator(), gain=audio.createGain();
  const now=audio.currentTime;
  oscillator.type=type;
  oscillator.frequency.value=frequency;
  gain.gain.setValueAtTime(.0001,now);
  gain.gain.exponentialRampToValueAtTime(volume,now+.025);
  gain.gain.exponentialRampToValueAtTime(.0001,now+seconds);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now+seconds+.02);
}

function enableMusic() {
  if (!window.AudioContext || musicTimer) return;
  audio ??= new AudioContext();
  audio.resume().catch(()=>{});
  musicTimer=setInterval(()=>{
    if (customUrl || mode==='pause' || document.hidden) return;
    const note=melody[noteIndex++%melody.length];
    if (note) {
      tone(note,.92,.026,'triangle');
      if (noteIndex%4===1) tone(note/2,1.7,.035);
    }
  },440);
  updateMusicButton();
  if (customUrl) playCustom();
}

$('sound').onclick=()=>{
  soundPreferenceSet=true;
  if (!musicTimer) { enableMusic(); return; }
  clearInterval(musicTimer);
  musicTimer=undefined;
  custom.pause();
  updateMusicButton();
};

const controls=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight','Space']);
addEventListener('keydown',e=>{
  if (e.code==='Escape'&&!e.repeat) pause();
  if (e.code==='KeyE'&&!e.repeat) pickup();
  if (mode!=='play'||!controls.has(e.code)||(e.code==='Space'&&e.target.tagName==='BUTTON')) return;
  e.preventDefault();
  keys.add(e.code);
});
addEventListener('keyup',e=>keys.delete(e.code));
addEventListener('blur',()=>{keys.clear();if(mode==='play')pause()});
for (const button of document.querySelectorAll('[data-key]')) {
  button.onpointerdown=e=>{
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    keys.add(button.dataset.key);
  };
  for (const event of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(event,()=>keys.delete(button.dataset.key));
  }
}
$('pickup').onclick=pickup;
$('pause').onclick=pause;

function frame(time) {
  const dt=Math.min(.04,(time-previous)/1000);
  previous=time;
  if (mode==='play') update(dt);
  draw();
  requestAnimationFrame(frame);
}

home();
requestAnimationFrame(frame);
