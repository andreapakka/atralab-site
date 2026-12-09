'use strict';
const C=window.PINGU_CONFIG, $=id=>document.getElementById(id), canvas=$('game'), ctx=canvas.getContext('2d');
let W=0,H=0, birds=[], pops=[], cursor=0, score=0, elapsed=0, nextSpawn=0, nextMove=0, sag=0, velocity=0, state='idle', preset=C.presets.medium, duration=C.defaultDuration, mode='challenge', last=performance.now(), held=null, repeatAt=0, touch=false, keyboard=false, audio, reason='';
const birdImage=new Image();birdImage.src=C.birdUrl;
const bombImage=new Image();bombImage.src=C.bombUrl;
let combo=0,lastPop=-Infinity,goldSeen=false;
// Sprite dorato ricavato dalla stessa immagine: nessun asset aggiuntivo.
const goldImage=document.createElement('canvas');goldImage.width=goldImage.height=144;
function makeGold(){const g=goldImage.getContext('2d');g.clearRect(0,0,144,144);g.filter='sepia(1) saturate(4) brightness(1.25)';g.drawImage(birdImage,0,0,144,144);g.filter='none';g.globalCompositeOperation='source-atop';g.fillStyle='rgba(255,195,0,.32)';g.fillRect(0,0,144,144);g.globalCompositeOperation='source-over'}
if(birdImage.complete&&birdImage.naturalWidth)makeGold();else birdImage.addEventListener('load',makeGold);
const special=b=>b.kind==='gold'||b.kind==='bomb';
const multiplier=()=>C.comboSteps.reduce((m,[n,v])=>combo>=n?v:m,1);
const rand=(a,b)=>a+Math.random()*(b-a), clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
// V4 — scelta dei messaggi, senza modificare lo stato di gioco.
const messageFor=event=>{const list=C.messages[event];return list[Math.floor(Math.random()*list.length)]};
$('message').textContent=messageFor('start')+' PC: frecce e spazio. Smartphone: tocca i pinguini. Prendi il dorato, evita le bombe!';
for(const n of C.durations){const o=document.createElement('option');o.value=n;o.textContent=n+' s';$('duration').append(o)}$('duration').value=C.defaultDuration;
const resize=()=>{const r=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);W=r.width;H=r.height;canvas.width=Math.round(W*d);canvas.height=Math.round(H*d);ctx.setTransform(d,0,0,d,0,0)};new ResizeObserver(resize).observe(canvas);resize();
const edge=()=>Math.max(14,W*.035), span=()=>W-2*edge(), cell=()=>span()/C.slots, base=()=>H*.44;
const xAt=i=>edge()+(i+.5)*cell(), yAt=x=>{let t=clamp((x-edge())/span(),0,1);return base()+4*sag*t*(1-t)}, angleAt=x=>Math.atan(4*sag*(1-2*(x-edge())/span())/span());
const size=b=>b.kind==='gold'?C.goldSize:b.kind==='bomb'?C.bombSize:Math.min(C.maxSize,b.initial+(C.maxSize-b.initial)*clamp((elapsed-b.born)/preset.growMs,0,1));
const load=()=>Math.max(birds.length/C.slots,birds.reduce((a,b)=>a+(b.kind==='bomb'?0:size(b)),0)/preset.maxWeight);
const free=i=>i>=0&&i<C.slots&&!birds.some(b=>b.slot===i);
function tone(b){if(!$('sound').checked)return;try{audio??=new (window.AudioContext||window.webkitAudioContext)();audio.resume();const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;o.type='sine';const f=clamp((size(b)-C.minSize)/Math.max(.001,C.maxSize-C.minSize),0,1),len=C.popSoundMs/1000;o.frequency.setValueAtTime(C.popHighHz+(C.popLowHz-C.popHighHz)*f,t);o.frequency.exponentialRampToValueAtTime(C.popEndHz,t+len*.75);g.gain.setValueAtTime(C.volume,t);g.gain.exponentialRampToValueAtTime(.001,t+len*.92);o.connect(g);g.connect(audio.destination);o.start();o.stop(t+len)}catch{}}
function pop(b){if(!b||state!=='playing')return;if(b.kind==='bomb'){finish('Bomba!');return}const x=birdX(b);pops.push({x,y:yAt(x)-cell()*size(b)*.42,r:cell()*size(b)*.45,born:elapsed});combo=elapsed-lastPop<=C.comboMs?combo+1:1;lastPop=elapsed;score+=(b.kind==='gold'?C.goldPoints:Math.round(size(b)*10))*multiplier();birds=birds.filter(v=>v!==b);tone(b);updateHud()}
function birdX(b){const t=clamp((elapsed-b.moved)/C.moveMs,0,1);return xAt(b.from+(b.slot-b.from)*t)}
function spawn(forceGold=false){const available=Array.from({length:C.slots},(_,i)=>i).filter(free);if(!available.length)return false;const slot=available[Math.floor(Math.random()*available.length)];const r=Math.random(),hasGold=birds.some(b=>b.kind==='gold');
let kind='normal';if(!hasGold&&(forceGold||r<C.goldChance))kind='gold';else if(r>=C.goldChance&&r<C.goldChance+C.bombChance)kind='bomb';
if(kind==='gold')goldSeen=true;
birds.push({kind,mirror:Math.random()<C.mirrorChance,slot,from:slot,moved:elapsed-C.moveMs,born:elapsed,initial:rand(C.minSize,C.initialMaxSize)});return true}
function finish(why){reason=why;held=null;if(mode==='relax'&&why==='Filo spezzato!'){birds=[];combo=0;lastPop=-Infinity;nextSpawn=elapsed+400;return}state='ended';$('heading').textContent=why;$('message').textContent=messageFor(why==='Bomba!'?'bomb':why==='Vittoria!'?'victory':birds.length>=C.slots?'full':'broken')+' Punteggio: '+score;$('start').textContent='Gioca ancora';$('menu').hidden=false;$('pause').disabled=true;updateHud()}
function updateHud(){$('score').textContent='Punti: '+score;const m=multiplier();$('combo').textContent=m>1?'Combo ×'+m:'';let sec=Math.max(0,Math.ceil(duration-elapsed/1000));$('timer').textContent=mode==='relax'?'∞':String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')}
// V1.3 — rilevamento a inizio partita; nessun cambio di difficoltà durante la partita.
function mobilePreset(basePreset){
  const isTouchDevice=navigator.maxTouchPoints>0&&matchMedia('(pointer: coarse)').matches&&matchMedia('(hover: none)').matches;
  if(!isTouchDevice)return basePreset;
  const factor=v=>Number.isFinite(v)&&v>0?v:1;
  const m=C.mobile||{};
  return {...basePreset,
    spawnMin:basePreset.spawnMin/factor(m.spawnMultiplier),
    spawnMax:basePreset.spawnMax/factor(m.spawnMultiplier),
    growMs:basePreset.growMs/factor(m.growthMultiplier),
    moveInterval:basePreset.moveInterval/factor(m.moveMultiplier)
  };
}
function start(){if(state==='paused'){state='playing';$('menu').hidden=true;$('pause').textContent='Pausa';return}mode=$('mode').value;preset=mobilePreset(C.presets[$('difficulty').value]);duration=+$('duration').value;birds=[];pops=[];elapsed=score=sag=velocity=0;combo=0;lastPop=-Infinity;goldSeen=false;cursor=Math.floor(C.slots/2);nextSpawn=0;nextMove=preset.moveInterval;held=null;reason='';state='playing';$('menu').hidden=true;canvas.focus({preventScroll:true});$('pause').disabled=false;$('pause').textContent='Pausa';updateHud()}
function pause(){if(state==='playing'){state='paused';held=null;$('heading').textContent='Pausa';$('message').textContent=messageFor('pause');$('start').textContent='Riprendi';$('menu').hidden=false;$('pause').textContent='Riprendi'}else if(state==='paused')start()}
$('start').onclick=start;$('pause').onclick=pause;// Schermo intero nativo, con modalità espansa per i browser che non lo supportano.
const app=$('app');
function syncFull(){const expanded=!!document.fullscreenElement||app.classList.contains('pp-expanded');$('full').textContent=expanded?'Esci da schermo intero':'Schermo intero';$('full').setAttribute('aria-pressed',String(expanded));}
function expandFallback(on){app.classList.toggle('pp-expanded',on);document.body.classList.toggle('pp-lock',on);syncFull();}
$('full').onclick=async()=>{if(document.fullscreenElement){await document.exitFullscreen();return}if(app.classList.contains('pp-expanded')){expandFallback(false);return}try{if(!app.requestFullscreen)throw new Error('Fullscreen non disponibile');await app.requestFullscreen()}catch{expandFallback(true)}syncFull()};
document.addEventListener('fullscreenchange',syncFull);
$('mode').onchange=()=>{$('duration').disabled=$('mode').value==='relax'};
function step(dir){cursor=clamp(cursor+dir,0,C.slots-1)}
window.addEventListener('keydown',e=>{if(e.key==='Escape'){if(app.classList.contains('pp-expanded'))expandFallback(false);else pause();return}if(state!=='playing'||!['ArrowLeft','ArrowRight',' '].includes(e.key))return;e.preventDefault();keyboard=true;if(e.key===' '){if(!e.repeat)pop(birds.find(b=>b.slot===cursor));return}if(!e.repeat){held=e.key;step(e.key==='ArrowLeft'?-1:1);repeatAt=elapsed+C.cursorRepeatMs}});window.addEventListener('keyup',e=>{if(e.key===held)held=null});window.addEventListener('blur',()=>{held=null;if(state==='playing')pause()});document.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='playing')pause()});
function hit(e){if(state!=='playing'||!matchMedia('(orientation: landscape)').matches)return;const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let best=null,dist=Infinity;for(const b of birds){let bx=birdX(b),s=cell()*size(b),by=yAt(bx)-s*.48,d=Math.hypot(x-bx,y-by);if(d<Math.max(s*.65,12)&&d<dist){best=b;dist=d}}pop(best)}
canvas.addEventListener('pointerdown',e=>{keyboard=false;touch=true;canvas.setPointerCapture(e.pointerId);hit(e)});for(const n of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(n,()=>touch=false);
function draw(now){if(W<=0||H<=0)return;const sky=ctx.createLinearGradient(0,0,0,H);sky.addColorStop(0,C.skyTop);sky.addColorStop(1,C.skyBottom);ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);ctx.fillStyle='#ffffffb8';for(let i=0;i<C.cloudCount;i++){let x=((i*W/C.cloudCount+now/1000*C.cloudSpeed)%(W+160))-80,y=H*(.12+(i%3)*.07);ctx.beginPath();ctx.ellipse(x,y,35,13,0,0,Math.PI*2);ctx.ellipse(x+25,y-5,26,17,0,0,Math.PI*2);ctx.ellipse(x+45,y+2,29,12,0,0,Math.PI*2);ctx.fill()}
ctx.strokeStyle='#826347';ctx.lineWidth=10;ctx.lineCap='round';for(const x of [edge(),W-edge()]){ctx.beginPath();ctx.moveTo(x,base()-12);ctx.lineTo(x,H+10);ctx.stroke();ctx.fillStyle='#5e4d3e';ctx.fillRect(x-9,base()-15,18,8)}
const wireLoad=load();ctx.save();ctx.strokeStyle=wireLoad>=C.wireCritical?C.wireCriticalColor:wireLoad>=C.wireDanger?C.wireDangerColor:wireLoad>=C.wireWarning?C.wireWarningColor:C.wireColor;if(wireLoad>=C.wireCritical&&state==='playing'){ctx.globalAlpha=1-C.wirePulseDepth*(1-Math.cos(2*Math.PI*elapsed/C.wirePulseMs))/2}ctx.lineWidth=2.5;ctx.beginPath();if(state==='ended'&&reason==='Filo spezzato!'){ctx.moveTo(edge(),base());ctx.quadraticCurveTo(W*.24,H*.75,W*.44,H);ctx.moveTo(W-edge(),base());ctx.quadraticCurveTo(W*.76,H*.75,W*.56,H)}else{ctx.moveTo(edge(),base());ctx.quadraticCurveTo(W/2,base()+2*sag,W-edge(),base())}ctx.stroke();ctx.restore();
if(!(state==='ended'&&reason==='Filo spezzato!'))for(const b of birds){let x=birdX(b),s=cell()*size(b)*clamp((elapsed-b.born)/C.spawnAnimationMs,.12,1);ctx.save();ctx.translate(x,yAt(x));ctx.rotate(angleAt(x));if(b.kind==='gold'){s*=1+C.goldPulseDepth*Math.sin(2*Math.PI*elapsed/C.goldPulseMs);ctx.shadowColor='#ffbf00';ctx.shadowBlur=10}if(b.mirror&&b.kind!=='bomb')ctx.scale(-1,1);const img=b.kind==='bomb'?bombImage:b.kind==='gold'?goldImage:birdImage;const ready=b.kind==='gold'?(birdImage.complete&&birdImage.naturalWidth):img.complete&&img.naturalWidth;if(ready)ctx.drawImage(img,-s/2,-s,s,s);else{ctx.font=`${s}px sans-serif`;ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillStyle='#222';ctx.fillText(b.kind==='bomb'?'💣':'🐧',0,0)}ctx.restore()}
for(const p of pops){let t=clamp((elapsed-p.born)/C.popMs,0,1);ctx.beginPath();ctx.arc(p.x,p.y,p.r*(.5+t),0,Math.PI*2);ctx.strokeStyle=`rgba(255,255,255,${1-t})`;ctx.lineWidth=3;ctx.stroke()}
if(keyboard&&state==='playing'){const x=xAt(cursor),y=yAt(x)+9;ctx.fillStyle='#ef702c';ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-7,y+11);ctx.lineTo(x+7,y+11);ctx.closePath();ctx.fill()}}
function frame(now){let dt=Math.min(50,now-last);last=now;if(state==='playing'&&matchMedia('(orientation: landscape)').matches&&W>0&&H>0){elapsed+=dt;if(elapsed-lastPop>C.comboMs)combo=0;birds=birds.filter(b=>!special(b)||elapsed-b.born<(b.kind==='gold'?C.goldMs:C.bombMs));if(mode==='challenge'&&!goldSeen&&elapsed>=duration*1000*C.goldGuaranteedAt){if(spawn(true))nextSpawn=elapsed+rand(preset.spawnMin,preset.spawnMax)}if(held&&elapsed>=repeatAt){step(held==='ArrowLeft'?-1:1);repeatAt=elapsed+C.cursorRepeatMs}if(elapsed>=nextSpawn){spawn();nextSpawn=elapsed+rand(preset.spawnMin,preset.spawnMax)}if(elapsed>=nextMove){for(const b of birds){if(!special(b)&&Math.random()<preset.moveChance){let i=b.slot+(Math.random()<.5?-1:1);if(free(i)){b.from=b.slot;b.slot=i;b.moved=elapsed}}}nextMove=elapsed+preset.moveInterval}if(load()>=1){sag=H*C.maxSag;finish('Filo spezzato!')}else if(mode==='challenge'&&elapsed>=duration*1000)finish('Vittoria!');pops=pops.filter(p=>elapsed-p.born<C.popMs);updateHud()}
const target=clamp(load(),0,1)*H*C.maxSag, seconds=dt/1000;if(state!=='paused'){velocity+=(C.spring*(target-sag)-C.damping*velocity)*seconds;sag=clamp(sag+velocity*seconds,0,H*C.maxSag*1.1)}draw(now);requestAnimationFrame(frame)}requestAnimationFrame(frame);
