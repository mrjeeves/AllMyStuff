import type { Fleet, Direction, ShareRow } from "./sharing-overview";

// Window navigation carries identities only. Resolve them again against the
// live directory before focusing a row. Never serialize grants or drafts.
export type ShareTarget = {
  peer?: string;
  fleet?: string;
  partner?: string;
  source?: string;
  direction?: Direction;
  grant?: string;
  choice?: string;
};
const prefix = "share-focus:";
export const shareKey = (target:ShareTarget) => prefix + JSON.stringify(target);

export function readShareKey(key?:string): ShareTarget | undefined {
  if (!key) return;
  if (key.startsWith("share-fleet:")) return {fleet:key.slice("share-fleet:".length)};
  if (key.startsWith('["share",')) {
    try {
      const [kind,partner,side,grant]=JSON.parse(key);
      if (kind==="share" && typeof partner==="string" && partner && typeof grant==="string" && grant &&
          (side==="By you" || side==="With you")) return {partner,grant,direction:side==="With you" ? "inc" : "out"};
    } catch { return; }
  }
  if (!key.startsWith(prefix)) return;
  try {
    const value = JSON.parse(key.slice(prefix.length));
    if (!value || typeof value!=="object" || !(value.peer || value.fleet || value.partner) ||
      Object.values(value).some(v=>typeof v!=="string") ||
      (value.direction && !["out","inc"].includes(value.direction))) return;
    return value;
  } catch { return; }
}

export function matchesResource(target: ShareTarget, row: Pick<ShareRow,"source"|"item"|"direction">) {
  if (target.direction !== row.direction || (target.source && row.source !== target.source)) return false;
  if (target.grant) return row.item.rows.some(r=>r.grant.id===target.grant);
  if (target.choice==="console") return row.item.kind==="remote";
  if (target.choice==="terminal") return row.item.kind==="terminal";
  return !!target.choice && row.item.rows.some(r=>r.grant.capability?.replace(/^[^:]+:/,"")===target.choice);
}

export function resolveShare(fleets: Fleet[], target: ShareTarget) {
  // A stale key must never select a similarly named fleet or a different
  // recipient with an identical permission.
  const candidates = fleets.filter(c =>
    (!target.fleet || c.id===target.fleet) &&
    (!target.peer || c.members.has(target.peer) || c.link?.remote.anchor===target.peer ||
      Object.values(c.management ?? {}).some(l=>l.contact.peer===target.peer)) &&
    (!target.partner || c.partners.some(p=>p.id===target.partner)));
  if (candidates.length===1) return candidates[0];
  if (!target.grant || !target.direction) return;
  const rows = candidates.filter(c=>
    (target.direction==="inc" ? c.incoming : c.outgoing).some(g=>g.items.some(item=>
      matchesResource(target,{source:g.source,item,direction:target.direction!}))));
  return rows.length===1 ? rows[0] : undefined;
}
