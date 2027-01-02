import type { Installation } from "./fleet-apps";

// Only AMS constructs requests. A recipe defines the exact inputs, public
// destination, lifetime and output. A page cannot supply a URL or headers.
type Request = { key:string; url:string };
type Recipe = {
  label:string; disclosure:string; lifetime:number;
  request:(input:unknown)=>Request;
  decode:(data:unknown)=>unknown;
};
function invalid(): never { throw new Error("Invalid feed data."); }
function object(value:unknown): Record<string,unknown> {
  if(!value || typeof value!=="object" || Array.isArray(value))invalid();
  return value as Record<string,unknown>;
}
function number(value:unknown, min:number, max:number){
  if(typeof value!=="number" || !Number.isFinite(value) || value<min || value>max)invalid();
  return value;
}
const hourly = ["temperature_2m","weather_code","precipitation_probability"];
const daily = ["weather_code","temperature_2m_max","temperature_2m_min","precipitation_probability_max"];
const current = ["temperature_2m","weather_code","wind_speed_10m","relative_humidity_2m","apparent_temperature","is_day"];
function timestamp(value:unknown,day=false){
  if(typeof value!=="string" || !(day?/^\d{4}-\d\d-\d\d$/:/^\d{4}-\d\d-\d\dT\d\d:\d\d$/).test(value) ||
     !Number.isFinite(Date.parse(value)))invalid();
  return value;
}
function series(value:unknown,keys:string[],days=false){
  const row=object(value), times=row.time;
  if(!Array.isArray(times) || (days?times.length!==7:times.length<24 || times.length>175))invalid();
  const fields=keys.map(key=>{
    const column=row[key];
    if(!Array.isArray(column)||column.length!==times.length)invalid();
    return [key,column.map(n=>n===null&&key.startsWith("precipitation")?null:number(n,-150,550))];
  });
  return {time:times.map(t=>timestamp(t,days)),...Object.fromEntries(fields)};
}
const weather:Recipe={
  label:"Weather",
  disclosure:"Open-Meteo receives approximate coordinates for the places this app requests. Forecasts can refresh while the app is open. AMS never looks up your GPS location.",
  lifetime:60*60*1000,
  request(input){
    const data=object(input);
    const latitude=number(data.latitude,-90,90).toFixed(2);
    const longitude=number(data.longitude,-180,180).toFixed(2);
    return {key:latitude+","+longitude,url:"https://api.open-meteo.com/v1/forecast?latitude="+latitude+"&longitude="+longitude+
      "&timezone=auto&current="+current.join(",")+"&daily="+daily.join(",")+"&hourly="+hourly.join(",")+"&forecast_days=7"};
  },
  decode(input){
    const data=object(input),now=object(data.current),units=object(data.current_units);
    if(units.temperature_2m!=="°C" || units.wind_speed_10m!=="km/h")invalid();
    return {latitude:number(data.latitude,-90,90),longitude:number(data.longitude,-180,180),
      utc_offset_seconds:number(data.utc_offset_seconds,-43200,50400),
      current_units:{temperature_2m:"°C",wind_speed_10m:"km/h"},
      current:{time:timestamp(now.time),...Object.fromEntries(current.map(k=>[k,number(now[k],-150,550)]))},
      daily:series(data.daily,daily,true),hourly:series(data.hourly,hourly)};
  }
};
const exchangeRates:Recipe={
  label:"Currency rates",
  disclosure:"Frankfurter receives a request for the full ECB reference table. The amounts and currencies you choose stay in the app.",
  lifetime:6*60*60*1000,
  request(input){
    if(Object.keys(object(input)).length)invalid();
    return {key:"ECB",url:"https://api.frankfurter.dev/v2/rates?base=EUR&providers=ecb"};
  },
  decode(input){
    if(!Array.isArray(input)||!input.length||input.length>128)invalid();
    const rates:Record<string,number>={};
    let date="";
    for(const entry of input){
      const row=object(entry),quote=row.quote,day=timestamp(row.date,true);
      if(row.base!=="EUR"||typeof quote!=="string"||!/^[A-Z]{3}$/.test(quote)||
         quote in rates||(date&&date!==day)||new Date(day).toISOString().slice(0,10)!==day)invalid();
      if(quote==="EUR"&&row.rate!==1)invalid();
      rates[quote]=number(row.rate,1e-9,1e9);
      date=day;
    }
    if(!Object.keys(rates).some(key=>key!=="EUR"))invalid();
    return {date,rates:{EUR:1,...rates}};
  }
};
export const recipes:ReadonlyMap<string,Recipe>=new Map([["weather",weather],["exchange-rates",exchangeRates]]);
export function feedScope(record:Installation,fleet:string|null|undefined,device:string|null|undefined){
  return JSON.stringify([fleet??"",device,record.app.id,record.instance??"",record.source,record.receivedFrom??""]);
}
export type Permission="ask"|"allow"|"off";
function preference(scope:string,id:string){return "ams.feeds.v1/"+scope+"/"+id;}
export function permission(scope:string,id:string):Permission {
  try{
    const state=localStorage.getItem(preference(scope,id));
    return state==="allow"||state==="off"?state:"ask";
  }catch{return "off";}
}
export function setPermission(scope:string,id:string,state:Permission){
  if(state==="ask")localStorage.removeItem(preference(scope,id));
  else localStorage.setItem(preference(scope,id),state);
  if (typeof window!=="undefined") window.dispatchEvent(new Event("ams-feed-permission"));
}
async function json(url:string){
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),15000);
  try{
    const response=await fetch(url,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:abort.signal,cache:"no-store"});
    if(!response.ok||!response.body||!/^application\/json\b/i.test(response.headers.get("content-type")??""))invalid();
    const reader=response.body.getReader();
    let raw="",total=0;
    const decoder=new TextDecoder();
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if((total+=value.byteLength)>65536){await reader.cancel();invalid();}
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  }finally{clearTimeout(timer);}
}
export type FeedPrompt={id:string;scope:string;label:string;disclosure:string;answer:(state:Permission)=>void};
type History={since:number;count:number;cache:Map<string,{at:number;value:unknown}>};
const histories=new Map<string,History>();
// Keep throttling across iframe reloads. Never share one app's cache with another.
function historyFor(scope:string){
  let state=histories.get(scope);
  if(!state){
    if(histories.size>=64)histories.delete(histories.keys().next().value!);
    state={since:Date.now(),count:0,cache:new Map()};
    histories.set(scope,state);
  }
  return state;
}
export function feedReader(scope:string,active:()=>boolean,ask:(prompt:FeedPrompt)=>void){
  let waiting=false;
  const running=new Map<string,Promise<unknown>>();
  return async (id:unknown,input:unknown,interactive=false)=>{
    const provider=typeof id==="string"?recipes.get(id):undefined;
    if(!provider||typeof id!=="string"||!active())throw Error("Feed unavailable.");
    const request=provider.request(input),key=id+"/"+request.key;
    let state=permission(scope,id);
    if(state==="ask"&&interactive&&!waiting){
      waiting=true;
      try{
        const decision=await new Promise<Permission>(answer=>ask({id,scope,label:provider.label,disclosure:provider.disclosure,answer}));
        if(active()&&decision!=="ask"&&permission(scope,id)==="ask")setPermission(scope,id,decision);
        state=permission(scope,id);
      }finally{waiting=false;}
    }
    const allowed=()=>active()&&permission(scope,id)==="allow";
    if(state!=="allow"||!allowed())throw Error(state==="off"?"Feed off. Enable it in App settings.":"Feed needs approval.");
    const history=historyFor(scope),cached=history.cache.get(key),now=Date.now();
    if(cached && now>=cached.at && now-cached.at<provider.lifetime)return cached.value;
    let work=running.get(key);
    if(!work){
      if(now-history.since>=3600000){history.since=now;history.count=0;}
      if(running.size>=4||history.count>=32)throw Error("Feed busy. Try later.");
      history.count++;
      work=json(request.url).then(raw=>provider.decode(raw)).catch(()=>{throw Error("Feed unavailable. Try later.");})
        .finally(()=>running.delete(key));
      running.set(key,work);
    }
    const value=await work;
    if(!allowed())throw Error("Feed unavailable.");
    if(history.cache.size>=24)history.cache.delete(history.cache.keys().next().value!);
    history.cache.set(key,{at:Date.now(),value});
    return value;
  };
}
