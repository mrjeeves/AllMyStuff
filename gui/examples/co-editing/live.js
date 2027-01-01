import * as Y from 'yjs'
export {Y}

const cap = 2048
const to64 = bytes => {
  let s=''
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(s)
}
const bytes = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const uid = ()=>crypto.getRandomValues(new Uint32Array(2)).join('-')

// One Y document per audience. Peers exchange missing edits on join and
// periodically repair packet loss. No fleet document is sent into a room.
export function channel(doc,send,onPeer,onError,self=uid()){
  const partial=new Map(),known=new Set()
  let queue=[],sending,closed=false,batch=[],delay
  const drain=()=>{
    sending=undefined
    if(closed||!queue.length)return
    try{send(queue.shift())}catch{onError('Waiting for a connection')}
    sending=setTimeout(drain,34)
  }
  const put=(kind,update)=>{
    if(closed || queue.length>2000)return
    const raw=to64(update), id=uid(), n=Math.ceil(raw.length/cap)
    if(n>1024){onError('Too much to send live. Save a smaller document.');return}
    for(let i=0;i<n;i++)queue.push(to64(new TextEncoder().encode(JSON.stringify([self,id,kind,i,n,raw.slice(i*cap,(i+1)*cap)]))))
    if(!sending)drain()
  }
  const hello=()=>put('v',Y.encodeStateVector(doc))
  const emit=(update,origin)=>{
    if(origin==='peer')return
    batch.push(update)
    delay??=setTimeout(()=>{
      delay=undefined
      const pending=batch
      batch=[]
      put('d',pending.length===1?pending[0]:Y.mergeUpdates(pending))
    },55)
  }
  doc.on('update',emit)
  const timer=setInterval(()=>{if(!queue.length)hello()},8000)
  function receive(packet,origin='fleet'){
    if(closed||typeof packet!=='string'||packet.length>3800)return
    if(!packet){hello();return}
    try{
      const [sender,id,kind,i,n,piece]=JSON.parse(new TextDecoder().decode(bytes(packet)))
      if(sender===self||typeof sender!=='string'||typeof id!=='string'||sender.length>30||id.length>30||
        !['v','d'].includes(kind)||!Number.isInteger(n)||!Number.isInteger(i)||n<1||n>1024||i<0||i>=n||
        typeof piece!=='string'||piece.length>cap)return
      const key=JSON.stringify([origin,sender,id])
      const now=Date.now()
      for(const [k,v] of partial)if(now-v.start>75000)partial.delete(k)
      if(!partial.has(key)&&partial.size>=16)return
      const row=partial.get(key)??{start:now,n,kind,parts:new Map()}
      if(row.n!==n||row.kind!==kind)return
      partial.set(key,row)
      row.parts.set(i,piece)
      if(row.parts.size!==n)return
      partial.delete(key)
      const data=bytes(Array.from({length:n},(_,j)=>row.parts.get(j)).join(''))
      if(!known.has(sender)&&known.size<64){
        known.add(sender)
        hello()
      }
      if(kind==='v'){
        const diff=Y.encodeStateAsUpdate(doc,data)
        if(diff.length>2)put('d',diff)
      }else Y.applyUpdate(doc,data,'peer')
      onPeer(sender)
    }catch{onError('An update could not be read')}
  }
  return {receive,hello,close(){closed=true;clearInterval(timer);clearTimeout(delay);clearTimeout(sending);doc.off('update',emit);partial.clear();queue=[]}}
}

export async function openWorkspace(name,notify,status){
  const api=window.ams
  const doc=new Y.Doc()
  let settings,dirty=false,inflight,saveTimer,wire,paused=false
  const boot=api?.coedit && new Promise(resolve=>{
    api.on('coedit',event=>{
      if(event.writer)resolve(event)
      else if(event.enabled===false){
        paused=true
        resolve(null)
        if(settings?.enabled){
          settings.enabled=false
          wire?.close()
          wire=undefined
          status('offline')
          notify('File sync is off. Live fleet edits are paused.')
        }
      }
      else if(typeof event.data==='string')wire?.receive(event.data)
    })
    api.coedit.start()
  })
  if(boot)settings=await Promise.race([boot,new Promise(r=>setTimeout(r,1700))])
  if(settings&&paused)settings.enabled=false
  const key='home.'+name
  // Older hosts use separate writer files per launch rather than overwriting
  // another device's save. The current bridge supplies an installation-local ID.
  const writer=settings?.writer??uid()
  let path='work/'+writer+'.yjs'
  let remote=[]
  const legacy=api?.storage&&!settings
  let view=settings?.view
  if(!api?.storage)view=JSON.parse(localStorage.getItem(key+'.view')||'null')
  const viewStore=next=>{
    try{
      if(settings)api.coedit.saveView(next)
      else if(!api?.storage)localStorage.setItem(key+'.view',JSON.stringify(next))
      else if(!next.follow)notify('This AMS version only remembers your view while open')
    }catch{notify('Could not save this view')}
  }
  if(api?.storage){
    const files=(await api.storage.list()).filter(f=>/^work\/[a-z0-9-]+\.yjs$/.test(f.path))
    // Only hydrate locally cached replicas on the launch path. A missing
    // file with our old name must remain intact while it arrives.
    remote=files.filter(f=>f.cached===false || (legacy&&f.cached==null))
    if(remote.some(f=>f.path===path))path='work/'+writer+'-'+uid()+'.yjs'
    let loaded=0,missing=false
    for(const file of files){
      if(file.cached===false || (legacy&&file.cached==null))continue
      try{
        Y.applyUpdate(doc,await api.storage.read(file.path),'disk')
        loaded++
      }catch{
        // Never replace an unreadable copy belonging to this writer.
        if(file.path===path)throw Error('This device’s saved copy could not be read. Reconnect and retry.')
        missing=true
      }
    }
    if(missing&&!loaded)throw Error('Waiting for saved files. Open AMS on the device holding them, then retry.')
    if(missing)notify('Opened a saved copy. Reconnect and reopen for missing edits.')
  }else{
    const saved=localStorage.getItem(key)
    if(saved)Y.applyUpdate(doc,bytes(saved),'disk')
  }
  async function flush(){
    clearTimeout(saveTimer)
    if(inflight)await inflight
    if(!dirty)return
    dirty=false
    const encoded=Y.encodeStateAsUpdate(doc)
    inflight=Promise.resolve().then(()=>api?.storage?api.storage.write(path,encoded):localStorage.setItem(key,to64(encoded)))
    try{await inflight;status('saved')}catch(e){dirty=true;status('failed');throw e}finally{inflight=null}
    if(dirty)await flush()
  }
  function persist(update,origin){
    if(origin==='disk')return
    dirty=true
    status('saving')
    clearTimeout(saveTimer)
    saveTimer=setTimeout(()=>flush().catch(()=>notify('Changes are not saved. Check space and reconnect.')),220)
  }
  // Keep a durable local replica even if the other device goes offline before
  // its own save arrives. The channel never echoes updates with origin "peer".
  doc.on('update',persist)
  if(settings?.enabled){
    wire=channel(doc,p=>api.coedit.send(p),peer=>status('peer',peer),notify,writer.slice(0,24))
    wire.hello()
  }
  let loading=false,retryTimer,backoff=10000
  async function catchUp(){
    if(loading||paused||!remote.length||(!legacy&&!settings?.enabled))return
    clearTimeout(retryTimer)
    loading=true
    status('loading')
    const unavailable=[]
    for(const file of remote){
      if(paused)break
      try{
        const update=await api.storage.read(file.path)
        if(!paused)Y.applyUpdate(doc,update,'disk')
      }catch{unavailable.push(file)}
    }
    remote=unavailable
    loading=false
    status('loaded')
    if(!paused&&remote.length){
      if(backoff===10000)notify('Some edits are offline. You can keep working.')
      retryTimer=setTimeout(catchUp,backoff)
      backoff=Math.min(backoff*2,120000)
    }
  }
  if(remote.length)setTimeout(catchUp,0)
  api?.on('checkpoint',flush)
  const finish=()=>flush().catch(()=>status('failed'))
  addEventListener('pagehide',finish)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)finish();else {wire?.hello();void catchUp()}})
  return {doc,view,viewStore,flush,legacy,catchUp,get waiting(){return !!remote.length&&!paused},get enabled(){return !!settings?.enabled}}
}
