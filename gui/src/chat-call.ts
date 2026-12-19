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

// The old directory was local to each webview profile. Clear only its
// keys, including browser identities that aren't currently selected.
export function retireSavedRooms(storage?: Storage) {
  const legacy = "allmystuff.rooms.v1";
  try {
    const store = storage ?? localStorage;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key && (key === legacy || key.startsWith(legacy + "."))) store.removeItem(key);
    }
  } catch {
    // Storage may be disabled. Calls never read or recreate this directory.
  }
}
