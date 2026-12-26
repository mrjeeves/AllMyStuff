import {buildSync} from "esbuild";
import {fileURLToPath} from "node:url";
import {readFileSync} from "node:fs";
import type {Plugin} from "vite";

// Inline the database implementation inside the opaque frame, including
// in offline PWAs. No script URL, privileged origin or host IDB is exposed.
export function sandboxBuild():Plugin {
  const id="virtual:ams-sandbox-data";
  return {
    name:"ams-sandbox-data",
    resolveId(name){if(name===id)return "\0"+id;},
    load(name){
      if(name!=="\0"+id)return;
      const entry=fileURLToPath(new URL("./src/sandbox-data.js",import.meta.url));
      const license=readFileSync(new URL("./node_modules/fake-indexeddb/LICENSE",import.meta.url),"utf8");
      this.addWatchFile(entry);
      const result=buildSync({entryPoints:[entry],bundle:true,write:false,format:"iife",target:"es2022",minify:true,
        globalName:"amsDatabase",legalComments:"inline",banner:{js:"/* fake-indexeddb\n"+license+"\n*/"}});
      return "export default "+JSON.stringify(result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script"));
    }
  };
}
