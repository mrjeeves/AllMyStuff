import {model} from './model.js'
import {Y,openWorkspace,channel} from './live.js'
export const $=s=>document.querySelector(s)
export const icon=(d,size=19)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>'
export const escape=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))
let timer
export function notify(text){
  clearTimeout(timer)
  $('#notice').textContent=text
  $('#notice').hidden=false
  timer=setTimeout(()=>$('#notice').hidden=true,3200)
}
export function question(title,text,action,confirm){
  const dialog=$('dialog')
  dialog.innerHTML='<h2></h2><p></p><footer><button>Cancel</button><button class="primary"></button></footer>'
  dialog.querySelector('h2').textContent=title
  dialog.querySelector('p').textContent=text
  dialog.querySelector('.primary').textContent=action
  dialog.querySelector('button').onclick=()=>dialog.close()
  dialog.querySelector('.primary').onclick=()=>{dialog.close();confirm()}
  if(!dialog.open)dialog.showModal()
}
export function navigation(doc,initial,saved,write,show){
  const place=doc.getMap('navigation')
  const shared=()=>place.get('location')??initial
  let follow=saved?.follow!==false,local=saved?.local
  const current=()=>follow?shared():local??initial
  function paint(){show(current(),follow)}
  function toggle(){
    if(follow && !local)local=structuredClone(shared())
    follow=!follow
    write({follow,local})
    paint()
  }
  function go(position){
    if(follow)place.set('location',position)
    else {local=position;write({follow,local});paint()}
  }
  function update(){if(follow)paint()}
  place.observe(update)
  return {current,go,toggle,paint,close:()=>place.unobserve(update)}
}
// Resolve the selection once. Follow may move to a different private item
// while the user is reading the prompt. Only the confirmed copy enters the room.
export function captureItem(share){
  if(!share)return
  const doc=new Y.Doc()
  let changed=false,label
  function mark(){changed=true}
  doc.on('update',mark)
  try{label=share(doc)}finally{doc.off('update',mark)}
  if(!changed)return
  return {doc,label:typeof label==='string'?label.trim().slice(0,96):''}
}
export async function start({name,mark,initial,mount}){
  $('main').innerHTML='<header class="app"><h1>'+icon(mark,22)+escape(name)+'</h1><button class="status" aria-label="Co-Editing"><i></i><span class="label">Opening…</span></button><button class="follow" aria-pressed="true" title="Follow shared navigation">Follow</button></header><section id="content"></section><dialog></dialog><div id="notice" role="status" hidden></div>'
  const peers=new Map()
  let save='saved',my,room,roomId='',close,nav,roomDoc,roomView,share,pending
  const api=window.ams
  function status(kind,peer){
    if(kind==='offline')peers.clear()
    if(kind==='peer'){
      if(peers.size<64||peers.has(peer))peers.set(peer,Date.now())
    }
    else if(kind)save=kind
    for(const [peer,t] of peers)if(Date.now()-t>=23000)peers.delete(peer)
    const count=peers.size
    $('.status').classList.toggle('live',!!room||!!count)
    $('.status .label').textContent=room?'Room':save==='failed'?'Unsaved':count?('Live · '+(count+1)):save==='saving'?'Saving…':my?.enabled?'Fleet':my?.legacy?'Saved':'Local'
  }
  try{my=await openWorkspace(name,notify,status)}
  catch(e){
    $('#content').innerHTML='<div style="margin:auto;padding:24px;max-width:400px"><h2>Couldn’t open '+escape(name)+'</h2><p>'+escape(e.message)+'</p><button class="primary">Retry</button></div>'
    $('#content button').onclick=()=>location.reload()
    return
  }
  function switchView(){
    close?.()
    nav?.close()
    const doc=room?roomDoc:my.doc
    $('#content').replaceChildren()
    let paint
    nav=navigation(doc,initial,room?roomView:my.view,v=>{
      if(room)roomView=v
      else {my.view=v;my.viewStore(v)}
    },(pos,following)=>{
      $('.follow').setAttribute('aria-pressed',String(following))
      $('.follow').title=following?'Follow shared navigation · On':'Independent navigation · Follow to return'
      paint?.(pos)
    })
    $('.follow').onclick=()=>{
      nav.toggle()
      notify($('.follow').getAttribute('aria-pressed')==='true'?'Following the shared view':'Your own view · Edits still sync')
    }
    const state=model(doc)
    const instance=mount({state,doc,nav,room:!!room,saveCopy:room?fn=>fn(my.doc):undefined})
    close=()=>{state.close();instance.close?.()}
    share=instance.share
    paint=instance.render
    nav.paint();status()
  }
  switchView()
  setInterval(()=>status(),5000)
  function leave(){
    room?.close();room=null;roomId='';roomView=null
    roomDoc=null
    switchView()
  }
  $('.status').onclick=()=>{
    if(room)return question('Return to your fleet?','This room has its own temporary workspace. Your private work stays on your fleet.','Return',leave)
    const text=my.enabled?'Your open fleet devices share edits. Follow controls only where you look.':my.legacy?'This AMS build supports saved work and shared rooms. Live fleet edits need the Co-Editing update.':'This workspace is local. Live fleet edits need AMS Co-Editing and file sync.'
    question('Co-Editing',text+' Use the AMS room control to work with guests in a separate, blank workspace.','Save now',()=>my.flush().then(()=>notify('Saved'),()=>notify('Could not save')))
  }
  api?.on('message',({from,data})=>{
    if(room && data?.v===1 && data.id===roomId)room.receive(data.p,from)
  })
  api?.on('session',s=>{
    if(!s?.id){
      if(pending){
        pending=null
        roomId=''
        $('dialog').close()
      }
      if(room)leave()
      return
    }
    if(s.id===roomId&&room){room.hello();return}
    if(s.id===roomId&&pending)return
    if(room)leave()
    roomId=s.id
    const id=s.id
    const ticket=pending={}
    const snapshot=captureItem(share)
    function enter(copy){
      if(roomId!==id||pending!==ticket)return
      pending=null
      roomDoc=copy?snapshot.doc:new Y.Doc()
      room=channel(roomDoc,p=>api.send({v:1,id,p}),()=>{},notify)
      switchView()
      room.hello()
    }
    question('Start co-editing in this room?',snapshot?'Join the workspace or send everyone a copy of '+(snapshot.label?'“'+snapshot.label+'”':'the selected item')+'. Other items stay private.':'Work on a separate shared copy. Your existing documents and history stay private. Room changes are temporary.','Join workspace',()=>enter(false))
    $('dialog').addEventListener('close',()=>{
      if(pending===ticket&&!$('dialog').open){pending=null;roomId=''}
    },{once:true})
    if(snapshot){
      const button=document.createElement('button')
      button.textContent='Share current item'
      button.onclick=()=>{$('dialog').close();enter(true)}
      $('dialog footer').append(button)
    }
  })
}
