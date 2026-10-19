// Only the reviewed Vite native loader and a cache inside the fresh owned root.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const WORK='/private/tmp/a220-frontend-inspection-20261019';
const DEP='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a220-20261019-1628/evidence/frontend-variant-DEPENDENCIES.json';
const ROOT='/Users/linzhenyue/Projects/JDY 推理补完/frontend/node_modules';
try{
 if(process.argv.length!==3||!(/^[a-f0-9]{64}$/.test(process.argv[2])))throw Error();
 const bytes=await fs.readFile(DEP);
 if(createHash('sha256').update(bytes).digest('hex')!==process.argv[2])throw Error();
 const d=JSON.parse(bytes);if(d.sourceRoot!==ROOT||d.kind!=='A220_FIXED_FRONTEND_DEPENDENCIES'||d.task!=='A220')throw Error();
 if(process.cwd()!==WORK||await fs.realpath(WORK)!==WORK)throw Error();
 const {build}=await import(pathToFileURL(ROOT+'/vite/dist/node/index.js').href);
 const result=await build({root:WORK,configFile:WORK+'/vite.config.ts',configLoader:'native',cacheDir:WORK+'/.vite-cache',
  build:{outDir:WORK+'/dist',emptyOutDir:false}});
 const outputs=(Array.isArray(result)?result:[result]).flatMap(v=>v.output).map(v=>({relative:v.fileName,type:v.type,
  references:v.type==='chunk'?[...new Set([...(v.imports??[]),...(v.dynamicImports??[]),...(v.referencedFiles??[]),...(v.viteMetadata?.importedCss??[]),...(v.viteMetadata?.importedAssets??[])])].sort():[]}));
 outputs.sort((a,b)=>a.relative.localeCompare(b.relative));
 const fd=await fs.open(WORK+'/vite-output-meta.json',constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await fd.writeFile(JSON.stringify({kind:'VITE_ACTUAL_OUTPUT_META',fileCount:outputs.length,outputs},null,2)+'\n');await fd.sync();}finally{await fd.close();}
 const directory=await fs.open(WORK,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await directory.sync();}finally{await directory.close();}
}catch{process.stderr.write('A220_FRONTEND_BUILD_FAILED_RETAIN\n');process.exitCode=1;}
