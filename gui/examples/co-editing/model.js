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
