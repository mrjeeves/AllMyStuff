// Original AMS artwork. Run with Node, @napi-rs/canvas and FFmpeg.
// No input images, footage, fonts or audio. All movement uses one periodic clock.
const { createCanvas } = require('@napi-rs/canvas')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const out = join(__dirname, '../public/wallpapers')
mkdirSync(out, { recursive:true })
const { sin, cos, PI, abs, pow, sqrt, exp, floor, max, min } = Math
const tau = 2 * PI, W = 1600, H = 1000
let g, seed
function rand() {
  seed = (Math.imul(1664525,seed)+1013904223)>>>0
  return seed/4294967296
}
const r = (a,b) => a+(b-a)*rand()
const pick = a => a[floor(rand()*a.length)]
const alpha = (color,opacity) => color+Math.round(max(0,min(1,opacity))*255).toString(16).padStart(2,'0')
function stops(gradient,colors) {
  colors.forEach((c,i)=>Array.isArray(c) ? gradient.addColorStop(c[0],c[1]) : gradient.addColorStop(i/(colors.length-1),c))
  return gradient
}
const grad = (x,y,u,v,...colors) => stops(g.createLinearGradient(x,y,u,v),colors)
const sky = (...colors)=>rect(0,0,W,H,grad(0,0,0,H,...colors))
function rect(x,y,w,h,c) { g.fillStyle=c; g.fillRect(x,y,w,h) }
function ellipse(x,y,w,h,c,a=0) {
  g.beginPath(); g.ellipse(x,y,w,h,a,0,tau); g.fillStyle=c; g.fill()
}
const dot = (x,y,s,c)=>ellipse(x,y,s,s,c)
function glow(x,y,w,h,c,p=1) {
  g.save(); g.translate(x,y); g.scale(w,h)
  const fill=stops(g.createRadialGradient(0,0,0,0,0,1),[alpha(c,p),[.38,alpha(c,.48*p)],alpha(c,0)])
  rect(-1,-1,2,2,fill); g.restore()
}
function path(points) {
  g.beginPath()
  for(const p of points) {
    if (p.length===6) g.bezierCurveTo(...p)
    else if(p.length===4) g.quadraticCurveTo(...p)
    else g.lineTo(...p)
  }
}
function poly(points,c) { path(points); g.closePath(); g.fillStyle=c; g.fill() }
function line(points,c,w=1) { path(points); g.strokeStyle=c; g.lineWidth=w; g.stroke() }
function at(x,y,s,a,paint) {
  g.save(); g.translate(x,y); g.scale(s,s); g.rotate(a); paint(); g.restore()
}
function stars(count,h,t=0) {
  for(let i=0;i<count;i++) {
    const x=r(0,W),y=r(0,h),d=r(.2,1.7),b=r(.1,.82)*(.78+.22*sin(t+i))
    dot(x,y,d,alpha('#fff5e7',b))
    if(i%39===0) {
      glow(x,y,13,13,'#cfe8ff',.46*b)
      ellipse(x,y,1,7,alpha('#d3f7ff',b)); ellipse(x,y,5,.8,alpha('#d3f7ff',b))
    }
  }
}
function ridge(points,rough,c,detail=2) {
  const pts=[points[0]]
  function split(x,y,u,v,h) {
    if(u-x<detail*2) { pts.push([u,v]); return }
    const a=(x+u)/2,b=(y+v)/2+r(-h,h)
    split(x,y,a,b,h*.6); split(a,b,u,v,h*.6)
  }
  for(let i=1;i<points.length;i++) split(...points[i-1],...points[i],rough)
  poly([...pts,[W,H],[0,H]],c)
  return pts
}
function fir(x,y,h,c,snow) {
  rect(x-h*.017,y-h*.9,h*.034,h*.91,c)
  for(let i=0;i<9;i++) {
    const yy=y-h+i*h*.088, w=h*(.049+i*.015)*r(.84,1.12)
    const tips=[[x,yy],[x+w*.6,yy+h*.116],[x+w,yy+h*.165],[x+w*.68,yy+h*.155],[x+w*.76,yy+h*.18],[x,yy+h*.155],[x-w*.52,yy+h*.196],[x-w*.46,yy+h*.158],[x-w*1.14,yy+h*.19],[x-w*.51,yy+h*.10]]
    poly(tips,c)
    if(snow) poly([tips[0],tips[1],[x+w*.3,yy+h*.105],[x-w*.42,yy+h*.168],tips[7],tips[8]],snow)
  }
}
function roof(x,y,w,h,wall,top,lit) {
  rect(x,y-h,w,h,wall)
  poly([[x-3,y-h],[x+w*.24,y-h*1.42],[x+w*.87,y-h*1.42],[x+w+3,y-h]],top)
  poly([[x,y-h],[x+w*.24,y-h*1.42],[x+w*.45,y-h],[x+w*.45,y],[x,y]],'#0e104739')
  if (lit) for(let i=0;i<3;i++) {
    const xx=x+w*(.15+i*.32)
    rect(xx,y-h*.68,w*.12,h*.4,lit)
    glow(xx,y-h*.5,h*.62,h*.62,'#ffb952',.22)
  }
}
function ferry(t) {
  sky('#060e2b','#214d8d',[.54,'#ffa88d'],'#083053')
  glow(927,382,502,460,'#65cefa',.35)
  stars(410,430,t)
  glow(904,292,181,181,'#fffddd',.24)
  dot(904,292,47,'#fff2d8')
  for(let i=0;i<22;i++) {
    const x=r(0,W),y=r(315,478)
    ellipse(x,y,r(40,310),r(.8,4.8),'#f7e5ff23',-.028)
  }
  ridge([[0,330],[350,363],[563,443],[714,397],[828,455],[986,403],[1227,469],[1600,252]],38,'#476794')
  ridge([[0,262],[350,408],[502,438],[854,563],[1015,491],[1140,505],[1371,414],[1600,290]],22,'#284c78')
  ridge([[0,310],[207,353],[386,463],[581,474],[818,581],[1302,552],[1600,421]],20,'#163961')
  const lights=[]
  for (let i=0;i<164;i++) {
    const x=r(0,660), y=560-(1-x/660)*r(0,128)
    const color=pick(['#ffc59a','#fff7b9','#ff9051'])
    roof(x,y,r(7,20),r(5,12),'#102d50','#0b2649',i%3?color:null)
    if(i%5===0) {glow(x,y-4,16,16,'#ffb94d',.32);lights.push(x)}
  }
  for(let i=0;i<200;i++) {
    const x=r(1070,1610)
    fir(x,577-(x-1070)*.18,r(12,84),'#0b2748')
  }
  ridge([[0,553],[383,556],[736,567],[1080,574],[1600,461]],5,'#0b2748')
  rect(0,572,W,428,grad(0,572,0,1000,'#336894','#103e69','#031432'))
  glow(903,617,300,238,'#83dafe',.47)
  for (let i=0;i<1260;i++) {
    const y=r(572,1000),x=r(-40,W)+sin(t+i)*6
    ellipse(x,y,r(3,68),r(.25,1.8),i%2?'#0a224836':'#4ba6ca25')
  }
  for(const x of lights) for(let i=0;i<12;i++) {
    const y=r(574,668)
    ellipse(x+sin(t+i+y)*5,y,r(1,9),r(.3,1.25),alpha('#ffbb79',.43*(668-y)/90))
  }
  for(let i=0;i<226;i++) {
    const y=r(574,944), u=(y-574)/370, x=904+r(-1,1)*(26+80*u)+sin(t+i)*9
    ellipse(x,y,r(1,22),r(.4,1.65),alpha('#bdfffe',(.72+.24*cos(t*2+i))*(1-u)))
  }
  const x=790+17*sin(t),y=700+3.5*sin(2*t)
  glow(x,y+15,195,45,'#061a36',.92)
  for(let i=0;i<132;i++) {
    const a=r(-94,99),b=r(7,103)
    ellipse(x+a+7*sin(i+t*2),y+b,r(1,15),r(.5,2.5),alpha(i%4?'#ffbb74':'#fffcd9',.61*(1-b/110)))
  }
  at(x,y,1,.014*cos(t*2),()=>{
    const metal='#09233f'
    poly([[-132,-29],[136,-34],[107,-5],[88,1],[-105,0]],metal)
    line([[-127,-22],[130,-27]],'#f26f52',4)
    rect(-93,-69,185,37,'#f7ca99'); rect(-102,-72,202,5,metal)
    rect(-76,-91,105,19,'#dda084');rect(-79,-94,114,4,metal)
    rect(-31,-110,20,16,metal);rect(-31,-110,20,4,'#ff7759')
    for(let i=0;i<12;i++){
      rect(-87+i*15,-62,11,19,metal)
      rect(-86+i*15,-61,9,16,i%3?'#ffda82':'#fff6c4')
      if(i<7)rect(-71+i*14,-87,10,11,metal)
    }
    rect(-104,-40,209,9,metal)
    for(const xx of [-110,106]) {
      rect(xx,-105,2,78,metal)
      line([[xx,-100],[xx*.51,-71]],metal,1.1)
      dot(xx,-105,3,'#ffefaf');glow(xx,-105,15,15,'#ff8645',.8)
    }
    glow(0,-52,160,41,'#ffbb55',.23)
  })
  for(let i=0;i<91;i++) {
    const x=rand()<.5?r(0,456):r(1240,1610)
    fir(x,1060,r(.12,.86)*abs(x-850)*.63,'#05152e')
  }
}
function snow(t) {
  sky('#11214a','#6360a1',[.48,'#ffaba4'],'#b8bbe9')
  glow(600,438,420,301,'#ffc880',.62)
  stars(230,304)
  dot(612,402,51,'#fffad7')
  ridge([[0,425],[240,260],[532,469],[658,450],[991,312],[1063,351],[1390,186],[1600,385]],32,'#9c83a3')
  ridge([[0,312],[393,524],[636,501],[856,429],[1060,492],[1600,270]],37,'#625888')
  for(let j=0;j<3;j++){
    const c=['#524e84','#373c76','#222e5b'][j]
    for(let i=0;i<170;i++) {
      const x=r(-20,1630),y=576+j*69+68*sin(x*.004+j*1.7)
      fir(x,y,r(45,148),c,'#cac0fb47')
    }
    poly([[0,559+j*60],[700,762+j*22],[1600,525+j*72],[1600,1000],[0,1000]],c)
  }
  poly([[0,612],[285,565,602,742,803,671],[1154,586,1391,567,1600,599],[1600,1000],[0,1000]],grad(0,630,0,945,'#e0cdf1','#4965b2'))
  for (let i=0;i<21;i++) {
    const q=(i/21+t/tau)%1
    ellipse(827-q*134+sin(q*8+t)*11,493-q*178,6+q*32,14+q*29,alpha('#ffe1df',.13*(1-q)))
  }
  at(847,688,1,0,()=>{
    rect(-105,-142,219,139,'#522d48')
    rect(-28,-201,18,69,'#573049')
    poly([[-121,-129],[-52,-216],[56,-216],[130,-129]],'#242647')
    poly([[-133,-134],[-62,-223],[56,-223],[140,-132]],'#e1d8fa')
    poly([[-130,-127],[-57,-220],[20,-127],[11,-4],[-104,-4]],'#392643')
    for (let j=0;j<11;j++) rect(-101,-127+j*11,216,2,'#140e2f4d')
    line([[-131,-129],[-57,-220],[19,-129]],'#fff1dd',10)
    for (const [x,y] of [[-71,-145],[-87,-96],[30,-93],[79,-93]]) {
      rect(x-4,y-4,32,44,'#210d2b');rect(x,y,24,36,'#ffc363')
      rect(x+10,y,3,36,'#7c4347');rect(x,y+16,24,3,'#7c4347')
      glow(x+12,y+18,49,61,'#ff9552',.48)
    }
    rect(-40,-88,39,89,'#ce6744');rect(-35,-81,29,73,'#ffc97c')
    glow(-23,-34,132,110,'#ff8a44',.55)
    poly([[-170,-7],[-40,-25,20,-7,122,-14],[159,4],[-200,4]],'#ead8f6')
  })
  for(let i=0;i<25;i++){
    const x=i<13?r(82,631):r(1101,1632)
    fir(x,700+(i%3)*30,r(128,347),'#222953','#a5afdf')
  }
  glow(817,702,190,37,'#ffd8b8',.83)
  poly([[0,700],[332,635,516,809,840,734],[1120,681,1382,782,1600,661],[1600,1000],[0,1000]],grad(0,735,0,955,'#a5afe4','#344e91'))
  for(let i=0;i<30;i++) ellipse(820-163*sin(i*.215)+8*(i%2),717+i*7,3+i*.22,2+i*.10,'#384e9366',.35)
  for(let i=0;i<23;i++){
    const x=i%2?r(-100,403):r(1300,1711)
    fir(x,1020,r(238,670),'#0c1c48','#6279ae')
  }
  for(let i=0;i<480;i++){
    const speed=1+i%2,q=(rand()+t/tau*speed)%1
    const x=r(-30,1660)+24*sin(q*tau+i)+39*q
    const size=i%21===0?4.2:r(.55,2.7)
    dot(x,q*1040-20,size,alpha('#fffafa',r(.15,.83)))
  }
}

function tide(t) {
  sky('#013b52','#0b2448','#180d35','#040a20')
  glow(517,47,895,803,'#36f9e6',.2)
  for(let i=0;i<26;i++) {
    const x=r(0,W)
    poly([[x,-10],[x+r(10,88),-10],[x-354,772]],grad(0,0,0,768,'#a2ffef18','#0f539400'))
  }
  for(let i=0;i<450;i++){
    const b=r(.16,.7)*(.7+.3*sin(i+t)),x=r(0,1600)+9*cos(i+t),y=r(0,1000)+12*sin(i+t),s=r(.4,2)
    if(i%5===0) glow(x,y,10,10,'#42e6ea',b*.4)
    dot(x,y,s,alpha('#9beff7',b))
  }
  function jelly(x,y,s,a,phase,hot,cold) {
    const wave=t*2+phase,k=sin(wave)
    at(x+15*sin(t+phase),y+29*cos(wave)+12*sin(t+phase),s,a+.065*cos(t+phase),()=>{
      const w=158+17*k,h=136-12*k
      glow(0,10,296,290,cold,.16)
      g.globalCompositeOperation='screen'
      for(let j=0;j<38;j++){
        const u=2*j/37-1,p=j*4.2
        const end=275+r(-35,194)*(1-abs(u)*.6)
        const tentacle=[]
        for(let dy=0;dy<end;dy+=4){
          const q=dy/end
          tentacle.push([u*(w-11)*(1-.5*q)+q*42*sin(wave-dy*.014+p)+dy*.20*cos(t-q*3)+6*sin(p+dy*.047-wave),dy])
        }
        line(tentacle,grad(0,0,0,end,alpha(hot,.62),alpha(cold,.36),alpha(cold,0)),r(.55,2.1))
      }
      for(let j=0;j<7;j++) {
        for(let n=0;n<7;n++) {
          const plume=[]
          for(let i=0;i<76;i++) {
            const q=i/76,y=q*(280+j%4*34),u=j-3
            plume.push([u*18+q*28*sin(t-q*3)+21*sin(wave-q*14+j)+n*1.7+(2+n)*sin(q*65+j*2+wave),y])
          }
          line(plume,grad(0,0,0,305,alpha(hot,.52),alpha(cold,.23),alpha(hot,0)),n%2?1.45:3)
        }
      }
      ellipse(0,8,w,34,grad(-w,0,w,0,alpha(hot,.49),alpha(cold,.3),alpha(hot,.68)))
      const body=[[-w,13],[-w,-h*1.43,w,-h*1.43,w,13],[w*.7,62,-w*.76,62,-w,13]]
      poly(body,grad(0,-h,0,38,alpha(cold,.84),alpha(hot,.24),alpha(cold,.4),alpha(hot,.76)))
      for(let i=-13;i<=13;i++){
        const u=i/13,bx=w*u
        line([[0,-h*1.04],[bx*.73,-h,bx*1.32,-h*.79,bx,31-20*u*u]],alpha('#fff4ff',.15+.08*cos(i)),1.8)
      }
      glow(-38,-h*.64,w*.79,h*.78,hot,.39)
      for(let i=0;i<155;i++){
        const q=r(-1,1), v=r(.18,.98),dx=w*q*sqrt(1-v*v)
        dot(dx,-h*v,r(.5,2.3),alpha('#efffff',r(.1,.56)))
      }
      for(let i=0;i<84;i++) {
        const u=i/83*PI
        dot(w*cos(u),13+30*sin(u)+3*cos(20*u+phase),1.5+1.1*sin(u*28),'#ffdabf')
      }
      line([[-w,13],[-w,-h*1.43,w,-h*1.43,w,13]],alpha('#cffbff',.85),2)
      line([[-w*.86,-h*.43],[-w*.7,-h*.89,-w*.18,-h]],'#ebffff95',4)
    })
  }
  jelly(355,543,.49,.39,3,'#966bff','#247ca7')
  jelly(1328,312,.34,-.33,1,'#40c8d8','#45cbc9')
  jelly(1163,630,.68,-.34,1.8,'#c391ff','#4969dc')
  jelly(750,385,1.21,.24,0,'#ff9da4','#4adcef')
}
function wind(t){
  sky('#110e2d','#351649','#0d0c21')
  glow(403,554,855,589,'#8a1959',.55)
  glow(1287,379,548,548,'#ff5b79',.23)
  stars(290,920)
  g.globalCompositeOperation='screen'
  for(let j=0;j<3;j++) {
    const ink=[
      ['#61258a','#cc43ff','#647aff','#ff688e','#893a96'],
      ['#f53868','#ff6a3a','#ffe590','#ff8392','#7f20ac'],
      ['#4f27b1','#909bff','#fc4f7d','#f47047','#ffc787']
    ][j]
    const fill=grad(0,0,1600,0,...ink)
    let prev
    for(let i=0;i<=80;i++){
      const u=i/80,pts=[]
      for(let x=-8;x<=1610;x+=7){
        const q=x/W,b=3.9*q+t+1.3*j
        const y=573-146*j+115*u+195*cos(q*6+j*1.55+u*1.33+.23*sin(t))+
          (135*u+33)*sin(7.4*q-2.7*u+.48*sin(b)+j)+66*cos(u*3+q*3-t+j)+29*sin(9*q+t+u*3)
        pts.push([x,y])
      }
      if(prev){
        g.globalAlpha=.10+.42*pow(cos(u*3.1),4)
        poly([...pts,...prev.reverse()],fill)
      }
      if(i%10===0){
        g.globalAlpha=i%80===0?.85:.16
        line(pts,fill,i%80===0?2:1.1)
      }
      prev=pts
    }
  }
  g.globalAlpha=1
}

const scenes = {'night-ferry':ferry, 'first-snow':snow, 'lantern-tide':tide,'solar-wind':wind}

function draw(fn,width,angle) {
  const canvas = createCanvas(width,width*H/W)
  g = canvas.getContext('2d')
  g.scale(width/W,width/W)
  g.lineJoin='round'
  seed=423394
  fn(angle)
  return canvas
}
async function render([name,fn]) {
  const png = draw(fn,2400,0)
  writeFileSync(join(out,name+'.webp'),png.toBuffer('image/webp',91))
  if (!process.argv.includes('--motion')) return
  const width=1280, rate=24, length=8
  const encoder=spawn(process.env.FFMPEG||'ffmpeg',['-hide_banner','-loglevel','error','-y',
    '-f','rawvideo','-pix_fmt','rgba','-s',width+'x'+width*H/W,'-r',String(rate),'-i','pipe:0',
    '-an','-vcodec','libx264','-threads','5','-crf','22','-preset','medium','-pix_fmt','yuv420p',
    '-movflags','+faststart', join(out,name+'.mp4')], {windowsHide:true, stdio:['pipe','ignore','inherit']})
  const finished = once(encoder,'exit')
  for (let i=0; i<rate*length; i++) {
    const canvas=draw(fn,width,i*tau/(length*rate))
    if (!encoder.stdin.write(canvas.data())) await once(encoder.stdin,'drain')
    if (i%12===0) global.gc?.()
  }
  encoder.stdin.end()
  if ((await finished)[0] !== 0) throw Error(name+' encoding failed')
  console.log('Rendered '+name)
}
async function main() {
  const names=process.argv.slice(2).filter(n=>!n.startsWith('--'))
  for(const [name,fn] of Object.entries(scenes)) {
    if(!names.length || names.includes(name)) await render([name,fn])
  }
}
main().catch(err=>{console.error(err);process.exitCode=1})
