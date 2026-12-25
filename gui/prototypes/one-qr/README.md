# One-scan AMS pairing lab

The PC displays one private QR code. The phone scans it, then the person at the PC reviews the phone’s name and usual nine-digit Connect Number before approving it. No typing or PC camera is needed. This is a disposable experiment with two browser clients and a small native listener on the PC. It never joins an existing fleet.

## Try it on one computer

Use the checkout's Rust and Node toolchains, install the usual GUI dependencies, and build the matching browser assets with `pnpm --dir gui build:browser` if `gui/dist-browser/app/runtime/ams-browser-core_bg.wasm` is missing. Run from the repository root.

```sh
node gui/prototypes/one-qr/demo.mjs
```

Open the **Side by side** URL printed by the command in Edge or Chrome. Choose **Show PC code**, **Scan PC code**, then **Approve phone** if the phone’s name and Connect Number match. Both panes have fresh device keys. The preview passes only the rendered QR pixels to a simulated camera. The scanner, encrypted connections, signatures and test roster are real. Once paired, **Test direct link** checks that the other device answers after the helper disconnects. Close the preview and press Ctrl+C to end the demo.

## Test across devices

The default host is loopback only. For a physical trial, use the phone bundle from `target/qr-demo` on an isolated trusted HTTPS origin. Keep it separate from production AMS. The PC must have the native helper. Specify the actual PC interface and the exact phone page origin, with no path or trailing slash. For example, given a private test network and an existing test site, run the following with the test values replaced.

```sh
node gui/prototypes/one-qr/demo.mjs 192.168.1.20 https://your-test-origin.example
```

Open the desktop URL on the PC and the HTTPS page on the phone. Allow camera and local access if prompted. The test uses UDP on an ephemeral port. Wi-Fi client isolation, OS firewalls and browser restrictions may prevent a connection. This tool never changes those policies. The phone page must already be loaded for an offline test.

## Scope and checks

- The desktop starts a one-pair Rust WebTransport endpoint when asked for a QR. The QR carries the private IPv4 endpoint, temporary certificate fingerprint, one-time phone ticket and an AMS invitation. A separate PC ticket travels through a private pipe to the loopback controller. The code expires within five minutes.
- The one-use connection carries local WebRTC signaling. Each side derives the phone’s normal Connect Number from its authenticated AMS identity. Approval is bound to that identity, and never to the visible digits alone. The lab adapts the browser venue at build time, with no STUN, TURN, relay fallback or `ams.local` lookup. AMS still authenticates peers, signs membership and verifies the roster. Both sides confirm via the authenticated fleet channel before displaying success.
- This lab uses new in-memory keys and removes disposable roster records on completion. It does not implement saved enrollment, automatic discovery or reconnection. It does not ship in the AMS builds.
- Run `node gui/prototypes/one-qr/test.mjs` with Playwright's Firefox and WebKit installed alongside system Chrome and Edge. Optionally pass just the desired cases, such as `preview chrome`. The automated phone uses a synthetic HTTPS origin, local assets and a QR image supplied to the AMS scanner. The tests grant local permission only in disposable profiles. Set `QR_TEST_IP` to a private interface on the test computer for a same-machine check using that address. The test host rejects other machines.
- A missing browser API produces a skip and a fallback message. A Windows WebKit run cannot establish whether an iPhone Home Screen app can connect. Test the real device and permission prompt before shipping.
