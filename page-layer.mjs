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
export function makePanels(React,TextLayer){
 const {createElement:h,useRef,useEffect}=React
 // s.focusId changes when a new document is committed; frame changes per rendered page.
 function Layer({m,s,frame}){
  const root=useRef(),text=useRef(),v=frame.view
  useEffect(()=>{
   let cancelled=false,layer
   const node=text.current
   if(!node)return
   node.replaceChildren()
   node.style.setProperty('--total-scale-factor',String(v.scale*v.userUnit||v.scale))
   async function render(){
    const content=await frame.pdfPage.getTextContent()
    if(cancelled)return
    if(!content.items?.some(item=>item.str?.trim())){
     m.set({status:'这一页没有可提取的文字。'})
     return
    }
    layer=new TextLayer({textContentSource:withoutOverprint(content),container:node,viewport:v})
    await layer.render()
   }
   render().catch(()=>{if(!cancelled)m.set({status:'文字层不可用。'})})
   return ()=>{
    cancelled=true
    try{layer?.cancel()}catch{}
    queueMicrotask(()=>{try{TextLayer.cleanup()}catch{}})
   }
  },[frame,s.focusId])
  return h('div',{ref:root,style:{position:'absolute',inset:0}},h('div',{className:'rd-text',ref:text}))
 }
 return {Layer}
}
