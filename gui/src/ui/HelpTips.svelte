<script lang="ts">
  import { app } from "../store.svelte";
  import Icon from "./tasks/Icon.svelte";
  import devices from "./tips/add-device.png";
  import number from "./tips/number.png";
  import chat from "./tips/chat.png";
  import folder from "./tips/share-folder.png";
  import files from "./tips/browser-share.png";
  import support from "./tips/support.png";
  import mouse from "./tips/mouse.png";

  let { close }: { close: () => void } = $props();
  const browser = !!app.browserWorkspace;
  const topics = [
    {
      id:"home", icon:"devices", title:"Connect my devices", action:"Open Home", image:devices,
      alt:"Add device offers Phone or tablet and Other device.",
      steps:[
        "On your computer, open Home and choose Add device.",
        "For a phone, choose Phone or tablet. Follow the Home Screen steps, open the new icon and name the phone. Scan the PC code, then enter the six digits on the PC.",
        "For another computer, choose Other device. On the new computer, choose Join my fleet and make it claimable. Check its name before you approve."
      ],
    },
    {
      id:"sharing", icon:"sharing", title:"Share files", action:"Open Sharing", image:browser ? files : folder,
      alt:browser ? "New share includes a recipient, file and folder pickers and Share read-only." : "The Folders menu includes Choose a folder or drive.",
      steps:browser ? [
        "In Sharing, select New share and pick a connected device.",
        "Choose files or a folder, then select Share read-only. Keep this tab open while the other person downloads.",
        "Stop sharing ends access. They keep any copies they downloaded."
      ] : [
        "In Sharing, choose the other person’s fleet. If it’s missing, choose Connect a fleet to use their Connect Number or a shared mesh.",
        "Find the computer with your files. Open Folders and choose a folder or drive.",
        "Check what’s selected and choose Apply changes. This shares with every current and future device in that fleet."
      ],
    },
    {
      id:"support", icon:"support", title:"Get help from someone", action:"Open Support", image:number,
      alt:"Example Connect Number card with a Copy number button.",
      steps:browser ? [
        "Open Support and give your Connect Number to someone you trust.",
        "Check their name and confirm the code with them before choosing Approve once.",
        "If your browser supports it, choose Share screen separately. End the session when you’re done."
      ] : [
        "In Support, copy your Connect Number and give it to someone you trust.",
        "Check who is asking and whether they want to view or control your device. Decline unexpected requests.",
        "The number alone gives no access. Approving a support session can also let the helper use your Toolbox."
      ],
    },
    {
      id:"rooms", icon:"rooms", title:"Chat with another fleet", action:"Open Chat", image:chat,
      alt:"Find a fleet offers Connect by number or Turn on or join a mesh.",
      steps:[
        "Choose a visible fleet in Chat to send a message.",
        "If it’s missing, select “Can’t see a fleet?” Enter their Connect Number or join a network you both use.",
        "Accepting a connection lets both fleets chat and see each other. Sharing files and controlling devices need separate permission."
      ],
    },
    {
      id:"support", filter:"Offer", icon:"remote", title:"Offer support", action:"Open Support", image:support,
      alt:"Offer support includes your name, their Connect Number and Connect.",
      steps:[
        "In Support, find Offer support. Enter your name so the other person knows who’s asking.",
        "Type their nine-digit Connect Number and select Connect. Wait for them to approve your request."
      ],
    },
    {
      id:"remote", icon:"Phones", title:"Use a phone as a mouse", action:"Open Remote Control", image:mouse,
      alt:"Left and right mouse buttons and Reverse scroll.",
      steps:[
        "Open a screen in Control mode on your phone. Slide one finger on the picture to move the pointer.",
        "Hold Left or Right and slide a finger on the picture to drag. You can start moving first, use both buttons together, or lift and reposition your steering finger while holding a button.",
        "Pinch to zoom. Swipe with two fingers to scroll, even while zoomed in. Reverse scroll changes the vertical direction. Use the chevron to tuck the controls away."
      ],
    },
  ] as const;
  let active = $state(0);
  const topic = $derived(topics[active]);
</script>

<section class="tips" aria-label="Help and tips">
  <div class="topics" role="group" aria-label="Choose a topic">
    {#each topics as tip,i}
      <button aria-pressed={active === i} onclick={() => active = i}>
        <Icon name={tip.icon} size={17} />{tip.title}
      </button>
    {/each}
  </div>
  <article aria-live="polite">
    <h2>{topic.title}</h2>
    <figure><img src={topic.image} alt={topic.alt} /></figure>
    <ol>
      {#each topic.steps as line}<li>{line}</li>{/each}
    </ol>
    <button class="btn primary" onclick={() => { close(); app.openTask(topic.id, browser && "filter" in topic ? topic.filter : ""); }}>
      {topic.action}<Icon name="next" size={15}/>
    </button>
  </article>
</section>

<style>
  .tips { display:grid; grid-template-columns:minmax(13em, .8fr) minmax(0, 1.7fr); gap:var(--gutter);
    padding:var(--gutter); line-height:1.45; }
  .topics { display:flex; flex-direction:column; gap:.4em; }
  .topics button { display:flex; align-items:center; gap:.65em; text-align:left; background:none;
    color:var(--ink-soft); border:1px solid transparent; font:inherit; padding:.72em; border-radius:.8em; }
  .topics button:hover { color:var(--ink); background:var(--surface); }
  .topics button[aria-pressed=true] { color:var(--ink); background:var(--surface-2); border-color:var(--line-strong); }
  .topics button[aria-pressed=true] :global(svg) { color:var(--accent-ink); }
  h2 { margin:0; letter-spacing:-.025em; font-size:1.45em; }
  figure { display:grid; place-items:center; margin:1em 0; padding:1em; border-radius:1em;
    background:linear-gradient(125deg,var(--surface-2),var(--surface)); }
  img { display:block; max-width:100%; height:auto; border-radius:.65em; box-shadow:var(--shadow-sm); }
  ol { display:grid; gap:.7em; color:var(--ink-soft); padding-inline-start:1.4em; margin:1.2em 0; }
  li { padding-left:.4em; }
  li::marker { color:var(--ink); font-weight:700; }
  @media(max-width:760px) {
    .tips { display:flex; flex-direction:column; }
    .topics { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); font-size:.86em; }
    .topics button { padding:.45em; line-height:1.25; min-height:44px; overflow-wrap:anywhere; }
    figure { padding:.5em; }
    article { min-width:0; }
  }
</style>
