const {chromium}=require('playwright-core');
const {pathToFileURL}=require('node:url'), assert=require('node:assert/strict'), fs=require('node:fs');
const path=require('node:path');
const dir=process.argv[2];
(async()=>{
  const b=await chromium.launch({channel:'chrome',headless:true});
  try{
  const p=await b.newPage({viewport:{width:1320,height:880},reducedMotion:'reduce'});
  const errors=[];p.on('pageerror',e=>{errors.push(e.message); console.log('page error',e.message)});
  p.setDefaultTimeout(3500);
  await p.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
  const shot=async name=>dir && p.screenshot({path:path.join(dir,name+'.png'),fullPage:true});
  const click=s=>p.locator(s).first().click();
  const content=async(s,t)=>assert.ok((await p.locator(s).innerText()).includes(t),s+' missing '+t);
  const input=async (s,n)=>p.locator(s).evaluate((e,x)=>{e.value=x;e.dispatchEvent(new Event('input',{bubbles:true}))},n);
  const host=id=>'[data-host="'+id+'"]', app=k=>'[data-app="'+k+'"]';
  const test=async id=>{await click('#test');await click('[data-down="'+id+'"]')};
  await shot('Fleet-Compute');
  await content('#tasks','Standby ready');await content(app('video'),'50%');
  await test('studio');await shot('Outage');
  for (const t of ['Session lost','Jobs reassigned','On standby host','Library offline']) await content('#tasks',t);
  await click(app('browser'));await click('#fresh');await content(app('browser'),'Fresh session');
  await test('tower');await content(app('model'),'Unavailable');await click('#restore');
  await click('#agent');await shot('Agent-plan');
  const [dl]=await Promise.all([p.waitForEvent('download'),click('#export')]);
  const data=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));assert.equal(data.simulation,true);assert.equal(data.tests.length,3);
  await click('#compare');await content('#sheet','9 → 10');await shot('Plan-change');await click('#apply');
  await content(app('video'),'Jobs move');await test('tower');await content(app('video'),'Jobs reassigned');await click('#restore');
  await click('#agent');await click('[data-scenario="mac"]');await content('#notice','MacBook');await click('#restore');
  await click(host('tower'));await input('#ram',16);await click('#apply');await content(app('model'),'No standby');
  await click('#add');await click('[data-join="edit"]');await content('#sheet','Model r6 installed');await click('#useVideo');await click('#apply');await content(app('video'),'Edit PC');
  await click(app('video'));await input('#wtstudio',0);await shot('Allocation');await click('#apply');assert.ok(!(await p.innerText(app('video'))).includes('Studio PC'));
  await click(app('model'));await p.locator('#primary').selectOption('tower');await click('#apply');await content(app('model'),'Studio PC');
  await click(host('studio'));await click('#offer');await click('#apply');await content(app('db'),'Library offline');
  await click('#reset');await click('#apply');await p.locator('#toast').waitFor({state:'hidden',timeout:4500});
  for (const width of [1024,812,768,600,430,390,360,320]) {
    await p.setViewportSize({width,height:844});
    const overflow=await p.evaluate(()=>[...document.querySelectorAll('main,header,.machine,.workrow,.heading,body')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.className,e.clientWidth,e.scrollWidth]));
    assert.deepEqual(overflow,[],width+'px '+JSON.stringify(overflow));
    if(width===390||width===812)await shot('Screen-'+width);
    if(width===390){await test('studio');await shot('Phone-outage');await click('#restore');await click(host('mac'));await click('#cancel');await content('#online','3 of 3')}
  }
  for (const id of ['studio','tower','mac']) {await click(host(id));await click('#offer');await click('#apply')}
  await content('#machines','No hosts yet');await click('#add');await click('[data-join="studio"]');await click('#apply');
  await content('#online','1 of 1');
  assert.deepEqual(errors,[]); console.log('UI checks passed');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
