// Describe one explicitly chosen item in two different Y.Docs. The room gets
// its own IDs and history. Only selected public values cross this boundary.
// A counterpart cannot add a field, choose a fleet key, or delete the source.
export function linkItem(label,source,room,{exists,fields}){
  const original=fields.map(([a])=>JSON.stringify(a.read()))
  return {label,connect(ended){
    if(!exists()||fields.some(([a],i)=>JSON.stringify(a.read())!==original[i]))throw Error('Changed item')
    let alive=true
    const origin={}
    const stops=[]
    function stop(){
      alive=false
      for(const off of stops.splice(0))off()
    }
    function cancel(){
      stop()
      queueMicrotask(ended)
    }
    function mirror(from,to,index){
      let before=fields.map(pair=>JSON.stringify(pair[index].read()))
      function update(tx){
        if(!alive)return
        try{
          if(!exists())return cancel()
          const changes=[]
          for(let i=0;i<fields.length;i++){
            const pair=fields[i],value=pair[index].read(),key=JSON.stringify(value)
            if(key===before[i])continue
            before[i]=key
            if(tx.origin===origin)continue
            if(!pair[2](value))return cancel()
            changes.push(()=>pair[1-index].write(value))
          }
          if(changes.length)to.transact(()=>changes.forEach(change=>change()),origin)
        }catch{cancel()}
      }
      from.on('afterTransaction',update)
      stops.push(()=>from.off('afterTransaction',update))
    }
    mirror(source,room,0)
    mirror(room,source,1)
    return stop
  }}
}
export const mapValue=(map,key)=>({
  read:()=>map.get(key),
  write:value=>value===undefined?map.delete(key):map.set(key,structuredClone(value))
})
export const plainText=limit=>value=>typeof value==='string'&&value.length<=limit

// One model per mounted workspace. The shell disposes subscriptions whenever
// the user changes audience. Complex editors can use the Y.Doc directly.
export function model(doc){
  const stops=new Set()
  function watch(handler){
    const update=transaction=>{
      if(transaction.changed.size)handler({local:transaction.local})
    }
    doc.on('afterTransaction',update)
    function stop(){doc.off('afterTransaction',update);stops.delete(stop)}
    stops.add(stop)
    return stop
  }
  function text(key){
    const field=doc.getText(key)
    return {
      read:()=>field.toString(),
      write(value){
        if(typeof value!=='string')throw TypeError('Expected text')
        const prior=field.toString()
        if(prior===value)return
        let start=0,end=0
        const n=Math.min(prior.length,value.length)
        while(start<n && prior[start]===value[start])start++
        // Both strings count UTF-16 offsets. Never split a surrogate pair.
        if(start && /[\uD800-\uDBFF]/.test(prior[start-1]))start--
        while(end<n-start && prior.at(-1-end)===value.at(-1-end))end++
        if(end && /[\uDC00-\uDFFF]/.test(prior.at(-end)))end--
        doc.transact(()=>{
          if(prior.length>start+end)field.delete(start,prior.length-start-end)
          if(value.length>start+end)field.insert(start,value.slice(start,value.length-end))
        })
      }
    }
  }
  return Object.freeze({
    map:key=>doc.getMap(key),list:key=>doc.getArray(key),text,
    change:fn=>doc.transact(fn),watch,
    close(){for(const stop of stops)stop()}
  })
}
