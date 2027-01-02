// Apps describe a bounded view. Only the Home renderer owns markup, styles,
// navigation and controls. Drop extra fields before anything reaches storage.
type Day = { date:string; summary:string; low:number; high:number; code:number };
type Team = { name:string; score:number };
export type Card =
  | { kind:"calendar"; dates:string[] }
  | { kind:"clock"; zones:string[] }
  | { kind:"weather"; place:string; at:number; now:number; summary:string; code:number; fahrenheit:boolean; days:Day[] }
  | { kind:"score"; teams:[Team,Team]; period:number };
export type CardPreview = { card:Card; channel?:string; at:number };
const label=(v:unknown, max=40):v is string => typeof v==="string" && !!v.trim() && v.length<=max &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v);
function day(v:unknown):v is string {
  return typeof v==="string" && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0,10)===v;
}
function zone(v:unknown):v is string {
  if(!label(v,64))return false;
  try { new Intl.DateTimeFormat("en",{timeZone:v});return true; } catch {return false;}
}
const integer=(v:unknown,max:number):v is number => typeof v==="number" && Number.isInteger(v) && v>=0 && v<=max;
const temp=(v:unknown):v is number => typeof v==="number" && Number.isFinite(v) && Math.abs(v)<=120;
function team(value:unknown):Team|undefined {
  const t=value as Partial<Team>|null;
  if(label(t?.name) && integer(t?.score,999))return {name:t.name,score:t.score};
  return undefined;
}
export function readCard(input: unknown):Card|undefined {
  if(!input || typeof input!=="object")return;
  const v=input as Record<string,unknown>;
  switch(v.kind){
    case "calendar":
      if(Array.isArray(v.dates) && v.dates.length<=100 && [...v.dates].every(day))
        return {kind:v.kind,dates:[...new Set(v.dates)]};
      break;
    case "clock":
      if(Array.isArray(v.zones) && v.zones.length<=12 && [...v.zones].every(zone))
        return {kind:v.kind,zones:[...new Set(v.zones)]};
      break;
    case "weather": {
      if(!label(v.place,50) || !integer(v.at,8640000000000000) || !temp(v.now) ||
        !integer(v.code,99) || !label(v.summary) || typeof v.fahrenheit!=="boolean" ||
        !Array.isArray(v.days) || v.days.length<1 || v.days.length>7)return;
      const days:Day[]=[];
      for(const item of v.days){
        if(!day(item?.date)||!label(item.summary)||!temp(item.low)||!temp(item.high) ||
          item.low>item.high||!integer(item.code,99))return;
        const {date,summary,low,high,code}=item;
        days.push({date,summary,low,high,code});
      }
      return {kind:v.kind,place:v.place,at:v.at,now:v.now,summary:v.summary,
        code:v.code,fahrenheit:v.fahrenheit,days};
    }
    case "score": {
      if(!integer(v.period,99) || !v.period || !Array.isArray(v.teams) || v.teams.length!==2)return;
      const left=team(v.teams[0]),right=team(v.teams[1]);
      if(left && right)return {kind:v.kind,teams:[left,right],period:v.period};
    }
  }
  return undefined;
}

export function calendarGrid(today:Date,offset:number){
  const first=new Date(today.getFullYear(),today.getMonth()+offset,1,12);
  const n=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
  const prefix=first.getFullYear()+"-"+String(first.getMonth()+1).padStart(2,"0")+"-";
  return {first,days:Array.from({length:n},(_,i)=>prefix+String(i+1).padStart(2,"0"))};
}
export const formatTemp=(c:number,f:boolean)=>Math.round(f ? c*1.8+32 : c)+"°";
