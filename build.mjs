import {build} from 'esbuild'
import {copyFile,cp,readFile,writeFile} from 'node:fs/promises'
// PDF.js 5.4.624 shares PagesMapper across documents. Opening even a
// discarded candidate changes its count. Our read-only viewer never reorders
// pages, so validate against the transport's own count on every getPage.
let bounded=false
const perDocumentBounds={
 name:'pdf-document-bounds',
 setup(builder){
  builder.onLoad({filter:/[\\/]pdfjs-dist[\\/]build[\\/]pdf\.mjs$/},async({path})=>{
   const source=await readFile(path,'utf8')
   const bound='pageNumber > this.#pagesMapper.pagesNumber'
   if(bounded||!source.includes('const version = "5.4.624";')||
      source.split('this._numPages = pdfInfo.numPages;').length!==2||source.split(bound).length!==2)
    throw Error('Review PDF.js per-document page validation')
   bounded=true
   return {contents:source.replace(bound,'pageNumber > this._numPages'),loader:'js'}
  })
 }
}
const client=await build({entryPoints:['client.js'],outfile:'bundle.js',bundle:true,format:'iife',target:'es2022',
 legalComments:'eof',plugins:[perDocumentBounds],write:false})
if(!bounded||client.outputFiles.length!==1)throw Error('Missing PDF.js per-document page validation')
await writeFile('bundle.js',client.outputFiles[0].contents)
// Use OpenJPEG's own fallback locale without probing the browser.
const worker=await readFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs','utf8')
const probe='("object"==typeof navigator&&navigator.language||"C")'
if(worker.split(probe).length!==2)throw Error('Review PDF.js OpenJPEG locale initialization')
await writeFile('pdf.worker.mjs','/* Read Together: fixed OpenJPEG locale. */\n'+worker.replace(probe,'"C"'))
await copyFile('node_modules/pdfjs-dist/LICENSE','PDFJS-LICENSE')
// Installers that unpack the plugin alone must still have every PDF.js CMap.
await cp('node_modules/pdfjs-dist/cmaps','cmaps',{recursive:true})
