import {withoutOverprint} from './navigation.mjs'
// Minimal PDF.js text layer. It only provides native browser text selection and
// accessibility; there are no marks, overlays, toolbars or thumbnails any more.
export const layerCSS=`
canvas.hiddenCanvasElement{display:none!important}
.rd-text{position:absolute;inset:0;overflow:clip;line-height:1;transform-origin:0 0;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor)*var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size));user-select:text;text-align:left;text-size-adjust:none}
.rd-text :is(span,br){position:absolute;white-space:pre;color:transparent;cursor:text;transform-origin:0 0;font-size:calc(var(--text-scale-factor)*var(--font-height,0));transform:rotate(var(--rotate,0deg)) scaleX(var(--scale-x,1)) scale(var(--min-font-size-inv))}
.rd-text ::selection{background:#569cff66;color:transparent}
.rd-text[data-main-rotation='90']{transform:rotate(90deg) translateY(-100%)}.rd-text[data-main-rotation='180']{transform:rotate(180deg) translate(-100%,-100%)}.rd-text[data-main-rotation='270']{transform:rotate(270deg) translateX(-100%)}
`
// PDF.js may merge a justified TJ run into one string with synthetic spaces.
// Recover word positions only for an unambiguous horizontal run whose glyph
// advances (including TJ adjustments) agree with the extracted PDF width.
function splitWords(item,glyphs){
 const [size,b,c,d,x,y]=item.transform
 if(!(size>0)||b||c||d<=0||item.dir!=='ltr')return
 const words=item.str.split(' ')
 if(words.some(w=>!w))return
 const parts=[]
 let offset=0,index=0,word='',left=0
 for(const glyph of glyphs){
  if(typeof glyph==='number'){offset-=glyph;continue}
  if(glyph.unicode!==' '){
   if(!word)left=offset
   word+=glyph.unicode.normalize('NFKC')
  }
  offset+=glyph.width
  if(word===words[index]){
   parts.push({left,right:offset,word})
   index++
   word=''
  }
 }
 const unit=size/1000
 if(word||index!==words.length||!(Math.abs(offset*unit-item.width)<size*.02))return
 const result=[]
 function add(str,start,end){
  result.push({...item,str,width:(end-start)*unit,transform:[size,b,c,d,x+start*unit,y],hasEOL:false})
 }
 for(const [i,part] of parts.entries()){
  if(i){
   const previous=parts[i-1].right
   if(!(part.left>previous))return
   add(' ',previous,part.left)
  }
  add(part.word,part.left,part.right)
 }
 result.at(-1).hasEOL=item.hasEOL
 return result
}

async function positionedText(page,source){
 if(!page.getOperatorList||!source.items.some(i=>/\S \S/.test(i.str)))return source
 try{
  const {fnArray,argsArray}=await page.getOperatorList()
  const runs=new Map()
  // pdfjs-dist 5.4 OPS.showText. Keep this module usable without importing
  // the browser-only PDF.js runtime in Node.
  for(let i=0;i<fnArray.length;i++){
   if(fnArray[i]!==44)continue
   const glyphs=argsArray[i][0]
   // Keep ordinary Tj runs intact for native selection and accessibility.
   if(!glyphs.some(g=>typeof g==='number'&&g!==0))continue
   const key=glyphs.map(g=>g.unicode||'').join('').normalize('NFKC').replaceAll(' ','')
   runs.set(key,runs.has(key)?null:glyphs)
  }
  const items=source.items.flatMap(item=>{
   if(!item.str?.includes(' ')||source.styles?.[item.fontName]?.vertical)return item
   const glyphs=runs.get(item.str.replaceAll(' ',''))
   return glyphs&&splitWords(item,glyphs)||item
  })
  // Splitting must not push an otherwise complete page over PDF.js's
  // MAX_TEXT_DIVS_TO_RENDER limit.
  return items.length>100000?source:{...source,items}
 }catch{return source}
}
// PDF.js measures a canvas with its own language fallback. Check the final
// DOM advances in CSS pixels, batching layout reads before writes.
function alignText(layer,content,view,scale){
 const edits=[]
 let index=0
 for(const item of content.items){
  if(item.str===undefined)continue
  const span=layer.textDivs[index++]
  if(!span||!item.str)continue
  const angle=(view.rotation||0)+(parseFloat(span.style.getPropertyValue('--rotate'))||0)
  if(angle%90)continue // A diagonal bounding box also includes the font height.
  const rect=span.getBoundingClientRect()
  const actual=angle%180?rect.height:rect.width
  const target=scale*(content.styles?.[item.fontName]?.vertical?item.height:item.width)
  if(actual>0&&target>0&&Math.abs(actual-target)>.05){
   const factor=Number(span.style.getPropertyValue('--scale-x')||1)*target/actual
   if(Number.isFinite(factor))edits.push([span,factor])
  }
 }
 for(const [span,factor] of edits)span.style.setProperty('--scale-x',String(factor))
}

function caret(doc,x,y){
 const pos=doc.caretPositionFromPoint?.(x,y)
 if(pos)return [pos.offsetNode,pos.offset]
 const range=doc.caretRangeFromPoint?.(x,y)
 return range&&[range.startContainer,range.startOffset]
}

function inside(p,min,size){
 const inset=Math.min(.25,size/2)
 return Math.max(min+inset,Math.min(p,min+size-inset))
}

function trackSelection(node,spans,rotation){
 const doc=node.ownerDocument,win=doc.defaultView
 const vertical=rotation%180!==0
 const paper=node.closest?.('.rd-paper')
 let drag
 function stop(){
  if(drag?.frame!=null)win.cancelAnimationFrame(drag.frame)
  drag=null
  win.removeEventListener('mousemove',move,true)
  win.removeEventListener('mouseup',stop,true)
  win.removeEventListener('blur',stop)
 }
 function start(e){
  if(e.button!==0||e.detail!==1||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return

  const selection=doc.getSelection()
  if(!selection)return
  const origin=node.getBoundingClientRect()
  const boxes=[]
  for(const span of spans){
   if(!span.firstChild)continue
   const r=span.getBoundingClientRect()
   if(r.width&&r.height)boxes.push(r)
  }
  if(!boxes.length)return
  const start=vertical?e.clientX:e.clientY
  const anchor=endpoint(boxes,start,e.clientX,e.clientY,0,0,true)
  if(!anchor)return
  // Own only a single primary-button drag. Leave multi-click word selection,
  // keyboard extension and copying to the browser.
  e.preventDefault()
  selection.collapse(...anchor)
  drag={anchor,origin,boxes,selection,start}
  win.addEventListener('mousemove',move,true)
  win.addEventListener('mouseup',stop,true)
  win.addEventListener('blur',stop)
 }
 function move(e){
  if(!(e.buttons&1))return stop()
  drag.x=e.clientX
  drag.y=e.clientY
  update()
 }
 function update(){
  const {anchor,origin,boxes,selection,start}=drag
  if(selection.anchorNode!==anchor[0]||!node.contains(selection.focusNode))return stop()
  let {x,y}=drag
  if(paper){
   const r=paper.getBoundingClientRect()
   const vx=x-inside(x,r.left,r.width),vy=y-inside(y,r.top,r.height)
   x-=vx
   y-=vy
   drag.vx=vx
   drag.vy=vy
   if((vx||vy)&&drag.frame==null){
    drag.frame=win.requestAnimationFrame(()=>{
     drag.frame=null
     const {scrollLeft,scrollTop}=paper
     const speed=v=>Math.sign(v)*Math.min(32,Math.ceil(Math.abs(v)/3))
     paper.scrollBy(speed(drag.vx),speed(drag.vy))
     if(scrollTop!==paper.scrollTop||scrollLeft!==paper.scrollLeft)update()
    })
   }
  }
  const now=node.getBoundingClientRect()
  const dx=now.left-origin.left,dy=now.top-origin.top
  x-=dx; y-=dy
  const end=endpoint(boxes,start,x,y,dx,dy,false)
  if(end)selection.setBaseAndExtent(...anchor,...end)
 }
 function endpoint(boxes,start,x,y,dx,dy,initial){
  // Find a row before comparing inline distances. Overlapping runs can
  // share a baseline even if a larger font extends further into the gap.
  // At a gap midpoint stay on the side from which the drag started.
  let best,line=Infinity,along=Infinity,tie=Infinity
  for(const r of boxes){
   const a=Math.max(r.left-x,0,x-r.right),b=Math.max(r.top-y,0,y-r.bottom)
   const cross=vertical?a:b,inline=vertical?b:a
   const from=Math.abs(start-(vertical?r.left+r.width/2:r.top+r.height/2))
   if(cross<line||cross===line&&(from<tie||from===tie&&inline<along)){
    best=r;line=cross;along=inline;tie=from
   }
  }
  if(initial&&line>0)return
  const row=best
  for(const r of boxes){
   const overlap=vertical?Math.min(row.right,r.right)-Math.max(row.left,r.left)
                         :Math.min(row.bottom,r.bottom)-Math.max(row.top,r.top)
   const height=vertical?Math.min(row.width,r.width):Math.min(row.height,r.height)
   if(overlap<height*.5)continue
   const inline=vertical?Math.max(r.top-y,0,y-r.bottom):Math.max(r.left-x,0,x-r.right)
   if(inline<along){best=r;along=inline}
  }
  const end=caret(doc,dx+(vertical?best.left+best.width/2:inside(x,best.left,best.width)),
                      dy+(vertical?inside(y,best.top,best.height):best.top+best.height/2))
  if(end?.[0]?.nodeType===3&&node.contains(end[0]))return end
 }
 node.addEventListener('mousedown',start)
 return ()=>{stop();node.removeEventListener('mousedown',start)}
}
export function makePanels(React,TextLayer){
 const {createElement:h,useRef,useEffect}=React
 // s.focusId changes when a new document is committed; frame changes per rendered page.
 function Layer({m,s,frame}){
  const root=useRef(),text=useRef(),v=frame.view
  useEffect(()=>{
   let cancelled=false,layer,dispose
   const host=text.current
   if(!host)return
   host.replaceChildren()
   async function render(){
    const content=await frame.pdfPage.getTextContent()
    if(cancelled)return
    if(!content.items?.some(item=>item.str?.trim())){
     m.set({textIssue:true,status:'这一页没有可提取的文字。'})
     return
    }
    const source=await positionedText(frame.pdfPage,withoutOverprint(content))
    if(cancelled)return
    // PDF.js interleaves canvas measurements and span insertion. Doing this
    // in the live Desktop document forces repeated style and layout work.
    const node=host.cloneNode(false)
    const scale=v.scale*(v.userUnit||1)
    node.style.setProperty('--total-scale-factor',String(scale))
    node.lang=source.lang||''
    layer=new TextLayer({textContentSource:source,container:node,viewport:v})
    if(v.rawDims){
     node.style.width=v.rawDims.pageWidth*scale+'px'
     node.style.height=v.rawDims.pageHeight*scale+'px'
    }
    await layer.render()
    if(cancelled)return
    // Move the original spans together, preserving textDivs and the stable
    // host used by selection listeners. Avoid a variadic call on dense pages.
    const fragment=host.ownerDocument.createDocumentFragment()
    while(node.firstChild)fragment.appendChild(node.firstChild)
    host.style.cssText=node.style.cssText
    host.lang=node.lang
    host.dataset.mainRotation=node.dataset.mainRotation||'0'
    host.replaceChildren(fragment)
    if(!layer.textDivs?.length)return
    await host.ownerDocument.fonts?.ready
    if(cancelled)return
    if(m.snapshot?.().textIssue)m.set({textIssue:false})
    alignText(layer,source,v,scale)
    dispose=trackSelection(host,layer.textDivs,v.rotation||0)
   }
   render().catch(()=>{if(!cancelled)m.set({textIssue:true,status:'文字层不可用。'})})
   return ()=>{
    cancelled=true
    dispose?.()
    try{layer?.cancel()}catch{}
    queueMicrotask(()=>{try{TextLayer.cleanup()}catch{}})
   }
  },[frame,s.focusId])
  return h('div',{ref:root,style:{position:'absolute',inset:0}},h('div',{className:'rd-text',ref:text}))
 }
 return {Layer}
}
