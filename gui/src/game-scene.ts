export type Audience = "room" | "team" | "nearby";
type Point = [number, number, number];
type Place = { team?:string; position?:Point };
export type Scene = Place & { radius?:number; players:Map<string,Place> };

function place(value:unknown):Place {
  if (!value || typeof value!=="object") throw Error("Expected a player position or team.");
  const {team,position}=value as Place;
  if (team!==undefined && (typeof team!=="string" || !team.trim() || team.length>48))
    throw Error("Give the team a short name.");
  if (position!==undefined && (!Array.isArray(position) || position.length!==3 || !position.every(Number.isFinite)))
    throw Error("Use three finite coordinates.");
  return {team,position};
}

// Each client already knows the positions in its own world. Keep the
// coordinates and team roster local. Missing or stale data fails closed.
export function readScene(value:unknown, peers:string[]):Scene|undefined {
  if (value===null) return;
  const local=place(value);
  const {radius,players}=value as {radius?:number; players:unknown[]};
  if (radius!==undefined && (!Number.isFinite(radius) || radius<=0 || !local.position))
    throw Error("Provide your position and a positive voice radius.");
  if (!Array.isArray(players) || players.length>peers.length) throw Error("Use the current player list.");
  const result=new Map<string,Place>();
  for (const player of players) {
    const id=(player as {id?:string})?.id;
    if (!id || !peers.includes(id) || result.has(id)) throw Error("Check the room player IDs.");
    result.set(id,place(player));
  }
  return {...local,radius,players:result};
}

export function level(scene:Scene|undefined, audience:Audience, id:string) {
  if (audience==="room") return 1;
  const other=scene?.players.get(id);
  if (!scene || !other) return 0;
  if (audience==="team") return scene.team && scene.team===other.team ? 1 : 0;
  if (!scene.position || !scene.radius || !other.position) return 0;
  const [x,y,z]=other.position;
  const distance=Math.hypot(x-scene.position[0],y-scene.position[1],z-scene.position[2]);
  return Math.max(0,1-distance/scene.radius);
}
