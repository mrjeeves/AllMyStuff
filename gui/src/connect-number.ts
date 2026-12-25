// Formatting only. Native and browser both derive this identifier in
// allmystuff-cec-protocol. Never use these nine digits as authorization.
export function formatConnectNumber(raw: string) {
  return raw.replace(/(\d{3})(?=\d)/g, "$1 ");
}

export function connectDigits(text: string) {
  if (text.startsWith("ams:phone:")) throw Error("That’s a private phone invitation. Scan the Connect Number QR from Support or Sharing.");
  const digits = /^ams:\/\/connect\/(\d{9})$/.exec(text)?.[1];
  if (!digits) throw Error("Scan an AMS Connect Number.");
  return digits;
}

// Pasting a separated number is fine. Don't truncate a longer ID into
// somebody else's nine-digit number, or interpret a room link as a device.
export function connectInput(raw: string) {
  return /^[0-9\s-]*$/.test(raw) ? raw.replace(/\D/g, "") : "";
}

export function connectNumberHint(digits: string, yours = "") {
  if (digits.length > 9) return "A Connect Number has nine digits.";
  if (digits && digits === yours) return "That’s your Connect Number. Enter theirs instead.";
  return "";
}

export function editConnectNumber(input: HTMLInputElement) {
  const before = input.value.slice(0, input.selectionStart ?? input.value.length);
  const digits = connectInput(input.value);
  const position = formatConnectNumber(connectInput(before)).length;
  input.value = formatConnectNumber(digits);
  input.setSelectionRange(position, position);
  return digits;
}
