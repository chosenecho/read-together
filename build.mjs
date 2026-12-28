import {build} from 'esbuild'
import {copyFile,cp,readFile,writeFile} from 'node:fs/promises'
await build({entryPoints:['client.js'],outfile:'bundle.js',bundle:true,format:'iife',target:'es2022',legalComments:'eof'})
// Use OpenJPEG's own fallback locale without probing the browser.
const worker=await readFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs','utf8')
const probe='("object"==typeof navigator&&navigator.language||"C")'
if(worker.split(probe).length!==2)throw Error('Review PDF.js OpenJPEG locale initialization')
await writeFile('pdf.worker.mjs','/* Read Together: fixed OpenJPEG locale. */\n'+worker.replace(probe,'"C"'))
await copyFile('node_modules/pdfjs-dist/LICENSE','PDFJS-LICENSE')
// Installers that unpack the plugin alone must still have every PDF.js CMap.
await cp('node_modules/pdfjs-dist/cmaps','cmaps',{recursive:true})
