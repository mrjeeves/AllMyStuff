// Build the lightweight gallery and Chat previews from the packaged scenes.
const { mkdirSync, readdirSync } = require("node:fs")
const { execFileSync } = require("node:child_process")
const { join } = require("node:path")
const root = join(__dirname, "../public/wallpapers")
mkdirSync(join(root,"thumbs"), {recursive:true})
for (const filename of readdirSync(root).filter(name => name.endsWith(".webp"))) {
  execFileSync(process.env.FFMPEG || "ffmpeg", [
    "-loglevel","error","-y","-i",join(root,filename),"-vf","scale=320:-2:flags=lanczos",
    "-quality","84",join(root,"thumbs",filename)
  ], {windowsHide:true})
}
