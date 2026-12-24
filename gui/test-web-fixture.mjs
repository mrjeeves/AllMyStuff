import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { extname } from "node:path";

export async function serveBundle(t) {
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(!/^\/(app\/|assets\/|apple-touch-icon.png|favicon.svg)/.test(path))return res.writeHead(404).end();
    const file=new URL("./dist-browser"+(path==="/app/"?"/app/index.html":path),import.meta.url);
    const mime={".js":"text/javascript",".html":"text/html",".wasm":"application/wasm",".css":"text/css",".webmanifest":"application/manifest+json"};
    try{
      const data=await readFile(file);
      res.writeHead(200,{"Content-Type":mime[extname(file.pathname)]??"application/octet-stream"}).end(data);
    }catch{res.writeHead(404).end();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  return "http://127.0.0.1:"+server.address().port+"/app/";
}
