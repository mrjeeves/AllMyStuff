// This module is built for the opaque frame only. Never deserialize an
// application database or execute a database upgrade in the AMS window.
import * as api from "fake-indexeddb";

const root="__ams_db__/";
const filename=name=>root+Array.from(new TextEncoder().encode(name),b=>b.toString(16).padStart(2,"0")).join("")+"x";
const types=[Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,
  BigInt64Array,BigUint64Array,Float32Array,Float64Array,DataView];

// A reference table keeps shared objects and cycles. Binary values follow
// the table as raw bytes so a Blob never becomes a large JSON array.
function encode(data){
  const nodes=[],refs=new Map(),parts=[];
  let offset=0;
  function ref(value){
    if(refs.has(value))return refs.get(value);
    const id=nodes.length;
    nodes.push(null);
    refs.set(value,id);
    let item;
    if(value===undefined)item=["undefined"];
    else if(typeof value==="bigint")item=["big",String(value)];
    else if(typeof value==="number" && !Number.isFinite(value))item=["num",String(value)];
    else if(value===null || typeof value!=="object")item=["p",value];
    else if(value instanceof Date)item=["date",value.getTime()];
    else if(value instanceof RegExp)item=["regex",value.source,value.flags];
    else if(value instanceof Map)item=["map",Array.from(value,([k,v])=>[ref(k),ref(v)])];
    else if(value instanceof Set)item=["set",Array.from(value,ref)];
    else if(ArrayBuffer.isView(value))item=["view",types.indexOf(value.constructor),ref(value.buffer),value.byteOffset,value.byteLength];
    else if(value instanceof Blob || value instanceof ArrayBuffer){
      const size=value instanceof Blob ? value.size : value.byteLength;
      item=[value instanceof File ? "file" : value instanceof Blob ? "blob":"bytes",offset,size,value.type,value.name,value.lastModified];
      parts.push(value);offset+=size;
    } else if(Array.isArray(value))item=["array",value.map(ref)];
    else if(Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null)
      item=["object",Object.entries(value).map(([k,v])=>[k,ref(v)])];
    else throw Error("Unsupported saved object");
    nodes[id]=item;
    return id;
  }
  ref(data);
  const header=new Blob([JSON.stringify(nodes)]);
  return new Blob(["AMSDB1"+String(header.size).padStart(12,"0"),header,...parts]);
}
async function decode(blob){
  const header=await blob.slice(0,18).text();
  if(!/^AMSDB1\d{12}$/.test(header))throw Error("Bad database");
  const start=18+Number(header.slice(6));
  const nodes=JSON.parse(await blob.slice(18,start).text()),values=[];
  for(const [type,a,b,c,d,e] of nodes){
    let v;
    switch(type){
      case "undefined":break;
      case "p":v=a;break;
      case "big":v=BigInt(a);break;
      case "num":v=Number(a);break;
      case "date":v=new Date(a);break;
      case "regex":v=new RegExp(a,b);break;
      case "map":v=new Map();break;
      case "set":v=new Set();break;
      case "array":v=[];break;
      case "object":v={};break;
      case "view":break;
      case "file":case "blob":case "bytes":{
        const data=blob.slice(start+a,start+a+b,c);
        if(data.size!==b)throw Error("Incomplete database");
        v=type==="bytes" ? await data.arrayBuffer() : type==="file" ? new File([data],d,{type:c,lastModified:e}) : data;
        break;
      }
      default:throw Error("Unknown database format");
    }
    values.push(v);
  }
  nodes.forEach(([type,a,b,c,d],i)=>{
    if(type==="view"){
      if(!Number.isInteger(a)||!types[a])throw Error("Unknown array type");
      values[i]=new types[a](values[b],c,d/(types[a].BYTES_PER_ELEMENT||1));
    }
  });
  nodes.forEach(([type,items],i)=>{
    const v=values[i];
    if(type==="set")for(const n of items)v.add(values[n]);
    if(type==="map")for(const [k,n] of items)v.set(values[k],values[n]);
    if(type==="array")for(const n of items)v.push(n===null ? undefined : values[n]);
    if(type==="object")for(const [k,n] of items)Object.defineProperty(v,k,{value:values[n],writable:true,enumerable:true,configurable:true});
  });
  return values[0];
}

// These hooks depend on the pinned fake-indexeddb version. It supplies the
// request, cursor, index, upgrade and rollback semantics within each frame.
export function install(storage){
  const factory=api.indexedDB;
  for(const [key,value] of Object.entries(api))if(key.startsWith("IDB") || key==="indexedDB")
    Object.defineProperty(window,key,{value,configurable:true});
  const open=factory.open.bind(factory),remove=factory.deleteDatabase.bind(factory);
  const loaded=new Map(),restoring=new Set();
  const transaction=api.IDBDatabase.prototype.transaction;
  const writing=Symbol();
  api.IDBDatabase.prototype.transaction=function(...args){
    const tx=transaction.apply(this,args);
    // Transactions writing different stores still commit one database image.
    if(tx.mode==="readwrite")tx._scope.add(writing);
    return tx;
  };
  const start=api.IDBTransaction.prototype._start;
  api.IDBTransaction.prototype._start=function(){
    if(this.mode==="readonly" || this._requests.length || this._state==="finished" || restoring.has(this.db.name))
      return start.call(this);
    this._started=true;
    this._state="committing";
    const raw=this.db._rawDatabase;
    const persist=async()=>{
      const stores=Array.from(raw.rawObjectStores.values(),s=>({
        name:s.name,keyPath:s.keyPath,autoIncrement:s.autoIncrement,next:s.keyGenerator?.num,
        indexes:Array.from(s.rawIndexes.values(),i=>({name:i.name,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry})),
        rows:Array.from(s.records.values(),r=>[r.key,r.value])
      }));
      await storage.write(filename(raw.name),encode({version:raw.version,stores}));
    };
    persist().then(()=>start.call(this),e=>this._abort(/quota|limit/i.test(String(e))?"QuotaExceededError":"UnknownError"));
  };
  async function restore(name){
    const path=filename(name);
    if(!await storage.stat(path))return;
    const image=await decode(await storage.blob(path));
    restoring.add(name);
    try{
      await new Promise((resolve,reject)=>{
        const req=open(name,image.version);
        req.onupgradeneeded=()=>{
          for(const def of image.stores){
            const store=req.result.createObjectStore(def.name,{keyPath:def.keyPath,autoIncrement:def.autoIncrement});
            for(const index of def.indexes)store.createIndex(index.name,index.keyPath,index);
            for(const [k,v] of def.rows)def.keyPath===null ? store.put(v,k) : store.put(v);
          }
        };
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          for(const def of image.stores){
            const store=req.result._rawDatabase.rawObjectStores.get(def.name);
            if(store.keyGenerator)store.keyGenerator.num=def.next;
          }
          req.result.close();
          resolve();
        };
      });
    }finally{restoring.delete(name);}
  }
  function request(name,version,deleting){
    name=String(name);
    const outer=new api.IDBOpenDBRequest();
    const fail=()=>{
      outer.readyState="done";
      outer.error=new DOMException("Cannot open this saved database. Check available storage and cached files.","UnknownError");
      outer.dispatchEvent(new api.IDBVersionChangeEvent("error"));
    };
    if(!loaded.has(name))loaded.set(name,restore(name).catch(e=>{loaded.delete(name);throw e;}));
    loaded.get(name).then(()=>{
      const inner=deleting ? remove(name) : open(name,version);
      inner.dispatchEvent=event=>{
        outer.transaction=inner.transaction;
        outer.readyState=inner.readyState;
        if(inner.readyState==="done"){outer.result=inner.result;outer.error=inner.error;}
        if(deleting && event.type==="success"){
          loaded.set(name,storage.remove(filename(name)).then(()=>outer.dispatchEvent(event),fail));
          return true;
        }
        return outer.dispatchEvent(event);
      };
    }).catch(fail);
    return outer;
  }
  factory.open=(name,version)=>{
    if(version!==undefined && (!Number.isSafeInteger(version)||version<1))throw TypeError("Invalid version");
    return request(name,version,false);
  };
  factory.deleteDatabase=name=>request(name,undefined,true);
  factory.databases=async()=>{
    const rows=(await storage.list()).filter(f=>f.path.startsWith(root));
    return Promise.all(rows.map(async f=>{
      const name=new TextDecoder().decode(Uint8Array.from(f.path.slice(root.length,-1).match(/../g)??[],x=>parseInt(x,16)));
      const {version}=await decode(await storage.blob(f.path));
      return {name,version};
    }));
  };
}
