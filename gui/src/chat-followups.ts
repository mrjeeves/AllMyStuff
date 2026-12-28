import type { ChatLine } from "./chat";

// These are ordinary signed replies. Earlier clients can still read the
// caption, download each file and see corrections. No new wire format.
export const updatePrefix = "Update · ";
export const markOld = "Marked this as outdated.";
export const markCurrent = "Marked this as current.";

export function fileCaption(index:number,total:number,name:string) {
  return "📎 "+index+"/"+total+" · "+name;
}

export function continuation(line:ChatLine) {
  if (!line.attachment || !line.reply || line.withdrawn) return;
  const match=/^📎 ([1-9]\d{0,5})\/([1-9]\d{0,5}) · /.exec(line.text);
  if (!match) return;
  const index=Number(match[1]),total=Number(match[2]);
  if (index>1 && index<=total && line.text===fileCaption(index,total,line.attachment.name))
    return {root:line.reply,index,total};
  return undefined;
}

export function fileGroups(lines:ChatLine[]) {
  const byId=new Map(lines.map(line=>[line.id,line]));
  const parts=new Map<string,Map<number,ChatLine>>();
  const counts=new Map<string,number>();
  const hidden=new Set<string>();
  for (const line of lines) {
    const part=continuation(line);
    if (!part || line.deleted || line.removed) continue;
    const root=byId.get(part.root);
    if (!root?.attachment || root.author!==line.author || root.thread!==line.thread ||
        root.deleted || root.removed || root.withdrawn || continuation(root) ||
        (counts.has(root.id) && counts.get(root.id)!==part.total)) continue;
    const group=parts.get(root.id) ?? new Map([[1,root]]);
    if (group.has(part.index)) continue;
    group.set(part.index,line);
    counts.set(root.id,part.total);
    parts.set(root.id,group);
    hidden.add(line.id);
  }
  const groups=new Map([...parts].map(([id,group])=>[id,[...group].sort(([i],[j])=>i-j).map(([,m])=>m)]));
  return {groups,counts,hidden};
}

export function followups(original:ChatLine, replies:ChatLine[]) {
  let outdated=false,updateId:string|undefined;
  for(const line of replies) {
    if (line.reply!==original.id || original.id===line.id || original.thread!==line.thread ||
        line.deleted || line.withdrawn || line.removed || line.card) continue;
    if(line.text.startsWith(updatePrefix) && line.text.length>updatePrefix.length) updateId=line.id;
    if(line.author===original.author && !line.attachment) {
      if(line.text===markOld)outdated=true;
      if(line.text===markCurrent)outdated=false;
    }
  }
  return {outdated,updateId};
}
