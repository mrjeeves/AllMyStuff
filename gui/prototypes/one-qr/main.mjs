import qrcode from "qrcode-generator";
import { describeBrowserIdentity, useIdentityStore } from "../../src/browser/browser-identity.mjs";
import { loadBrowserRoutes } from "../../src/browser/browser-route-transport.ts";
import { createBrowserFleet } from "../../src/browser/browser-fleet.ts";
import { scanPhoneCode } from "../../src/browser/phone-camera.ts";
import { formatConnectNumber } from "../../src/connect-number.ts";
import { phoneInvite, readInvite } from "../../src/phone-setup.ts";
import { connect, expectPeer, makeCode, parseCode, send, stop } from "./transport.mjs";

const desktop = location.search === "?desktop";
const find = sel => document.querySelector(sel);
const qr = find("#qr"), video = find("video"), code = find("output");
const action = find("#action"), cancel = find("#cancel");
const camera = new AbortController();
let fleet, identity, peer, myNumber, review, invitation, deadline, confirmed = false;
let done = false, ended = false, verified = false, otherVerified = false;

function show(title, text, button, run) {
  find("h1").textContent = title;
  find("#info").textContent = text;
  qr.hidden = code.hidden = video.hidden = true;
  qr.removeAttribute("src");
  code.textContent = "";
  find("#numberLabel").hidden = true;
  action.hidden = !button;
  action.textContent = button ?? "";
  action.onclick = () => {
    action.hidden = true;
    cancel.hidden = false;
    run().catch(failed);
  };
}
function finish() {
  ended = true;
  clearTimeout(deadline);
  camera.abort();
  stop();
  review?.close();
  fleet?.close();
  discardTestRoster();
}
// Only the fresh test ID can be written by this page. Its private key is
// memory-only. Discard the disposable membership record as well.
function discardTestRoster() {
  if (identity) void useIdentityStore("readwrite",store=>store.delete(["browser-fleet",identity.id])).catch(()=>{});
}
function failed(error) {
  if (ended) return;
  finish();
  cancel.hidden = true;
  show("Pairing stopped",error.message || "Try a new QR code.","Start over",async()=>location.reload());
}
cancel.onclick = () => failed(Error("This invitation is closed."));
window.addEventListener("pagehide",finish);
document.addEventListener("visibilitychange",()=>{
  if (document.hidden && !video.hidden) failed(Error("Camera paused. Scan again when ready."));
});

function checkDeadline() {
  clearTimeout(deadline);
  const {until} = readInvite(invitation);
  deadline = setTimeout(()=>failed(Error("Code expired. Create a new one on the PC.")),until-Date.now());
}
function showNumber(label,number) {
  const caption = find("#numberLabel");
  caption.textContent = label;
  caption.hidden = false;
  code.textContent = formatConnectNumber(number);
  code.hidden = false;
}

function control(frame) {
  if (ended) return;
  if (frame.type !== "join" || !desktop || peer) throw Error("Unexpected phone.");
  checkDeadline();
  expectPeer(frame.id);
  peer = frame.id;
  show("Checking the phone","Waiting for its verified AMS identity…");
  // Wait for the real AMS handshake. Never display a name or number taken
  // from the incoming WebTransport message.
  void fleet.reviewPhone(invitation, request=>{
    if (ended || !request || request.id !== peer) return;
    show(request.name+" wants to join your fleet",
      "Approve only if this matches the Connect Number on your phone.",
      "Approve phone",async()=>{
        checkDeadline();
        confirmed = true;
        show("Adding your phone","Signing the test fleet roster…");
        await review.approve(request.id);
      });
    showNumber("Phone’s Connect Number", request.number);
  },reason=>failed(Error(reason))).then(session=>{
    if (ended) session.close();
    else review = session;
  }).catch(failed);
}
function lost() {
  if (done || ended) return;
  if (!verified) failed(Error("Connection closed before both devices joined. Try a new code."));
  else setTimeout(()=>{ if (!done) failed(Error("The other device couldn’t confirm the connection.")); },5000);
}

async function host() {
  show("Preparing your code","Opening a five-minute pairing window…");
  const response = await fetch("/invite",{method:"POST",headers:{"X-AMS-Lab":"1"}});
  if (ended) return;
  if (!response.ok) throw Error("Another pairing is active or the local helper is unavailable.");
  const info = await response.json();
  invitation = phoneInvite(identity.id);
  await connect(info,"pc",control,lost);
  if (ended) return;
  checkDeadline();
  const image = qrcode(0,"M");
  image.addData(makeCode(info,invitation));
  image.make();
  show("Scan with your phone","Open the pairing lab on your phone and choose Scan PC code. This code expires in five minutes.");
  showNumber("Your Connect Number",myNumber);
  qr.src = image.createDataURL(6);
  qr.hidden = false;
}

async function scan() {
  show("Scan the PC code","Fit the whole square inside the camera view.");
  video.hidden = false;
  const info = parseCode(await scanPhoneCode(video,camera.signal));
  if (ended) return;
  invitation = info.invite;
  expectPeer(info.owner);
  peer = info.owner;
  checkDeadline();
  show("Verifying the PC","Checking the certificate against the scanned code…");
  await connect(info,"phone",control,lost);
  if (ended) return;
  send({type:"join",id:identity.id});
  await fleet.linkPhone(invitation);
  if (ended) return;
  show("Waiting for PC approval","Check that the PC shows this number for "+identity.name+". If it matches, choose Approve phone on the PC.");
  showNumber("Your Connect Number",myNumber);
}

// Confirm membership on the authenticated peer connection. Closing a QUIC
// session does not guarantee immediate delivery of a final signaling frame.
const readyChannel = "ams/qr-lab/ready";
function handoff() {
  if (!verified || ended || done) return;
  if (desktop && !otherVerified) return;
  if (!fleet.send(peer,readyChannel,desktop ? "confirmed" : "joined"))
    return failed(Error("Couldn’t confirm the direct link."));
  if (desktop) complete();
}
function complete() {
  if (ended || done) return;
  done = true;
  discardTestRoster();
  clearTimeout(deadline);
  stop();
  cancel.textContent = "End test";
  show("Connected directly","Both devices joined the test fleet. The temporary pairing connection is closed.","Test direct link",async()=>{
    const ms = await fleet.probe(peer);
    if (!ms) throw Error("No reply from the other device.");
    find("#info").textContent = "Reply in "+ms+" ms over WebRTC. The pairing helper is offline.";
    action.hidden = false;
  });
}

async function init() {
  if (!isSecureContext || !window.WebTransport || !window.RTCPeerConnection) throw Error("This test needs WebTransport and WebRTC in a secure browser. Use normal QR or ID setup in AMS instead.");
  // Do not load or replace the normal browser device key.
  const pair = await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
  const label = desktop ? "Test PC" : "Test phone";
  identity = {...pair,...await describeBrowserIdentity({...pair,name:label})};
  const routes = await loadBrowserRoutes(identity.displayId);
  myNumber = routes.support.number(identity.id);
  fleet = await createBrowserFleet(identity,routes.fleet,{
    status(state) {
      if (state.error && !done) failed(Error(state.error));
    },
    devices(roster,address,peers) {
      if (!roster || verified || ended || (desktop && !confirmed)) return;
      if (roster.members.length !== 2 || !roster.members.some(m=>m.role==="owner" &&
          m.device===(desktop ? identity.id : peer)) || !peers.some(p=>p.id===peer)) return;
      verified = true;
      handoff();
    },
    channel(id,name,message) {
      if (peer !== id || name !== readyChannel) return;
      if (desktop && message === "joined") { otherVerified = true; handoff(); }
      if (!desktop && verified && message === "confirmed") complete();
    },
    profile(){}
  });
  if (ended) return;
  show(desktop ? "Pair a phone" : "Link to a PC",
    desktop ? "Your phone scans one code. You’ll review the request here." : "Scan the code on your computer to try local pairing.",
    desktop ? "Show PC code" : "Scan PC code", desktop ? host : scan);
  showNumber("Your Connect Number",myNumber);
}
init().catch(failed);
