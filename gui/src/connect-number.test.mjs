import test from "node:test";
import assert from "node:assert/strict";
import { connectDigits, connectInput, connectNumberHint, editConnectNumber, formatConnectNumber } from "./connect-number.ts";

test("Support, fleet and manager connection fields keep the same nine digits",()=>{
  for (const input of ["001002003","001 002 003","001-002-003"]) {
    assert.equal(connectInput(input),"001002003");
    assert.equal(formatConnectNumber(connectInput(input)),"001 002 003");
  }
  assert.equal(connectDigits("ams://connect/001002003"),"001002003");
  assert.equal(formatConnectNumber("0010"),"001 0");
});

test("QR and paste reject private invitations, room links and partial numbers",()=>{
  for(const raw of ["ams://app/desk/join/123456789", "ams:phone:v2:abcdef:123456789", "ams://connect/12345678", "ams://connect/1234567890"]) {
    assert.throws(()=>connectDigits(raw));
    assert.notEqual(connectInput(raw).length,9);
  }
  assert.notEqual(connectInput("1234567890").length,9);
  const input={value:"012 3004 567",selectionStart:5,setSelectionRange(i){this.position=i;}};
  assert.equal(editConnectNumber(input),"0123004567");
  assert.equal(input.position,5);
});

test("a request identifies the other device and rejects an extra digit", () => {
  assert.match(connectNumberHint("001002003", "001002003"), /your Connect Number/);
  assert.match(connectNumberHint("0010020031"), /nine digits/);
  assert.equal(connectNumberHint("001002003", "102003004"), "");
  assert.throws(() => connectDigits("ams:phone:v2:private"), /private phone invitation/);
});
