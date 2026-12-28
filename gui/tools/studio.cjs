// node studio.cjs path/to/compiled/studio [--motion]
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { once } = require('node:events')
async function run(name,scene,video) {
  const w=video?1280:2400
  const size=w+'x'+w*5/8
  const renderer=spawn(process.argv[2],[w,video?192:1,scene],{windowsHide:true})
  const ff=spawn(process.env.FFMPEG||'ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
    '-s',size,'-r','24','-i','pipe:0','-an',
    // Ebb's slow gradients need finer quantization to avoid bands in the water.
    ...(video?['-vcodec','libx264','-pix_fmt','yuv420p','-threads','4','-crf',scene===1?'16':'21','-movflags','+faststart']:['-quality','95']),
    join(__dirname,'../public/wallpapers',name+(video?'.mp4':'.webp'))],
    {windowsHide:true,stdio:['pipe','ignore','inherit']})
  renderer.stdout.pipe(ff.stdin)
  const results=await Promise.all([once(renderer,'exit'),once(ff,'exit')])
  if(results.some(([code])=>code!==0))throw Error('Rendering failed')
  console.log(name,size)
}
async function main() {
  for (const [scene,name] of ['caustic','ebb'].entries()) {
    if (process.argv.includes("--glass-only") && scene!==0) continue
    if (process.argv.includes("--ebb-only") && scene!==1) continue
    await run(name,scene,false)
    if(process.argv.includes('--motion')) await run(name,scene,true)
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
