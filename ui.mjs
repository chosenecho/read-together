import {bindSelection,followSelection} from './selection-ui.mjs'
import {makePanels,layerCSS} from './page-layer.mjs'
import {renderPDFPage} from './page-render.mjs'
import {steppedZoom,captureZoomAnchor,restoreZoomAnchor,wheelZoom} from './view-controls.mjs'
export function createReaderUI(React,ZoomControls,model,show,TextLayer,primitives={}){
 const {Layer}=makePanels(React,TextLayer)
 const {createElement:h,useEffect,useRef,useState,useSyncExternalStore}=React
  const {Modal,Button}=primitives
 const css=`
.rd{--bg:var(--dsw-alias-bg-base,Canvas);--line:var(--dsw-alias-border-l1,#8885);--hover:var(--dsw-alias-interactive-bg-hover,#8882);--accent:var(--dsw-alias-link,LinkText);--shadow:var(--dsw-elevation-panel,0 4px 20px #0002);height:100%;display:flex;flex-direction:column;min-width:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,CanvasText);background:var(--bg);container-type:inline-size;position:relative;isolation:isolate}
.rd *{box-sizing:border-box;min-width:0}.rd :is(button,input,select,textarea){font:inherit;color:inherit}.rd button,.rd-group,.rd-bar,.rd-foot,.rd-row{display:flex;align-items:center;gap:4px}
.rd button{justify-content:center;gap:6px;min-height:32px;min-width:32px;padding:4px 8px;border:0;border-radius:6px;background:transparent;cursor:pointer;white-space:nowrap}
.rd button:hover:not(:disabled),.rd button:is([aria-pressed=true],[aria-expanded=true],[aria-current=page]){background:var(--hover)}.rd button:active:not(:disabled){box-shadow:inset 0 0 0 1px currentColor}.rd button:disabled{opacity:.4;cursor:default}.rd :focus-visible{outline:2px solid currentColor;outline-offset:-2px}.rd svg{width:16px;height:16px;flex:none}
.rd :is(input,select,textarea){background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:5px 8px}.rd select{padding-inline:4px}.rd input.rd-page{width:46px;text-align:center;padding-inline:2px}.rd small,.rd-muted{font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}
.rd-bar{padding:8px;gap:8px;border-bottom:1px solid var(--line);flex-wrap:wrap}.rd-group{gap:2px;flex-wrap:wrap}.rd-tools{margin-left:auto}.rd-bar small{font-variant-numeric:tabular-nums;white-space:nowrap}.rd-zoom-float{display:contents}.rd .rd-doc-zoom{left:calc(50% - 28px);bottom:48px}.rd .rd-fit-page{position:absolute;z-index:4;left:calc(50% + 39px);bottom:48px;min-width:56px;min-height:32px;padding:4px 10px;border:0.5px solid var(--line);border-radius:999px;background:var(--dsw-alias-bg-layer-1,var(--bg));box-shadow:var(--shadow);opacity:0;visibility:hidden;pointer-events:none;transform:translateY(16px) scale(.98);transition:opacity 160ms ease-in,transform 160ms cubic-bezier(.4,0,1,1),visibility 0s linear 160ms}.rd .rd-fit-page[data-visible=true]{opacity:1;visibility:visible;pointer-events:auto;transform:none;transition:opacity 140ms ease-out,transform 180ms cubic-bezier(.22,1,.36,1),visibility 0s}
.rd-selection{position:absolute;z-index:2;visibility:hidden;user-select:none;padding:3px;border:1px solid var(--line);border-radius:12px;background:var(--dsw-alias-button-floating-fill,var(--bg));box-shadow:var(--shadow);width:max-content}
.rd-selection .rd-row{gap:3px;justify-content:center}
.rd-selection button+button{position:relative}
.rd-selection button+button::before{content:"";position:absolute;left:-2px;top:50%;transform:translateY(-50%);height:16px;width:1px;background:var(--line)}
.rd-selection [role=alert]{padding:3px 6px;font-size:12px;overflow-wrap:anywhere}
.rd-selection[data-compact=short] button:last-child .rd-label{display:none}
.rd-selection[data-compact=icons] .rd-label{display:none}
.rd-menu{position:absolute;right:8px;top:46px;z-index:5;max-height:calc(100% - 48px);max-width:calc(100% - 16px);overflow:auto;display:grid;gap:4px;padding:8px;border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);background:var(--dsw-alias-bg-popup,var(--bg))}.rd-menu>button{justify-content:flex-start}
.rd-main{flex:1;min-height:0;position:relative;display:flex;overflow:hidden}.rd-paper{flex:1;overflow:auto;overflow-anchor:none;scrollbar-gutter:stable;padding:16px;background:color-mix(in srgb,currentColor 4%,transparent)}.rd-sheet{position:relative;width:max-content;margin:auto}.rd canvas{display:block;max-width:none;box-shadow:var(--shadow)}
.rd-side{width:264px;max-width:100%;overflow:auto;border-right:1px solid var(--line);padding:0 12px 16px;background:var(--bg);flex:none;overflow-wrap:anywhere}.rd-side header{position:sticky;top:0;background:var(--bg);justify-content:space-between;padding:8px 0;z-index:1}.rd-side h3{font-size:14px;margin:0}.rd-side form,.rd label{display:flex;flex-direction:column;gap:8px}.rd label{gap:4px}.rd-result{padding:8px 0;border-bottom:1px solid var(--line)}.rd-result p{margin:4px 8px;white-space:pre-wrap}.rd button.rd-item{justify-content:flex-start;width:100%;white-space:normal;text-align:left;overflow-wrap:anywhere}.rd button[aria-current=page]{box-shadow:inset 3px 0 var(--accent);font-weight:600}.rd-side .rd-row>.rd-item{flex:1 1 0;width:0}.rd-side .rd-row>button[aria-label="书签更多操作"]{flex:0 0 32px;width:32px;padding:4px}.rd-side button[aria-label="书签更多操作"] .rd-label{display:none}.rd-side ul{padding:0;list-style:none;margin:0}.rd-side ul ul{margin-left:12px;border-left:1px solid var(--line)}.rd-side summary{cursor:pointer;padding:6px}
.rd-foot{min-height:36px;padding:4px 8px;border-top:1px solid var(--line);font-size:12px;flex-wrap:wrap;overflow-wrap:anywhere}.rd-status{flex:1 1 100px}.rd-error{color:var(--dsw-alias-state-error-primary,inherit);font-weight:600}.rd-empty{margin:auto;max-width:300px;text-align:center;padding:40px 16px}.rd-empty h2{font-size:18px;font-weight:500}.rd-empty button{margin:auto}.rd button.rd-primary{border:1px solid var(--line)}.rd-mask{display:none}
@container (max-width:990px){.rd-bar .rd-label{display:none}}
@container (max-width:620px){.rd-side{position:absolute;inset:0 auto 0 0;z-index:3;width:min(300px,90%);box-shadow:var(--shadow)}.rd-mask{display:block;position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,#0005);z-index:2}.rd-bar{gap:2px;padding:8px 4px}.rd-paper{padding:12px}.rd-group{gap:0}}

.rd button:not(.dd-swatch){font:inherit;border-radius:9px;cursor:pointer;color:inherit;border:0;background:transparent}
.rd button:not(.dd-swatch):enabled:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rd button:disabled{cursor:default;opacity:.5}
.rd :is(button,input):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:-2px}
.rd :is(.rd-side input,.rd-side textarea,.rd-side select,.rd-menu input,.rd-menu textarea,.rd-menu select){box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:8px 12px;width:100%;height:40px}
.rd :is(.rd-primary):not(.dd-swatch){background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);padding:0 16px;min-height:36px;font-weight:500}
.rd :is(.rd-primary):not(.dd-swatch):hover:enabled{background:var(--dsw-alias-button-primary-hover)}
.rd-empty{text-align:center;margin:auto;width:min(100%,340px);font-size:14px;line-height:1.55}
.rd-empty>svg{display:block;margin:auto;color:var(--dsw-alias-label-secondary);width:34px;height:34px}
.rd-empty h2{margin:14px 0 6px;font-size:20px;font-weight:600}

.rd-menu{background:var(--dsw-alias-button-floating-fill);border-radius:14px;box-shadow:var(--dsw-elevation-panel)}
.rd-paper:has(.rd-empty){display:flex;background:var(--bg);scrollbar-gutter:auto}
.rd-empty{width:min(100%,478px);max-width:none;padding:24px 0;flex:none}
.rd-picker{text-align:left;font-size:13px;line-height:1.5}
.rd-empty .rd-picker{margin-top:20px}
.rd-picker .rd-row{gap:8px;margin-bottom:6px}
.rd-picker .rd-row button{margin:0 0 0 auto}
.rd-picker .rd-find{position:relative;margin-bottom:8px}
.rd-find>svg{position:absolute;left:12px;top:12px;color:var(--dsw-alias-label-secondary,inherit);pointer-events:none}
.rd .rd-picker input[type=search]{width:100%;height:40px;padding:8px 12px 8px 36px;border:1px solid var(--dsw-alias-border-l2,var(--line));border-radius:10px;background:var(--dsw-alias-bg-layer-1,var(--bg))}
.rd button.rd-file{width:100%;white-space:normal;text-align:left;gap:10px;padding:10px 8px;overflow-wrap:anywhere}
.rd-file>svg{width:20px;height:20px;color:var(--dsw-alias-label-secondary,inherit)}
.rd-file>span{flex:1}.rd-file small{display:block;margin-top:2px}
.rd-file>small{flex:none}.rd .rd-picker button.rd-file[aria-current=true]{background:var(--hover)}
.rd-picker .rd-message{text-align:center;padding:20px 0}.rd-message button{margin:6px auto}
.rd-side .rd-file{padding-inline:4px;gap:6px}
.rd:has(.rd-empty) .rd-bar{display:none}
.rd textarea{min-height:84px;resize:vertical}.rd :is(input,textarea,select):disabled{opacity:.5;cursor:default}.rd :is(input,textarea,select)[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.rd :is(input,textarea,select):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}@media(pointer:coarse){.rd button{min-height:40px}}
@media (hover:none),(pointer:coarse){.rd .rd-fit-page{opacity:1;pointer-events:auto;transform:none}}
`

 const icons={translate:'M2 5h13 M8.5 2v3 M12 5C11 11 7 15 2 17 M5 9c1.5 3 3.5 5 6 6 M12 21l5-12 5 12 M14 17h6',quote:'M4 6h6v6c0 4-2 6-6 7l3-6H4z M14 6h6v6c0 4-2 6-6 7l3-6h-3z',copy:'M9 9h12v12H9z M15 6V3H3v12h3',file:'M5 2h9l6 6v14H5z M14 2v6h6 M9 13h7 M9 17h5',refresh:'M20 10a8 8 0 1 0-1 7 M20 4v6h-6',book:'M12 6C9 4 6 4 2 5v14q6-2 10 0 4-2 10 0V5q-6-1-10 1v13',prev:'m15 18-6-6 6-6',next:'m9 18 6-6-6-6',search:'M21 21l-5-5 M19 10a9 9 0 1 1-18 0 9 9 0 0 1 18 0',bookmark:'M6 3h12v18l-6-4-6 4z',open:'M3 7h7l2-3h9v15H3z',close:'m6 6 12 12 M6 18 18 6',outline:'M8 5h13 M8 12h13 M8 19h13 M3 5h1 M3 12h1 M3 19h1',more:'M5 12h1 M11 12h1 M17 12h1'}
 const icon=name=>h('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:icons[name]}))
 function SelectionActions({box,m,frame,zoomVisible,button}){
  const popup=useRef(),[actions,showActions]=useState(null)
  React.useLayoutEffect(()=>bindSelection(box.current,m,frame,showActions),[box,m,frame])
  React.useLayoutEffect(()=>{
   if(actions&&popup.current)return followSelection(box.current,popup.current,actions,zoomVisible)
  },[box,actions,zoomVisible])
  if(!actions)return null
  return h('div',{ref:popup,className:'rd-selection',role:'group','aria-label':'选文操作',
   onMouseDown:e=>e.preventDefault()},
   h('div',{className:'rd-row'},button('引用',actions.quote,'quote'),button('翻译',actions.translate,'translate'),button('复制',actions.copy,'copy')),
   actions.message&&h('div',{role:'alert'},actions.message))
 }
 function PDFPicker({m,path,disabled,choose}){
  const [query,setQuery]=useState(''),[revision,refresh]=useState(0)
  const [result,setResult]=useState({files:[],loading:true})
  useEffect(()=>{
   const controller=new AbortController(),{signal}=controller
   setResult(prev=>({...prev,loading:true,error:false}))
   m.call('list',{currentPath:path},signal).then(data=>{
    if(!signal.aborted)setResult({files:Array.isArray(data?.files)?data.files:[],skipped:data?.skipped||0})
   }).catch(()=>{if(!signal.aborted)setResult({files:[],error:true})})
   return ()=>controller.abort()
  },[m,path,revision])
  const filter=query.trim().toLowerCase().replaceAll(String.fromCharCode(92),'/')
  const files=result.files.filter(file=>file.path.toLowerCase().includes(filter))
  const retry=()=>refresh(n=>n+1)
  let message
  if(result.error)message=['无法读取工作区文件。',h('button',{type:'button',onClick:retry},'重试')]
  else if(result.loading&&!files.length)message=['正在查找 PDF…']
  else if(!result.files.length)message=[result.skipped?'可访问的目录中暂无 PDF':'工作区中暂无 PDF',h('p',{className:'rd-muted'},'将 PDF 放入当前工作区后，点击刷新。')]
  else if(!files.length)message=['没有匹配的 PDF',h('button',{type:'button',onClick:()=>setQuery('')},'清除搜索')]
  return h('div',{className:'rd-picker'},
   h('div',{className:'rd-row'},!path&&h('strong',null,'工作区 PDF'),
    h('small',{'aria-live':'polite'},result.loading?'查找中…':result.error?'':files.length+' 份'),
    h('button',{type:'button',onClick:retry,disabled:!!result.loading,'aria-label':'刷新 PDF 列表',title:'刷新 PDF 列表'},icon('refresh'))),
   h('div',{className:'rd-find'},icon('search'),h('input',{type:'search','aria-label':'搜索文件名或目录',placeholder:'搜索文件名或目录',value:query,onChange:e=>setQuery(e.target.value)})),
   !!result.skipped&&h('small',null,'有 '+result.skipped+' 个目录无法读取'),
   message&&h('div',{className:'rd-message'},...message),
   files.map(file=>{
    const split=file.path.lastIndexOf('/'),name=file.path.slice(split+1),dir=split<0?'工作区根目录':file.path.slice(0,split)
    const size=!Number.isFinite(file.size)?'':file.size>=1048576?(file.size/1048576).toFixed(1)+' MiB':Math.ceil(file.size/1024)+' KiB'
    const note=file.tooLarge?'超过 64 MiB':file.current?'阅读中':''
    return h('button',{type:'button',key:file.path,title:file.path,className:'rd-file',disabled:disabled||file.tooLarge,'aria-current':file.current||undefined,onClick:()=>choose(file)},
     icon('file'),h('span',null,name,h('small',null,[dir,note||path&&size].filter(Boolean).join(' · '))),!path&&size&&h('small',null,size))
   }))
 }
 return function Reader({sessionId}){
  const m=model(sessionId),s=useSyncExternalStore(m.subscribe,m.snapshot),root=useRef(),box=useRef(),canvas=useRef(),sheet=useRef(),trigger=useRef(),jump=useRef(),aside=useRef(),menuBox=useRef(),menuTrigger=useRef(),painted=useRef(),zoomAnchor=useRef(null),pendingWheel=useRef(null),zoomHide=useRef(0)
   const [frame,setFrame]=useState(null),[size,setSize]=useState([0,0]),[narrow,setNarrow]=useState(false),[title,setTitle]=useState(''),[note,setNote]=useState(''),[editing,setEditing]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[menu,setMenu]=useState(null),[deleteTarget,setDeleteTarget]=useState(null),[renderError,setRenderError]=useState(''),[revision,setRevision]=useState(0),[rendering,setRendering]=useState(false),[zoomVisible,setZoomVisible]=useState(false),[zoomControlActive,setZoomControlActive]=useState(false),[zoomPageActive,setZoomPageActive]=useState(false)
   const deleteInFlight=useRef(false)
  const work=async fn=>{setError('');setBusy(true);try{return await fn()}catch(e){setError(e?.message||String(e))}finally{setBusy(false)}}
  const dismissMenu=(focus=true)=>{setMenu(null);if(focus)menuTrigger.current?.focus()}
  const close=()=>{
   if(s.panel==='save'){
    const id=editing?.id
    setEditing(null);setError('');m.set({panel:'bookmarks'})
    globalThis.requestAnimationFrame?.(()=>{
     const parent=aside.current
     const target=id?Array.from(parent?.querySelectorAll('[data-bookmark-id]')??[]).find(el=>el.dataset.bookmarkId===id):null
     ;(target??parent?.querySelector('button[aria-label="新增书签"]'))?.focus()
    })
    return
   }
   m.set({panel:null});if(trigger.current?.isConnected)trigger.current.focus()}
  const panel=(name,e)=>{trigger.current=e?.currentTarget||trigger.current;setMenu(null);m.set({panel:s.panel===name?null:name})}
  const toggleMenu=(id,e)=>{menuTrigger.current=e.currentTarget;setMenu(menu===id?null:id)}
   const restoreDeleteFocus=()=>{const el=menuTrigger.current;if(el?.isConnected){el.focus();return}aside.current?.querySelector('button[aria-label="新增书签"]')?.focus()}
   const closeDeleteConfirm=()=>{setDeleteTarget(null);if(globalThis.requestAnimationFrame)requestAnimationFrame(restoreDeleteFocus);else restoreDeleteFocus()}
  const button=(label,fn,ic,disabled=false,extra={})=>h('button',{type:'button',onClick:fn,disabled,title:label,'aria-label':label,...extra},ic&&icon(ic),h('span',{className:ic?'rd-label':undefined},label))
  const locate=(page,meta={})=>m.locate(page,meta)
  const bookmarks=async(target=m.snapshot())=>{const r=await m.call('bookmark',{args:{action:'bookmark_list',path:target.path},view:target});if(m.snapshot().path===target.path)m.set({bookmarks:Array.isArray(r?.bookmarks)?r.bookmarks:[]});return r?.bookmarks??[]}
  const bookmark=async(args,target=m.snapshot())=>{const r=await m.call('bookmark',{args:{path:target.path,...args},view:target});try{await bookmarks(target)}catch{return {...r,refreshFailed:true}}return r}
  useEffect(()=>{
   const element=root.current
   if(!element)return
   let visible
   function check(){
    const shown=element.getClientRects().length>0&&element.clientWidth>0&&element.clientHeight>0&&
     (element.checkVisibility?.({visibilityProperty:true,opacityProperty:true})??true)
    if(visible===shown)return
    const first=visible===undefined
    visible=shown
    if(first&&!shown)return
    void Promise.resolve(m.panelVisibility(shown)).catch(e=>setError(e.message))
   }
   const resize=new ResizeObserver(check),attrs=new MutationObserver(check)
   resize.observe(element)
   for(let node=element;node;node=node.parentElement)attrs.observe(node,{attributes:true,attributeFilter:['hidden','style','class','aria-hidden']})
   check()
   return()=>{resize.disconnect();attrs.disconnect()}
  },[m])
  useEffect(()=>{if(jump.current)jump.current.value=s.page},[s.page,s.path])
  useEffect(()=>{const o=new ResizeObserver(xs=>{for(const x of xs){if(x.target===box.current){setSize([x.contentRect.width,x.contentRect.height]);m.setLayout?.({width:x.contentRect.width,height:x.contentRect.height})}if(x.target===root.current){const narrow=x.contentRect.width<=620;setNarrow(narrow);m.setLayout?.({narrow})}}});if(box.current)o.observe(box.current);if(root.current)o.observe(root.current);return()=>o.disconnect()},[m])
  useEffect(()=>{if(!s.panel)return;const el=aside.current?.querySelector('input,textarea,button');if(el&&(root.current?.contains(document.activeElement)||document.activeElement===document.body))el.focus()},[s.panel])
  useEffect(()=>{if(menu)menuBox.current?.querySelector('button,input')?.focus()},[menu])
  useEffect(()=>{if(!menu)return;const outside=e=>{if(!menuBox.current?.contains(e.target)&&!menuTrigger.current?.contains(e.target))setMenu(null)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[menu])
   useEffect(()=>{setEditing(null);setError('');setMenu(null);setDeleteTarget(null);deleteInFlight.current=false},[s.path])
  useEffect(()=>{if(!s.total)return;setZoomVisible(true);clearTimeout(zoomHide.current);zoomHide.current=setTimeout(()=>{zoomHide.current=0;setZoomVisible(false)},900);return()=>clearTimeout(zoomHide.current)},[s.path,s.zoom,s.fit])
  // Paint frames prepared by the navigation model. Zoom and layout changes
  // use the same renderer without changing the current page.
  useEffect(()=>{const doc=m.doc(),el=box.current,c=canvas.current;if(!s.visible||!doc||!el||!c||!size[0]||!size[1])return
   const before=painted.current,same=before?.doc===doc&&before.page===s.page,anchor={left:el.scrollLeft,top:el.scrollTop,width:before?.width||1,height:before?.height||1}
   function paint(next){const width=next.viewport.width,height=next.viewport.height;c.width=next.canvas.width;c.height=next.canvas.height;c.style.width=width+'px';c.style.height=height+'px';c.getContext('2d').drawImage(next.canvas,0,0);c.setAttribute('aria-label','PDF 第 '+next.page+' 页');painted.current={doc,page:next.page,width,height,scale:next.viewport.scale};setFrame({doc,viewRevision:s.viewRevision,page:next.page,view:next.viewport,pdfPage:next.pdfPage});const wanted=zoomAnchor.current;if(same&&wanted?.doc===doc&&wanted.page===next.page){restoreZoomAnchor(el,c,wanted.anchor);zoomAnchor.current=null}else if(same){el.scrollLeft=anchor.left*width/anchor.width;el.scrollTop=anchor.top*height/anchor.height}else{if(wanted)zoomAnchor.current=null;el.scrollLeft=0;el.scrollTop=0}setRendering(false);setRenderError('');m.painted?.(s.viewRevision)}
   const prepared=m.frame?.()
   if(prepared&&prepared.doc===doc&&prepared.page===s.page&&prepared.zoom===s.zoom&&prepared.fit===s.fit&&prepared.width===size[0]&&prepared.height===size[1]&&prepared.narrow===narrow){try{paint(prepared)}catch(e){setRenderError(e.message);m.painted?.(s.viewRevision,e)}return}
   if(!size[0])return
   const controller=new AbortController()
   setRendering(true);setRenderError('')
   void renderPDFPage({doc,page:s.page,zoom:s.zoom,fit:s.fit,width:size[0],height:size[1],narrow,signal:controller.signal}).then(next=>{if(!controller.signal.aborted)paint(next)}).catch(e=>{if(!controller.signal.aborted&&e.name!=='RenderingCancelledException'&&e.name!=='AbortError'){zoomAnchor.current=null;setRenderError(e.message||String(e));setRendering(false);m.painted?.(s.viewRevision,e)}})
   return()=>controller.abort()
  },[s.viewRevision,s.visible,s.path,s.version,s.page,s.zoom,s.fit,m.doc(),size[0],size[1],narrow,revision])
  const submitJump=e=>{e.preventDefault();const n=Number(jump.current.value.trim());if(!Number.isInteger(n)||n<1||n>s.total){setError('请输入 1–'+s.total+' 之间的文件页序');jump.current.setAttribute('aria-invalid','true');return}jump.current.removeAttribute('aria-invalid');void work(()=>locate(n,{source:'page-input'}))}
  const logicalZoom=s.fit==='actual'?s.zoom:(frame?.view?.scale||1)
  const centerPoint=()=>{const r=box.current?.getBoundingClientRect();return r?{clientX:r.left+r.width/2,clientY:r.top+r.height/2}:null}
  const captureTarget=(clientX,clientY)=>{const now=m.snapshot(),el=box.current,page=canvas.current,doc=m.doc();if(!now.total||!el||!page||!doc)return null;return {doc,page:now.page,anchor:captureZoomAnchor(el,page,clientX,clientY)}}
  const changeView=(options,point)=>{setZoomVisible(true);if(point){const target=captureTarget(point.clientX,point.clientY);if(target)zoomAnchor.current=target}return work(()=>m.view(options))}
  const changeZoom=value=>changeView({zoom:value},centerPoint())
  const fitView=fit=>changeView({fit},centerPoint())
  const zoomControls=s.total?[
   h(ZoomControls,{key:'zoom',className:'rd-doc-zoom',zoom:logicalZoom,fit:{label:'适合宽度',selected:s.fit==='width',onSelect:()=>void fitView('width')},labels:{controls:'缩放',out:'缩小',into:'放大',menu:'缩放比例',value:value=>Math.round(value)+'%'},visible:zoomVisible||zoomControlActive||zoomPageActive,onZoom:value=>void changeZoom(value),onActiveChange:setZoomControlActive}),
   h('button',{key:'page',type:'button',className:'rd-fit-page',title:'整页显示','aria-label':'整页显示','aria-pressed':s.fit==='page','data-visible':zoomVisible||zoomControlActive||zoomPageActive||undefined,disabled:!s.total,onClick:()=>void fitView('page'),onPointerEnter:()=>setZoomPageActive(true),onPointerLeave:e=>{if(document.activeElement!==e.currentTarget)setZoomPageActive(false)},onFocus:()=>setZoomPageActive(true),onBlur:()=>setZoomPageActive(false)},'整页'),
  ]:null
  const selection=frame&&frame.doc===m.doc()&&frame.page===s.page&&frame.viewRevision===s.viewRevision&&
   s.visible&&!s.loading&&!s.pagePending&&!rendering&&!renderError&&!(narrow&&s.panel)&&
   h(SelectionActions,{key:sessionId,box,m,frame,button,zoomVisible:zoomVisible||zoomControlActive||zoomPageActive})
  const activeChapter=s.panel==='outline'?m.activeChapter():null
  const outline=(items,depth=0)=>h('ul',null,(items||[]).map((x,i)=>h('li',{key:i},h('div',{className:'rd-row'},button(x.title||'未命名章节',()=>work(async()=>{await locate(x.page,{source:'outline'});if(narrow)close()}),null,!Number.isInteger(x.page),{className:'rd-item','aria-current':x===activeChapter?'page':undefined}),Number.isInteger(x.page)&&h('small',null,x.page)),x.items?.length&&depth<30?h('details',{open:true},h('summary',null,'子章节'),outline(x.items,depth+1)):null)))
  let side=null
  const picker=h(PDFPicker,{key:sessionId,m,path:s.path,disabled:busy||!!s.loading,choose:file=>{
   if(file.current){close();return}
   void work(()=>m.open(file.path,()=>{
    if(m.snapshot().panel==='open')close()
    return show(sessionId)
   }))
  }})
  if(s.panel==='open')side=picker
  if(s.panel==='outline')side=s.outline?.length?outline(s.outline):h('p',{className:'rd-muted'},busy?'读取目录中…':'无内嵌目录')
   if(s.panel==='bookmarks')side=h('div',null,button('新增书签',()=>{setEditing({page:s.page,path:s.path});setTitle('第 '+s.page+' 页');setNote('');m.set({panel:'save'})},'bookmark'),s.bookmarks?.length?s.bookmarks.map(b=>h('article',{key:b.id,className:'rd-result'},h('div',{className:'rd-row'},button(b.title+' · 第 '+b.page+' 页',()=>work(async()=>{await m.run({action:'bookmark_open',id:b.id},m.snapshot(),()=>show(sessionId));if(narrow)close()}),null,false,{className:'rd-item','aria-current':b.page===s.page?'page':undefined}),button('书签更多操作',e=>toggleMenu(b.id,e),'more',false,{'aria-expanded':menu===b.id,'data-bookmark-id':b.id})),b.note&&h('p',{className:'rd-muted'},b.note))):h('p',{className:'rd-muted'},'暂无书签'))
  if(s.panel==='save')side=h('form',{onSubmit:e=>{e.preventDefault();void work(async()=>{const target=editing?.path||s.path;const saved=await bookmark({action:editing?.id?'bookmark_update':'bookmark_add',id:editing?.id,page:editing?.page,expected:editing?.id?editing:undefined,path:target,title,note});if(m.snapshot().path===target)m.set({panel:'bookmarks',status:saved.refreshFailed?'书签已保存，列表刷新失败，请重新打开书签面板。':'书签已保存'});setEditing(null)})}},h('label',null,'书签标题',h('input',{'aria-label':'书签标题',value:title,onChange:e=>setTitle(e.target.value),required:true,maxLength:200})),h('label',null,'备注（可选）',h('textarea',{'aria-label':'书签备注',value:note,onChange:e=>setNote(e.target.value),rows:4,maxLength:2000})),h('small',null,'文件页序 · 第 '+(editing?.page||s.page)+' 页'),h('button',{type:'submit',className:'rd-primary',disabled:busy},'保存书签'))
  const chosen=s.bookmarks?.find(b=>b.id===menu)
  let popup=null
   if(chosen)popup=h('div',null,button('编辑',()=>{setEditing({...chosen,path:s.path});setTitle(chosen.title);setNote(chosen.note||'');dismissMenu(false);m.set({panel:'save'})}),button('删除',()=>{const target={...chosen,path:s.path};dismissMenu();setDeleteTarget(target)},null,busy))
   const confirmDelete=()=>{const target=deleteTarget;if(!target||busy||deleteInFlight.current)return;deleteInFlight.current=true;void work(async()=>{await bookmark({action:'bookmark_remove',id:target.id},target);menuTrigger.current=null;closeDeleteConfirm()}).finally(()=>{deleteInFlight.current=false})}
  const keyDown=e=>{if(e.key==='Escape'){if(menu){e.preventDefault();e.stopPropagation();dismissMenu();return}if(s.panel){e.preventDefault();e.stopPropagation();close();return}}
   if(e.key==='Tab'&&((s.panel&&narrow)||menu)){const scope=menu?menuBox.current:aside.current,els=[...(scope?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')||[])].filter(el=>el.getClientRects().length),first=els[0],last=els.at(-1);if(els.length&&(e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last)){e.preventDefault();(e.shiftKey?last:first).focus()}return}
   if(e.defaultPrevented||e.altKey||e.isComposing||!e.target.closest?.('.rd-paper')||e.target.closest('input,textarea,select,button,summary,[contenteditable]:not([contenteditable=false])')||(s.panel&&narrow)||menu||!s.total)return
   const modifier=e.ctrlKey||e.metaKey,zoomIn=e.key==='+'||(modifier&&e.key==='='),zoomOut=e.key==='-',reset=modifier&&e.key==='0'
   if(zoomIn||zoomOut||reset){e.preventDefault();void (reset?changeZoom(1):changeZoom(steppedZoom(logicalZoom,zoomOut?-1:1)));return}
   if(modifier||e.shiftKey)return
   const actions={ArrowLeft:()=>locate(s.page-1,{source:'keyboard'}),PageUp:()=>locate(s.page-1,{source:'keyboard'}),ArrowRight:()=>locate(s.page+1,{source:'keyboard'}),PageDown:()=>locate(s.page+1,{source:'keyboard'}),Home:()=>locate(1,{source:'keyboard'}),End:()=>locate(s.total,{source:'keyboard'})};if(actions[e.key]){e.preventDefault();void work(actions[e.key])}}
  useEffect(()=>{const el=box.current;if(!el)return;let frame=0;const wheel=e=>{if(!e.ctrlKey)return;const now=m.snapshot();if(!now.visible||!now.total)return;let pending=pendingWheel.current;const current=pending?.zoom??(now.fit==='actual'?now.zoom:painted.current?.scale||1);const point=pending?.point??captureTarget(e.clientX,e.clientY);if(!point)return;e.preventDefault();e.stopPropagation();const zoom=wheelZoom(current,e.deltaY,e.deltaMode,el.clientHeight||1);if(pending){pending.zoom=zoom}else{pending=pendingWheel.current={zoom,point};const anchor=zoomAnchor.current;if(!anchor||anchor.doc!==point.doc||anchor.page!==point.page)zoomAnchor.current=point}setZoomVisible(true);if(!frame)frame=requestAnimationFrame(()=>{frame=0;const next=pendingWheel.current;pendingWheel.current=null;if(next)void changeView({zoom:next.zoom})})};el.addEventListener('wheel',wheel,{passive:false});return()=>{el.removeEventListener('wheel',wheel);if(frame)cancelAnimationFrame(frame);pendingWheel.current=null}},[m])
  const syncFailed=typeof s.syncStatus==='string'?/error|fail|失败|未同步/i.test(s.syncStatus):s.syncStatus?.error||s.syncStatus?.status==='error'
   const deleteModal=deleteTarget&&Modal&&Button?h(Modal,{open:true,title:'删除书签',closeLabel:'关闭',onClose:closeDeleteConfirm,description:'此操作将删除该书签。',footer:h('div',{className:'rd-row'},h(Button,{variant:'outline',onClick:closeDeleteConfirm},'取消'),h(Button,{variant:'primary',disabled:busy||deleteInFlight.current,onClick:confirmDelete},busy||deleteInFlight.current?'删除中…':'删除'))},h('p',null,deleteTarget.title+' · 第 '+deleteTarget.page+' 页')):null
   return h('section',{ref:root,className:'rd','aria-label':'PDF 阅读器',onKeyDown:keyDown},h('style',null,css+layerCSS),h('div',{className:'rd-bar',role:'toolbar','aria-label':'阅读操作'},h('form',{className:'rd-group',onSubmit:submitJump,'aria-label':'页码导航'},button('上一页',()=>work(()=>locate(s.page-1,{source:'toolbar'})),'prev',!s.total||s.page===1),h('input',{key:s.path,ref:jump,className:'rd-page','aria-label':'页码',defaultValue:s.page,inputMode:'numeric',onBlur:()=>{if(jump.current){jump.current.value=m.snapshot().page;jump.current.removeAttribute('aria-invalid')}},disabled:!s.total}),h('small',null,'/ '+s.total),button('下一页',()=>work(()=>locate(s.page+1,{source:'toolbar'})),'next',!s.total||s.page===s.total)),h('div',{className:'rd-group rd-tools',role:'group','aria-label':'阅读辅助'},button('切换 PDF',e=>panel('open',e),'open',!s.total,{'aria-pressed':s.panel==='open'}),button('目录',e=>{panel('outline',e);if(s.panel!=='outline')void work(()=>m.outline?.())},'outline',!s.total,{'aria-pressed':s.panel==='outline'}),button('书签',e=>{panel('bookmarks',e);if(s.panel!=='bookmarks')void work(bookmarks)},'bookmark',!s.total,{'aria-pressed':s.panel==='bookmarks'}))),popup&&h('div',{className:'rd-menu',ref:menuBox,role:'dialog','aria-label':'书签更多操作'},popup),h('div',{className:'rd-main'},side&&h('div',{className:'rd-mask','aria-hidden':true,onClick:close}),side&&h('aside',{ref:aside,className:'rd-side','aria-label':'阅读辅助面板',role:narrow?'dialog':undefined,'aria-modal':narrow||undefined},h('header',{className:'rd-row'},h('h3',null,({open:'工作区 PDF',outline:'目录',bookmarks:'书签',save:editing?.id?'编辑书签':'保存位置'})[s.panel]),button('关闭面板',close,'close')),side),h('div',{ref:box,className:'rd-paper',tabIndex:0,'aria-label':'阅读页面','aria-busy':!!s.loading||s.pagePending||rendering,onPointerDown:e=>{if(!e.target.closest('input,textarea,select,button,summary,[contenteditable]:not([contenteditable=false])'))e.currentTarget.focus({preventScroll:true})},onPointerMove:e=>{const r=e.currentTarget.getBoundingClientRect();const near=r.bottom-e.clientY<=96;if(near){clearTimeout(zoomHide.current);setZoomVisible(true)}else setZoomVisible(false)},onPointerLeave:()=>{clearTimeout(zoomHide.current);zoomHide.current=0;if(!zoomControlActive&&!zoomPageActive)setZoomVisible(false)}},s.total?h('div',{ref:sheet,className:'rd-sheet'},h('canvas',{ref:canvas,role:'img','aria-label':'PDF 第 '+s.page+' 页'}),frame&&frame.doc===m.doc()&&frame.page===s.page&&h(Layer,{key:s.path+s.page,m,s,frame})):h('div',{className:'rd-empty'},icon('book'),h('h2',null,'开始阅读'),h('p',{className:'rd-muted'},'选择一份 PDF，或告诉 AI 你想读哪一份。'),picker)),selection,h('div',{className:'rd-zoom-float'},zoomControls)),h('footer',{className:'rd-foot',role:'status','aria-live':'polite'},h('span',{className:'rd-status '+(error||renderError?'rd-error':'rd-muted')},[error||renderError||(s.loading?'打开中…':rendering||s.pagePending?'加载页面中…':s.status||s.locationNotice),s.total?'第 '+s.page+' 页'+(s.pageLabels?.[s.page-1]?' · 印刷页码 '+s.pageLabels[s.page-1]:'')+' · 文件页序':''].filter(Boolean).join(' · ')),s.canRetryRender&&button('重试渲染',()=>work(()=>m.retryRender())),renderError&&button('重试渲染',()=>setRevision(n=>n+1)),syncFailed&&button('重试同步',()=>work(()=>m.retrySync?.())),s.loading&&button('取消打开',()=>m.cancelOpen?.()),error&&button('清除提示',()=>setError(''))),deleteModal)
 }
}
