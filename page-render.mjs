// Render one PDF.js page to a detached canvas. The caller publishes the frame
// only after this promise settles successfully.
export async function renderPDFPage({
 doc,page,zoom=1,fit='width',width=800,height=1000,narrow=false,
 signal,createCanvas=()=>document.createElement('canvas'),
}) {
 const pdfPage=await doc.getPage(page)
 if(signal?.aborted)throw signal.reason??Error('页面渲染已取消。')
 const base=pdfPage.getViewport({scale:1})
 const padding=narrow?24:32
 const scale=fit==='page'
   ?Math.min((width-padding)/base.width,(height-padding)/base.height)
   :fit==='actual'?1:(width-padding)/base.width
 const viewport=pdfPage.getViewport({scale:Math.max(.1,scale)*(zoom||1)})
 const ratio=Math.min(globalThis.devicePixelRatio||1,2)
 const canvas=createCanvas()
 canvas.width=Math.ceil(viewport.width*ratio)
 canvas.height=Math.ceil(viewport.height*ratio)
 const task=pdfPage.render({canvasContext:canvas.getContext('2d'),viewport,transform:[ratio,0,0,ratio,0,0]})
 const abort=()=>task.cancel()
 signal?.addEventListener('abort',abort,{once:true})
 if(signal?.aborted)abort()
 try {
  await task.promise
  if(signal?.aborted)throw signal.reason??Error('页面渲染已取消。')
  return {doc,page,zoom,fit,width,height,narrow,viewport,pdfPage,canvas}
 } finally {
  signal?.removeEventListener('abort',abort)
 }
}

// React may paint synchronously before the tool starts awaiting its frame.
export function createPaintMonitor(){
 let latest=0,outcome,waiting
 const cancelled=()=>Error('页面展示已取消。')
 function invalidate(revision){
  if(revision<=latest)return
  latest=revision
  outcome=undefined
  waiting?.reject(cancelled())
  waiting=undefined
 }
 function report(revision,error){
  invalidate(revision)
  if(revision!==latest)return
  const at=performance.timeOrigin+performance.now()
  outcome={error,at}
  if(error)waiting?.reject(error)
  else waiting?.resolve(at)
  waiting=undefined
 }
 function wait(revision){
  invalidate(revision)
  if(revision!==latest)return Promise.reject(cancelled())
  if(outcome)return outcome.error?Promise.reject(outcome.error):Promise.resolve(outcome.at)
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>report(revision,Error('阅读页面尚未显示，请重试。')),15000)
   waiting={resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}}
  })
 }
 return {wait,report,invalidate}
}
