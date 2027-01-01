import test from 'node:test'
import assert from 'node:assert/strict'
import {captureItem,navigation} from '../examples/co-editing/ui.js'
import {channel,Y,openWorkspace} from '../examples/co-editing/live.js'
import {linkItem,model,mapValue,plainText} from '../examples/co-editing/model.js'
test('guest confirmation is bound to the selection at prompt time, even with Follow',()=>{
 const mine=new Y.Doc()
 const privateData=mine.getMap('content')
 privateData.set('one','Public agenda')
 privateData.set('two','Private next appointment')
 let selection='one'
 const shot=captureItem(doc=>{
   const title=privateData.get(selection)
   doc.getMap('event').set('title',title)
   return title
 })
 selection='two'
 privateData.set('one','Private edit after the prompt')
 const guest=new Y.Doc()
 Y.applyUpdate(guest,Y.encodeStateAsUpdate(shot.doc))
 assert.equal(shot.label,'Public agenda')
 assert.equal(guest.getMap('event').get('title'),'Public agenda')
 assert.equal(guest.getMap('content').size,0)
 assert.equal(captureItem(()=>{}),undefined)
 assert.equal(captureItem(undefined),undefined)
})
test('a live item accepts only selected fields and stops on deletion or invalid data',async()=>{
 const mine=new Y.Doc(), room=new Y.Doc()
 const item=mine.getMap('private'),shared=room.getMap('item')
 item.set('name','Review');item.set('secret','Personal')
 shared.set('name','Review')
 const link=()=>linkItem('Review',mine,room,{exists:()=>item.has('name'),fields:[
   [mapValue(item,'name'),mapValue(shared,'name'),plainText(20)]
 ]})
 let ended=0
 const stop=link().connect(()=>ended++)
 shared.set('name','Friday')
 shared.set('secret','Replace')
 assert.equal(item.get('name'),'Friday')
 assert.equal(item.get('secret'),'Personal')
 item.set('name','Monday')
 assert.equal(shared.get('name'),'Monday')
 shared.set('name',{bad:true})
 await Promise.resolve()
 assert.equal(item.get('name'),'Monday')
 assert.equal(ended,1)
 stop()
 shared.set('name','After room')
 assert.equal(item.get('name'),'Monday')
 const pending=link()
 item.set('name','New title')
 assert.throws(()=>pending.connect(()=>{}),/Changed item/)
 link().connect(()=>ended++)
 item.delete('name')
 await Promise.resolve()
 assert.equal(ended,2)
})
test('shared model batches edits, preserves emoji, and detaches on audience change',()=>{
 const doc=new Y.Doc(), state=model(doc), title=state.text('title')
 let calls=0
 state.watch(()=>calls++)
 state.change(()=>{
   state.map('flags').set('star',true)
   title.write('🌊 draft A 🌱')
   state.list('items').push(['a','b'])
 })
 assert.equal(calls,1)
 title.write('🌞 draft B 🌸')
 assert.equal(title.read(),'🌞 draft B 🌸')
 assert.equal(calls,2)
 state.close()
 title.write('test')
 assert.equal(calls,2)
})
test('independent changes to a common text merge when replicas exchange updates in either order',()=>{
 const docs=[new Y.Doc(),new Y.Doc()]
 const titles=docs.map(doc=>model(doc).text('title'))
 titles[0].write('Report')
 Y.applyUpdate(docs[1],Y.encodeStateAsUpdate(docs[0]))
 titles[0].write('Weekly Report')
 titles[1].write('Report #4')
 const changes=docs.map(doc=>Y.encodeStateAsUpdate(doc))
 for(const i of [0,1]){
   Y.applyUpdate(docs[i],changes[1-i])
   Y.applyUpdate(docs[i],changes[1-i])
   assert.equal(titles[i].read(),'Weekly Report #4')
 }
})
test('independent view survives resume and follow without changing shared navigation',()=>{
 const doc=new Y.Doc(),shared=doc.getMap('navigation')
 let save,current
 const open=()=>navigation(doc,{page:0},save,v=>save=v,v=>current=v)
 const view=open()
 shared.set('location',{page:1})
 view.toggle();view.go({page:2})
 shared.set('location',{page:3})
 assert.deepEqual(current,{page:2})
 view.toggle();assert.deepEqual(current,{page:3})
 view.toggle();view.close()
 const restored=open();restored.paint()
 assert.deepEqual(current,{page:2})
 assert.deepEqual(shared.get('location'),{page:3})
})
test('offline concurrent edits converge after reconnect with chunked updates',async()=>{
 const docs=[new Y.Doc(),new Y.Doc()]
 const errors=[]
 const wires=docs.map((d,i)=>channel(d,p=>{assert.ok(p.length<3800);wires[1-i].receive(p)},()=>{},e=>errors.push(e)))
 try{
  docs[0].getText('n').insert(0,'a'.repeat(5000))
  docs[1].getText('n').insert(0,'b')
  wires.forEach(w=>w.hello())
  await new Promise(r=>setTimeout(r,750))
  assert.deepEqual(errors,[])
  assert.equal(docs[0].getText('n').length,5001)
  assert.equal(docs[0].getText('n').toString(),docs[1].getText('n').toString())
 }finally{wires.forEach(w=>w.close())}
})
test('an uncached fleet save arrives after the app opens and merges with local input',async t=>{
 const old=['window','document','addEventListener'].map(k=>[k,globalThis[k]])
 t.after(()=>{for(const [k,v] of old)if(v===undefined)delete globalThis[k];else globalThis[k]=v})
 const remote=new Y.Doc(),handlers={}
 remote.getMap('items').set('phone',1)
 let complete
 const pending=new Promise(resolve=>{complete=resolve})
 const storage={
   list:async()=>[{path:'work/phone.yjs',cached:false}],
   read:async()=>pending,write:async()=>{}
 }
 globalThis.window={ams:{storage,on:(k,fn)=>handlers[k]=fn,
   coedit:{start:()=>handlers.coedit({writer:'desktop',enabled:true}),send:()=>{}}}}
 globalThis.addEventListener=()=>{}
 globalThis.document={addEventListener(){}}
 const result=await openWorkspace('test',()=>{},()=>{})
 t.after(()=>handlers.coedit({enabled:false}))
 const rows=result.doc.getMap('items')
 assert.equal(rows.size,0)
 rows.set('desk',1)
 complete(Y.encodeStateAsUpdate(remote))
 await new Promise(r=>setTimeout(r,40))
 assert.equal(rows.size,2)
 await handlers.checkpoint()
})
test('one offline writer does not prevent opening cached work or authorize overwriting unreadable local data',async t=>{
 const old=['window','document','addEventListener'].map(k=>[k,globalThis[k]])
 t.after(()=>{for(const [k,v] of old)if(v===undefined)delete globalThis[k];else globalThis[k]=v})
 const doc=new Y.Doc(),handlers={},writes=[],notices=[]
 doc.getText('note').insert(0,'saved')
 const local='work/desktop.yjs'
 const storage={
   list:async()=>[{path:'work/phone.yjs'},{path:local}],
   read:async path=>{if(path!==local)throw Error('unavailable');return Y.encodeStateAsUpdate(doc)},
   write:async path=>writes.push(path)
 }
 globalThis.window={ams:{storage,on:(k,fn)=>handlers[k]=fn,
   coedit:{start:()=>handlers.coedit({writer:'desktop',enabled:false})}}}
 globalThis.addEventListener=()=>{}
 globalThis.document={addEventListener(){}}
 const open=()=>openWorkspace('test',message=>notices.push(message),()=>{})
 const workspace=await open()
 assert.equal(workspace.doc.getText('note').toString(),'saved')
 assert.equal(notices.length,1)
 workspace.doc.getText('note').insert(5,' here')
 await handlers.checkpoint()
 assert.deepEqual(writes,[local])
 storage.read=async()=>{throw Error('damaged')}
 await assert.rejects(open(),/could not be read/)
 assert.deepEqual(writes,[local])
})
