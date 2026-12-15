// Keep the invitation readable by older clients and deliver it through the
// same signed, queued Chat message as any other alert. A room ID grants no access.
const prefix = "Join my call\n";
const invitation = /^Join my call\n(room:([a-z2-7]{52}):[a-z0-9]{1,8})$/;

export function callInvite(room: string) {
  return prefix + room;
}

export function invitedRoom(line: {
  text: string; author: string; deleted?: boolean; attachment?: unknown; card?: unknown;
}) {
  if (line.deleted || line.attachment || line.card || !line.text.startsWith(prefix)) return;
  const match = invitation.exec(line.text);
  // No third-party destinations, pasted links or generic actions.
  return match && match[2] === line.author ? match[1] : undefined;
}

export function callPreview(text: string) {
  return invitation.test(text) ? "Call invitation" : text;
}

export function shouldInvite(room: { id: string; owner?: string; access?: string } | undefined,
  me: string, present: string[], joined: boolean) {
  if (!room) return true;
  return !joined && !present.length && room.owner === me &&
    room.access === "invite" && room.id.startsWith("room:" + me + ":");
}
