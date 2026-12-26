function readSelection(layer){
 const sel=layer.ownerDocument.getSelection()
 if(!sel||sel.rangeCount!==1||sel.isCollapsed||
    !layer.contains(sel.anchorNode)||!layer.contains(sel.focusNode))return null
 const text=sel.toString()
 if(!text.trim())return null
 const {startContainer,startOffset,endContainer,endOffset}=sel.getRangeAt(0)
 return {text,startContainer,startOffset,endContainer,endOffset}
}

function matches(a,b){
 return a&&b&&a.text===b.text&&a.startContainer===b.startContainer&&a.startOffset===b.startOffset&&
  a.endContainer===b.endContainer&&a.endOffset===b.endOffset
}

// One binding per committed reader session and painted frame. Never restore or
// clear a global selection: it may already belong to another pane.
export function bindSelection(paper,m,frame,show){
 const layer=paper.querySelector('.rd-text')
 if(!layer)return
 const doc=paper.ownerDocument,win=doc.defaultView
 const {path,page,focusId,viewRevision,version}=m.snapshot()
 const controller=new AbortController()
 const {signal}=controller
 let active=null,dismissed=null,drag=null
 function current(){
  if(signal.aborted||!layer.isConnected||paper.querySelector('.rd-text')!==layer)return false
  const s=m.snapshot()
  return s.visible&&!s.pagePending&&!s.loading&&s.path===path&&s.page===page&&s.version===version&&
   s.focusId===focusId&&s.viewRevision===viewRevision&&frame.doc===m.doc()&&frame.page===page&&
   frame.viewRevision===viewRevision&&(paper.checkVisibility?.({visibilityProperty:true,opacityProperty:true})??true)
 }
 function close(){
  dismissed=active
  active=null
  show(null)
 }
 function refresh(){
  if(signal.aborted||drag!==null)return
  const next=current()&&readSelection(layer)
  if(matches(next,dismissed)||matches(next,active))return
  dismissed=null
  if(!next){
   if(active){active=null;show(null)}
   return
  }
  active=next
  const {text}=next
  const valid=()=>active===next&&current()&&matches(next,readSelection(layer))
  function fail(message){
   if(valid())show({...actions,message})
  }
  function insert(translate){
    if(!valid())return
    let ok=false
    const selection={text,path,page}
    if(translate)selection.translate=true
    const rect=layer.getBoundingClientRect?.()
    if(rect?.width&&rect.height){
     const boxes=Array.from(doc.getSelection().getRangeAt(0).getClientRects(),r=>({
      x:(r.left-rect.left)/rect.width,y:(r.top-rect.top)/rect.height,w:r.width/rect.width,h:r.height/rect.height
     })).filter(r=>r.w>0&&r.h>0)
     m.quoteSpot={boxes,version}
    }
    try{ok=m.insertQuote?.(selection)===true}catch{}
    if(ok){if(active===next&&!signal.aborted)close()}
    else fail(m.t?'insertFailed':'未能加入对话，请重试或复制选文')
  }
  const actions={
   range:()=>valid()?doc.getSelection().getRangeAt(0):null,
   quote:()=>insert(false),
   translate:()=>insert(true),
   async copy(){
    if(!valid())return
    try{
     if(win.navigator.clipboard?.writeText)await win.navigator.clipboard.writeText(text)
     else if(!doc.execCommand?.('copy'))throw Error()
     if(valid()){close();m.copied?.()}
    }catch{fail(m.t?'copyFailed':'复制失败，请使用快捷键复制')}
   },
  }
  show(actions)
 }
 function start(e){
  if(e.button!==0||!paper.contains(e.target))return
  drag=e.pointerId
  if(active)close()
  dismissed=null
 }
 function finish(e){
  if(e.pointerId!==drag)return
  drag=null
  // Let the text layer finish adjusting the native range first.
  queueMicrotask(refresh)
 }
 function escape(e){
  if(e.key!=='Escape'||e.isComposing||!active||!current())return
  const popup=paper.parentElement.querySelector('.rd-selection')
  if(!popup||popup.style.visibility==='hidden'||!(paper.contains(e.target)||popup.contains(e.target)||
    (e.target===doc.body&&matches(active,readSelection(layer)))))return
  e.preventDefault()
  e.stopPropagation()
  if(popup.contains(e.target))paper.focus({preventScroll:true})
  close()
 }
 doc.addEventListener('pointerdown',start,{capture:true,signal})
 doc.addEventListener('pointerup',finish,{capture:true,signal})
 doc.addEventListener('pointercancel',finish,{capture:true,signal})
 win.addEventListener('blur',()=>{drag=null},{signal})
 doc.addEventListener('selectionchange',refresh,{signal})
 doc.addEventListener('keydown',escape,{capture:true,signal})
 return ()=>{controller.abort();active=null;show(null)}
}

export function selectionPosition(rects,box,width,height,zoom){
 let left=box.right,right=box.left,top=box.bottom,bottom=box.top
 for(const r of rects){
  if(r.right<=r.left||r.bottom<=r.top||r.right<=box.left||r.left>=box.right||r.bottom<=box.top||r.top>=box.bottom)continue
  left=Math.min(left,Math.max(box.left,r.left))
  right=Math.max(right,Math.min(box.right,r.right))
  top=Math.min(top,Math.max(box.top,r.top))
  bottom=Math.max(bottom,Math.min(box.bottom,r.bottom))
 }
 if(left>=right||top>=bottom)return null
 const x=Math.max(box.left+4,Math.min((left+right-width)/2,box.right-width-4))
 const maxY=box.bottom-height-4,minY=box.top+4
 if(maxY<minY)return null
 const above=top-height-6,below=bottom+6
 const candidates=[above,below]
 if(zoom)candidates.push(zoom.top-height-6,zoom.bottom+6)
 for(const y of candidates){
  if(y<minY||y>maxY||y<bottom&&y+height>top)continue
  if(zoom&&y<zoom.bottom&&y+height>zoom.top)continue
  return {x,y}
 }
 // A full-height selection leaves no free row. Keep both actions reachable.
 return {x,y:above>=minY?above:minY}
}

export function followSelection(paper,popup,actions,zoomVisible){
 const main=paper.parentElement
 function place(){
  const range=actions.range()
  const {left,top}=paper.getBoundingClientRect()
  const box={left,top,right:left+paper.clientWidth,bottom:top+paper.clientHeight}
  popup.style.maxWidth=Math.max(0,paper.clientWidth-8)+'px'
  popup.dataset.compact=paper.clientWidth<245?'icons':paper.clientWidth<310?'short':'full'
  const zoom=zoomVisible&&main.querySelector('.rd-fit-page')?.getBoundingClientRect()
  const point=range&&selectionPosition(range.getClientRects(),box,popup.offsetWidth,popup.offsetHeight,zoom)
  popup.style.visibility=point?'visible':'hidden'
  if(!point)return
  const origin=main.getBoundingClientRect()
  popup.style.left=point.x-origin.left+'px'
  popup.style.top=point.y-origin.top+'px'
 }
 place()
 const observer=new ResizeObserver(place)
 observer.observe(paper)
 observer.observe(popup)
 paper.addEventListener('scroll',place)
 return ()=>{observer.disconnect();paper.removeEventListener('scroll',place)}
}
