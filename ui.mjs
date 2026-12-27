import zh from './locale/zh.json' with {type:'json'}
import {pdfLabel,pdfTitle} from './quote.mjs'
import {bindSelection,followSelection} from './selection-ui.mjs'
import {makePanels,layerCSS} from './page-layer.mjs'
import {renderPDFPage} from './page-render.mjs'
import {steppedZoom,captureZoomAnchor,restoreZoomAnchor,wheelZoom} from './view-controls.mjs'
export function createReaderUI(React,ZoomControls,model,show,TextLayer,primitives={}){
 const {Layer}=makePanels(React,TextLayer)
 const {createElement:h,useEffect,useRef,useState,useSyncExternalStore}=React
  const {Modal,Button,Input='input',Tooltip,useLanguage,t=(key,args)=>zh.reader[key].replace(/\{(\w+)\}/g,(_,name)=>args[name])}=primitives
 const css=`
.rd{--bg:var(--dsw-alias-bg-base,Canvas);--line:var(--dsw-alias-border-l1,#8885);--hover:var(--dsw-alias-interactive-bg-hover,#8882);--accent:var(--dsw-alias-link,LinkText);--shadow:var(--dsw-elevation-panel,0 4px 20px #0002);height:100%;display:flex;flex-direction:column;min-width:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,CanvasText);background:var(--bg);container-type:inline-size;position:relative;isolation:isolate}
.rd *{box-sizing:border-box;min-width:0}.rd :is(button,input,select,textarea){font:inherit;color:inherit}.rd button,.rd-group,.rd-bar,.rd-foot,.rd-row{display:flex;align-items:center;gap:4px}
.rd button{justify-content:center;gap:6px;min-height:32px;min-width:32px;padding:4px 8px;border:0;border-radius:6px;background:transparent;cursor:pointer;white-space:nowrap}
.rd button:hover:not(:disabled),.rd button:is([aria-pressed=true],[aria-expanded=true],[aria-current=page]){background:var(--hover)}.rd button:active:not(:disabled){box-shadow:inset 0 0 0 1px currentColor}.rd button:disabled{opacity:.4;cursor:default}.rd :focus-visible{outline:2px solid currentColor;outline-offset:-2px}.rd svg{width:16px;height:16px;flex:none}
.rd :is(input,select,textarea){background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:5px 8px}.rd select{padding-inline:4px}.rd input.rd-page{width:46px;text-align:center;padding-inline:2px}.rd small,.rd-muted{font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}
.rd-bar{padding:8px;gap:8px;border-bottom:1px solid var(--line);flex-wrap:wrap}.rd-group{gap:2px;flex-wrap:wrap}.rd-tools{margin-left:auto}.rd-bar small{font-variant-numeric:tabular-nums;white-space:nowrap}
.rd-zoom-float{position:absolute;inset-inline:0;bottom:14px;display:flex;align-items:center;justify-content:center;gap:6px;pointer-events:none;z-index:1}
.rd .rd-doc-zoom{position:static;transform:none;min-width:max-content}
.rd .rd-fit-page{background:var(--dsw-alias-bg-layer-1,var(--bg));border:1px solid var(--line);box-shadow:var(--shadow);height:42px;pointer-events:auto}
.rd .rd-fit-page:not([data-visible]){visibility:hidden;pointer-events:none}
.rd .rd-fit-page:focus-visible{opacity:1}
.rd-main:has(.rd-selection[style*="visibility: visible"]) .rd-zoom-float{visibility:hidden}
.rd-side:not([role=dialog])~.rd-zoom-float{left:246px}
.rd .rd-side{width:246px;scroll-padding-top:54px}
.rd .rd-side[role=dialog]{position:absolute;inset:0 auto 0 0;z-index:3;width:min(300px,92%);box-shadow:var(--shadow)}
.rd-main:has(.rd-side[role=dialog]) .rd-mask{display:block;position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,#0005);z-index:2}
.rd [data-marked=true] svg{fill:currentColor}
.rd button.rd-file[data-active=true]{box-shadow:inset 3px 0 var(--accent);background:var(--hover)}
.rd .rd-find button{position:absolute;right:4px;top:4px}
.rd .rd-picker input[type=search]{padding-right:38px}
.rd-find input::-webkit-search-cancel-button{display:none}
.rd .rd-side .rd-row .rd-item{flex:1}
.rd .rd-side .rd-row>.rd-fold{padding:2px;min-width:24px}
.rd-problem{padding:6px 8px;overflow-wrap:anywhere}
.rd-spot{position:absolute;pointer-events:none;background:#ffc40066;box-shadow:0 0 0 1px #f3a70099;animation:rd-fade 2s forwards}
@keyframes rd-fade{70%{opacity:1}100%{opacity:0}}
.rd .rd-bar,.rd .rd-group{flex-wrap:nowrap}
.rd .rd-bar form .rd-label,.rd-side header .rd-label{display:none}
@container(max-width:335px){.rd .rd-bar button{min-width:26px;padding:4px}.rd input.rd-page{width:34px}}
.rd-selection{position:absolute;z-index:2;visibility:hidden;user-select:none;padding:3px;border:1px solid var(--line);border-radius:12px;background:var(--dsw-alias-button-floating-fill,var(--bg));box-shadow:var(--shadow);width:max-content}
.rd-selection .rd-row{gap:3px;justify-content:center}
.rd-selection button+button{position:relative}
.rd-selection button+button::before{content:"";position:absolute;left:-2px;top:50%;transform:translateY(-50%);height:16px;width:1px;background:var(--line)}
.rd-selection [role=alert]{padding:3px 6px;font-size:12px;overflow-wrap:anywhere}
.rd-selection[data-compact=short] button:last-child .rd-label{display:none}
.rd-selection[data-compact=icons] .rd-label{display:none}
.rd-menu{position:absolute;right:8px;top:46px;z-index:5;max-height:calc(100% - 48px);max-width:calc(100% - 16px);overflow:auto;display:grid;gap:4px;padding:8px;border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);background:var(--dsw-alias-bg-popup,var(--bg))}.rd-menu>button{justify-content:flex-start}
.rd-main{flex:1;min-height:0;position:relative;display:flex;overflow:hidden}.rd-paper{flex:1;overflow:auto;overflow-anchor:none;scrollbar-gutter:stable;padding:16px;background:color-mix(in srgb,currentColor 4%,transparent)}.rd-sheet{position:relative;width:max-content;margin:auto}.rd canvas{display:block;max-width:none;box-shadow:var(--shadow)}
.rd-side{width:264px;max-width:100%;overflow:auto;border-right:1px solid var(--line);padding:0 12px 16px;background:var(--bg);flex:none;overflow-wrap:anywhere}.rd-side header{position:sticky;top:0;background:var(--bg);justify-content:space-between;padding:8px 0;z-index:1}.rd-side h3{font-size:14px;margin:0}.rd-side form,.rd label{display:flex;flex-direction:column;gap:8px}.rd label{gap:4px}.rd-result{padding:8px 0;border-bottom:1px solid var(--line)}.rd-result p{margin:4px 8px;white-space:pre-wrap}.rd button.rd-item{justify-content:flex-start;width:100%;white-space:normal;text-align:left;overflow-wrap:anywhere}.rd button[aria-current=page]{box-shadow:inset 3px 0 var(--accent);font-weight:600}.rd-side .rd-row>.rd-item{flex:1 1 0;width:0}.rd-side .rd-row>button[data-bookmark-id]{flex:0 0 32px;width:32px;padding:4px}.rd-side button[data-bookmark-id] .rd-label{display:none}.rd-side ul{padding:0;list-style:none;margin:0}.rd-side ul ul{margin-left:12px;border-left:1px solid var(--line)}.rd-side summary{cursor:pointer;padding:6px}
.rd-foot{position:absolute;bottom:62px;left:50%;transform:translateX(-50%);max-width:95%;width:max-content;z-index:2;background:var(--bg);border-radius:8px;box-shadow:var(--shadow);min-height:36px;padding:4px 8px;border-top:1px solid var(--line);font-size:12px;flex-wrap:wrap;overflow-wrap:anywhere}.rd-status{flex:1 1 100px}.rd-error{color:var(--dsw-alias-state-error-primary,inherit);font-weight:600}.rd-empty{margin:auto;max-width:300px;text-align:center;padding:40px 16px}.rd-empty h2{font-size:18px;font-weight:500}.rd-empty button{margin:auto}.rd button.rd-primary{border:1px solid var(--line)}.rd-mask{display:none}
@container (max-width:560px){.rd-bar .rd-label{display:none}}
@container (max-width:679px){.rd-side{position:absolute;inset:0 auto 0 0;z-index:3;width:min(300px,90%);box-shadow:var(--shadow)}.rd-mask{display:block;position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,#0005);z-index:2}.rd-bar{gap:2px;padding:8px 4px}.rd-paper{padding:12px}.rd-group{gap:0}}

.rd button:not(.rd-fit-page){border-radius:8px}
.rd button:not(.rd-fit-page):enabled:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rd button:disabled{cursor:default;opacity:.5}
.rd :is(button,input):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:-2px}
.rd :is(.rd-side input[type=search],.rd-side textarea,.rd-side select,.rd-menu input,.rd-menu textarea,.rd-menu select){box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;padding:8px 12px;width:100%;height:40px}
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
.rd-source{display:block;overflow-wrap:anywhere;white-space:normal;margin-bottom:6px}
.rd .rd-picker .rd-root{display:grid;grid-template-columns:fit-content(40%) minmax(0,1fr);overflow-wrap:anywhere;align-items:center;gap:8px;margin-bottom:8px}
.rd .rd-picker .rd-root select{min-width:0;height:36px;font:inherit;color:inherit}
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
.rd .rd-side label input{border:0;background:transparent;outline:none;padding:0;width:100%}.rd textarea{min-height:84px;resize:vertical}.rd :is(input,textarea,select):disabled{opacity:.5;cursor:default}.rd :is(input,textarea,select)[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}.rd :is(input,textarea,select):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}@media(pointer:coarse){.rd button{min-height:40px}}
@media (hover:none),(pointer:coarse){.rd .rd-fit-page{opacity:1;pointer-events:auto;transform:none}}
`

 const icons={fit:'M5 3h14v18H5z M9 9l3-3 3 3 M9 15l3 3 3-3',translate:'M2 5h13 M8.5 2v3 M12 5C11 11 7 15 2 17 M5 9c1.5 3 3.5 5 6 6 M12 21l5-12 5 12 M14 17h6',quote:'M4 6h6v6c0 4-2 6-6 7l3-6H4z M14 6h6v6c0 4-2 6-6 7l3-6h-3z',copy:'M9 9h12v12H9z M15 6V3H3v12h3',file:'M5 2h9l6 6v14H5z M14 2v6h6 M9 13h7 M9 17h5',refresh:'M20 10a8 8 0 1 0-1 7 M20 4v6h-6',book:'M12 6C9 4 6 4 2 5v14q6-2 10 0 4-2 10 0V5q-6-1-10 1v13',prev:'m15 18-6-6 6-6',next:'m9 18 6-6-6-6',search:'M21 21l-5-5 M19 10a9 9 0 1 1-18 0 9 9 0 0 1 18 0',bookmark:'M6 3h12v18l-6-4-6 4z',open:'M3 7h7l2-3h9v15H3z',close:'m6 6 12 12 M6 18 18 6',outline:'M8 5h13 M8 12h13 M8 19h13 M3 5h1 M3 12h1 M3 19h1',more:'M5 12h1 M11 12h1 M17 12h1'}
 const icon=name=>h('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:icons[name]}))
 function SelectionActions({box,m,frame,zoomVisible,button}){
  const popup=useRef(),[actions,showActions]=useState(null)
  React.useLayoutEffect(()=>bindSelection(box.current,m,frame,showActions),[box,m,frame])
  React.useLayoutEffect(()=>{
   if(actions&&popup.current)return followSelection(box.current,popup.current,actions,zoomVisible)
  },[box,actions,zoomVisible])
  if(!actions)return null
  return h('div',{ref:popup,className:'rd-selection',role:'group','aria-label':t('selection'),
   onMouseDown:e=>e.preventDefault()},
   h('div',{className:'rd-row'},button(t('quote'),actions.quote,'quote'),button(t('translate'),actions.translate,'translate'),button(t('copy'),actions.copy,'copy')),
   actions.message&&h('div',{role:'alert'},t(actions.message,{key:/Mac|iPhone|iPad/.test(navigator.platform)?'⌘C':'Ctrl+C'})))
 }
 function PDFPicker({m,path,choose}){
  const [query,setQuery]=useState(''),[revision,refresh]=useState(0)
  const [result,setResult]=useState({files:[],loading:true})
  const [selected,selectRoot]=useState()
  const [active,highlight]=useState(''),[failed,fail]=useState(''),[pending,wait]=useState('')
  const rows=useRef(),search=useRef(),task=useRef()
  useEffect(()=>{
   const controller=new AbortController(),{signal}=controller
   setResult(prev=>({...prev,loading:true,error:false}))
   m.call('list',{currentPath:path,root:selected,requireSelection:true},signal).then(data=>{
    if(signal.aborted)return
    if(data?.unavailable){
     setResult({roots:data.roots,root:'',unavailable:true,files:[]})
     return
    }
    setResult({roots:data?.roots,root:data?.root,files:Array.isArray(data?.files)?data.files:[],skipped:data?.skipped||0})
   }).catch(()=>{if(!signal.aborted)setResult({files:[],error:true})})
   return ()=>controller.abort()
  },[m,path,revision,selected])
  useEffect(()=>()=>{task.current=null},[])
  const filter=query.trim().toLowerCase().replaceAll('\\','/')
  const folder=result.roots?.find(r=>r.key===result.root)
  const source=result.roots?.length>1||selected ? folder?.source??folder?.label : ''
  const files=result.files.filter(file=>file.path.toLowerCase().includes(filter))
  const tooLarge=file=>file.tooLarge||file.size>64*1024*1024
  const enabled=files.filter(f=>!tooLarge(f))
  const retry=()=>refresh(n=>n+1)
  const clear=()=>{setQuery('');highlight('');search.current?.focus()}
  const focus=name=>requestAnimationFrame(()=>{
   const row=Array.from(rows.current?.querySelectorAll('.rd-file')||[]).find(el=>el.title===name)
   row?.focus();row?.scrollIntoView({block:'nearest'})
  })
  const cancel=()=>{
   if(!task.current)return
   task.current=null;m.cancelOpen();wait('');focus(pending)
  }
  async function open(file){
   if(!file||task.current||tooLarge(file))return
   const token=task.current={}
   wait(file.path);fail('');highlight(file.path)
   try{await choose(file)}
   catch(error){
    if(token!==task.current)return
    if(error?.readerCode==='rootLost'){retry();return}
    fail(file.path);focus(file.path)
   }finally{if(task.current===token){task.current=null;wait('')}}
  }
  function keys(e){
   if(e.target?.tagName==='SELECT'){if(e.key!=='Tab'&&e.key!=='Escape')e.stopPropagation();return}
   if(e.nativeEvent.isComposing||e.keyCode===229)return
   if(e.key==='Escape'&&(pending||query&&e.target===search.current)){
    e.preventDefault();e.stopPropagation();pending?cancel():clear();return
   }
   if(pending||!enabled.length)return
   const index=enabled.findIndex(f=>f.path===active)
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault()
    const dir=e.key==='ArrowDown'?1:-1
    const file=enabled[index<0?(dir===1?0:enabled.length-1):Math.max(0,Math.min(enabled.length-1,index+dir))]
    highlight(file.path);focus(file.path)
   }else if(e.key==='Enter'&&e.target===search.current){e.preventDefault();void open(enabled[Math.max(index,0)])}
  }
  let message
  if(result.error)message=[t('listFailed'),h('button',{type:'button',onClick:retry},t('retry'))]
  else if(result.loading&&!files.length)message=[t('searching')]
  else if(!result.unavailable&&!result.files.length)message=[t(result.skipped?'partialNone':'none'),h('p',{className:'rd-muted'},t('hint'))]
  else if(!result.unavailable&&!files.length)message=[t('noMatch'),h('button',{type:'button',onClick:clear},t('clear'))]
  return h('div',{className:'rd-picker',ref:rows,onKeyDown:keys},
   h('div',{className:'rd-row'},!path&&h('strong',null,t('files')),
    h('small',{'aria-live':'polite'},result.loading?t('searching'):result.error?'':files.length),
    h('button',{type:'button',onClick:retry,disabled:!!result.loading||!!pending,'aria-label':t('refresh'),title:t('refresh')},icon('refresh'))),
   (result.roots?.length>1||result.unavailable&&result.roots?.length>0)&&h('div',{className:'rd-root'},h('span',null,t('directory')),
    h('select',{'aria-label':t('directory'),value:result.root,title:source||undefined,disabled:!!pending,onChange:e=>{
     const root=e.target.value
     selectRoot(root);highlight('');fail('');setQuery('')
     setResult(prev=>({...prev,root,files:[],loading:true,unavailable:false}))
    }},result.unavailable&&h('option',{value:'',disabled:true},t('chooseFolder')),
     result.roots.map(r=>h('option',{key:r.key,value:r.key},r.source??r.label)))),
   result.unavailable&&h('div',{role:'alert',className:'rd-problem'},t('rootLost')),
   !result.unavailable&&h('div',{className:'rd-find'},icon('search'),h('input',{ref:search,type:'search',disabled:!!pending,'aria-label':t('search'),placeholder:t('search'),value:query,onChange:e=>{setQuery(e.target.value);highlight('')}}),
    query&&files.length>0&&h('button',{type:'button','aria-label':t('clear'),disabled:!!pending,onClick:clear},icon('close'))),
   !!result.skipped&&h('small',null,t('skipped',{count:result.skipped})),
   message&&h('div',{className:'rd-message'},...message),
   files.map(file=>{
    const split=file.path.lastIndexOf('/'),name=file.path.slice(split+1)
    const dir=[source,split>=0?file.path.slice(0,split):''].filter(Boolean).join(' / ')||t('root')
    const size=tooLarge(file)?t('limit'):!Number.isFinite(file.size)?'':file.size>=1048576?(file.size/1048576).toFixed(1)+' MiB':Math.ceil(file.size/1024)+' KiB'
    return h('div',{key:file.path},
     h('button',{type:'button',title:file.path,className:'rd-file',disabled:!!pending||tooLarge(file),'aria-current':file.current||undefined,'data-active':active===file.path,onFocus:()=>highlight(file.path),onClick:()=>open(file)},
      icon('file'),h('span',null,name,h('small',null,[dir,file.current?t('current'):'',size].filter(Boolean).join(' · ')))),
     pending===file.path&&h('div',{role:'status'},t('opening'),h('button',{autoFocus:true,onClick:cancel},t('cancelOpen'))),
     failed===file.path&&h('div',{className:'rd-problem rd-error',role:'alert'},t('openError'),h('button',{onClick:()=>open(file)},t('retry'))))
   }))
 }
 return function Reader({sessionId}){
  useLanguage?.()
  const m=model(sessionId),s=useSyncExternalStore(m.subscribe,m.snapshot),root=useRef(),box=useRef(),canvas=useRef(),sheet=useRef(),trigger=useRef(),jump=useRef(),aside=useRef(),menuBox=useRef(),menuTrigger=useRef(),painted=useRef(),zoomAnchor=useRef(null),pendingWheel=useRef(null),zoomHide=useRef(0)
   const [frame,setFrame]=useState(null),[size,setSize]=useState([0,0]),[narrow,setNarrow]=useState(false),[title,setTitle]=useState(''),[note,setNote]=useState(''),[editing,setEditing]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[menu,setMenu]=useState(null),[deleteTarget,setDeleteTarget]=useState(null),[renderError,setRenderError]=useState(''),[revision,setRevision]=useState(0),[rendering,setRendering]=useState(false),[zoomVisible,setZoomVisible]=useState(false),[zoomControlActive,setZoomControlActive]=useState(false),[zoomPageActive,setZoomPageActive]=useState(false)
   const deleteInFlight=useRef(false)
  const [invalid,setInvalid]=useState(false),[fold,setFold]=useState(new Set()),[toast,setToast]=useState(false)
  const addRef=useRef(),titleRef=useRef(),focusAfter=useRef(),saving=useRef(false)
  const overlay=narrow||s.panel==='open'
  const work=async (fn,key='failed')=>{setError('');setBusy(true);try{return await fn()}catch(e){setError(e?.readerCode??key)}finally{setBusy(false)}}
  const dismissMenu=(focus=true)=>{setMenu(null);if(focus)menuTrigger.current?.focus()}
  const hide=()=>{
   if(s.panel==='open'&&s.loading)m.cancelOpen()
   m.set({panel:null});setError('');trigger.current?.focus()
  }
  const close=()=>{
   if(s.panel==='save'){
    const id=editing?.id
    setEditing(null);setError('');m.set({panel:'bookmarks'})
    globalThis.requestAnimationFrame?.(()=>{
     const parent=aside.current
     const target=id?Array.from(parent?.querySelectorAll('[data-bookmark-id]')??[]).find(el=>el.dataset.bookmarkId===id):null
     ;(target??addRef.current)?.focus()
    })
    return
   }
   hide()}
  const panel=(name,e)=>{trigger.current=e?.currentTarget||trigger.current;setMenu(null);setError('')
   const next=name==='bookmarks'&&editing?'save':name
   if(s.panel==='open'&&s.loading)m.cancelOpen()
   m.set({panel:s.panel===next?null:next})}
  const toggleMenu=(id,e)=>{menuTrigger.current=e.currentTarget;setMenu(menu===id?null:id)}
   const restoreDeleteFocus=()=>{const el=menuTrigger.current;if(el?.isConnected){el.focus();return}addRef.current?.focus()}
   const closeDeleteConfirm=()=>{setDeleteTarget(null);if(globalThis.requestAnimationFrame)requestAnimationFrame(restoreDeleteFocus);else restoreDeleteFocus()}
  const button=(label,fn,ic,disabled=false,extra={})=>{
   const node=h('button',{type:'button',onClick:fn,disabled,title:label,'aria-label':label,...extra},ic&&icon(ic),h('span',{className:ic?'rd-label':undefined},label))
   return Tooltip&&['prev','next','bookmark','outline','open'].includes(ic)?h(Tooltip,{label:extra.title||label},node):node
  }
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
    void Promise.resolve(m.panelVisibility(shown)).catch(e=>setError('syncError'))
   }
   const resize=new ResizeObserver(check),attrs=new MutationObserver(check)
   resize.observe(element)
   for(let node=element;node;node=node.parentElement)attrs.observe(node,{attributes:true,attributeFilter:['hidden','style','class','aria-hidden']})
   check()
   return()=>{resize.disconnect();attrs.disconnect()}
  },[m])
  useEffect(()=>{setInvalid(false);if(jump.current)jump.current.value=s.page},[s.page,s.path])
  useEffect(()=>{const o=new ResizeObserver(xs=>{for(const x of xs){if(x.target===box.current){setSize([x.contentRect.width,x.contentRect.height]);m.setLayout?.({width:x.contentRect.width,height:x.contentRect.height})}if(x.target===root.current){const narrow=x.contentRect.width<680;setNarrow(narrow);m.setLayout?.({narrow})}}});if(box.current)o.observe(box.current);if(root.current)o.observe(root.current);return()=>o.disconnect()},[m])
  useEffect(()=>{if(!s.panel)return;const el=titleRef.current||aside.current?.querySelector('input')||aside.current?.querySelector('button')
   if(el&&(root.current?.contains(document.activeElement)||document.activeElement===document.body)){
    el.focus();if(s.panel==='save'&&!editing?.id)el.select()
   }},[s.panel])
  useEffect(()=>{if(menu)menuBox.current?.querySelector('button,input')?.focus()},[menu])
  useEffect(()=>{if(!menu)return;const outside=e=>{if(!menuBox.current?.contains(e.target)&&!menuTrigger.current?.contains(e.target))setMenu(null)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[menu])
   useEffect(()=>{
   let timer
   m.focusPaper=()=>box.current?.focus({preventScroll:true})
   m.copied=()=>{setToast(true);clearTimeout(timer);timer=setTimeout(()=>setToast(false),1400)}
   return ()=>{clearTimeout(timer);delete m.copied;delete m.focusPaper}
  },[m])
  useEffect(()=>{
   if(!s.spot||!s.visible)return
   if(s.spot.path!==s.path||s.spot.page!==s.page){m.set({spot:null});return}
   const el=box.current
   el.focus({preventScroll:true})
   const first=el.querySelector('.rd-spot')
   first?.scrollIntoView({block:'center',inline:'nearest'})
   const timer=setTimeout(()=>m.set({spot:null}),2050)
   return ()=>clearTimeout(timer)
  },[s.visible,s.spot,frame,s.path,s.page])
  useEffect(()=>{
   if(!focusAfter.current||s.panel!=='bookmarks')return
   const id=focusAfter.current;focusAfter.current=null
   const row=Array.from(aside.current?.querySelectorAll('[data-mark]')||[]).find(el=>el.dataset.mark===id)
   ;(row||addRef.current)?.focus()
  },[s.panel,s.bookmarks,deleteTarget])
  useEffect(()=>{if(s.path&&s.visible)void bookmarks().catch(()=>{})},[s.path,s.visible])
  useEffect(()=>{setFold(new Set());setEditing(null);setError('');setMenu(null);setDeleteTarget(null);deleteInFlight.current=false},[s.path])
  useEffect(()=>{if(!s.total)return;setZoomVisible(true);clearTimeout(zoomHide.current);zoomHide.current=setTimeout(()=>{zoomHide.current=0;setZoomVisible(false)},900);return()=>clearTimeout(zoomHide.current)},[s.path,s.zoom,s.fit])
  // Paint frames prepared by the navigation model. Zoom and layout changes
  // use the same renderer without changing the current page.
  useEffect(()=>{const doc=m.doc(),el=box.current,c=canvas.current;if(!s.visible||!doc||!el||!c||!size[0]||!size[1])return
   const before=painted.current,same=before?.doc===doc&&before.page===s.page,anchor={left:el.scrollLeft,top:el.scrollTop,width:before?.width||1,height:before?.height||1}
   function paint(next){const width=next.viewport.width,height=next.viewport.height;c.width=next.canvas.width;c.height=next.canvas.height;c.style.width=width+'px';c.style.height=height+'px';c.getContext('2d').drawImage(next.canvas,0,0);painted.current={doc,page:next.page,width,height,scale:next.viewport.scale};setFrame({doc,viewRevision:s.viewRevision,page:next.page,view:next.viewport,pdfPage:next.pdfPage});const wanted=zoomAnchor.current;if(same&&wanted?.doc===doc&&wanted.page===next.page){restoreZoomAnchor(el,c,wanted.anchor);zoomAnchor.current=null}else if(same){el.scrollLeft=anchor.left*width/anchor.width;el.scrollTop=anchor.top*height/anchor.height}else{if(wanted)zoomAnchor.current=null;el.scrollLeft=0;el.scrollTop=0}setRendering(false);setRenderError('');m.painted?.(s.viewRevision)}
   const prepared=m.frame?.()
   if(prepared&&prepared.doc===doc&&prepared.page===s.page&&prepared.zoom===s.zoom&&prepared.fit===s.fit&&prepared.width===size[0]&&prepared.height===size[1]&&prepared.narrow===narrow){try{paint(prepared)}catch(e){setRenderError(e.message);m.painted?.(s.viewRevision,e)}return}
   if(!size[0])return
   const controller=new AbortController()
   setRendering(true);setRenderError('')
   void renderPDFPage({doc,page:s.page,zoom:s.zoom,fit:s.fit,width:size[0],height:size[1],narrow,signal:controller.signal}).then(next=>{if(!controller.signal.aborted)paint(next)}).catch(e=>{if(!controller.signal.aborted&&e.name!=='RenderingCancelledException'&&e.name!=='AbortError'){zoomAnchor.current=null;setRenderError(e.message||String(e));setRendering(false);m.painted?.(s.viewRevision,e)}})
   return()=>controller.abort()
  },[s.viewRevision,s.visible,s.path,s.version,s.page,s.zoom,s.fit,m.doc(),size[0],size[1],narrow,revision])
  const resetPage=()=>{jump.current.value=m.snapshot().page;setInvalid(false)}
  const submitJump=e=>{
   e.preventDefault()
   const raw=jump.current.value.trim(),n=Number(raw)
   if(!/^\d+$/.test(raw)||n<1||n>s.total){setInvalid(true);jump.current.select();return}
   setInvalid(false);void work(()=>locate(n,{source:'page-input'}))
  }
  const logicalZoom=s.fit==='actual'?s.zoom:(frame?.view?.scale||1)
  const centerPoint=()=>{const r=box.current?.getBoundingClientRect();return r?{clientX:r.left+r.width/2,clientY:r.top+r.height/2}:null}
  const captureTarget=(clientX,clientY)=>{const now=m.snapshot(),el=box.current,page=canvas.current,doc=m.doc();if(!now.total||!el||!page||!doc)return null;return {doc,page:now.page,anchor:captureZoomAnchor(el,page,clientX,clientY)}}
  const changeView=(options,point)=>{setZoomVisible(true);if(point){const target=captureTarget(point.clientX,point.clientY);if(target)zoomAnchor.current=target}return work(()=>m.view(options))}
  const changeZoom=value=>changeView({zoom:value},centerPoint())
  const fitView=fit=>changeView({fit},centerPoint())
  const zoomControls=s.total?[
   h(ZoomControls,{key:'zoom',className:'rd-doc-zoom',zoom:logicalZoom,fit:{label:t('fitWidth'),selected:s.fit==='width',onSelect:()=>void fitView('width')},labels:{controls:t('zoom'),out:t('out'),into:t('into'),menu:t('percent'),value:value=>Math.round(value)+'%'},visible:zoomVisible||zoomControlActive||zoomPageActive,onZoom:value=>void changeZoom(value),onActiveChange:setZoomControlActive}),
   h('button',{key:'page',type:'button',className:'rd-fit-page',title:t('fitPage'),'aria-label':t('fitPage'),'aria-pressed':s.fit==='page','data-visible':zoomVisible||zoomControlActive||zoomPageActive||undefined,disabled:!s.total,onClick:()=>void fitView('page'),onPointerEnter:()=>setZoomPageActive(true),onPointerLeave:e=>{if(document.activeElement!==e.currentTarget)setZoomPageActive(false)},onFocus:()=>setZoomPageActive(true),onBlur:()=>setZoomPageActive(false)},icon('fit')),
  ]:null
  const selection=frame&&frame.doc===m.doc()&&frame.page===s.page&&frame.viewRevision===s.viewRevision&&
   s.visible&&!s.loading&&!s.pagePending&&!rendering&&!renderError&&!(overlay&&s.panel)&&
   h(SelectionActions,{key:sessionId,box,m,frame,button,zoomVisible:zoomVisible||zoomControlActive||zoomPageActive})
  const activeChapter=s.panel==='outline'?m.activeChapter():null
  const outline=(items,depth=0)=>h('ul',null,(items||[]).map((x,i)=>{
   const nested=x.items?.length&&depth<30
   return h('li',{key:i},h('div',{className:'rd-row'},
    nested?button(t('children'),()=>{const next=new Set(fold);if(!next.delete(x))next.add(x);setFold(next)},fold.has(x)?'next':'prev',false,{className:'rd-fold','aria-expanded':!fold.has(x)}):null,
    button(x.title||t('untitled'),()=>work(async()=>{await locate(x.page,{source:'outline'});if(narrow)hide()}),null,!Number.isInteger(x.page),{className:'rd-item','aria-current':x===activeChapter?'page':undefined}),
    Number.isInteger(x.page)&&h('small',null,x.page)),nested&&!fold.has(x)?outline(x.items,depth+1):null)
  }))
  let side=null
  const picker=h(PDFPicker,{key:sessionId,m,path:s.path,choose:async file=>{
   if(file.current)hide()
   else await m.open(file.ref??file.path,()=>show(sessionId))
   m.focusPaper?.()
  }})
  if(s.panel==='open')side=picker
  if(s.panel==='outline')side=s.outline?.length?outline(s.outline):h('p',{className:'rd-muted'},t(busy?'loadingOutline':'noOutline'))
  const documentLabel=s.source?pdfTitle(s.path,s.source):pdfLabel(s.path)
  const markSource=s.source&&h('small',{className:'rd-source'},documentLabel)
  const marks=[...(s.bookmarks||[])].sort((a,b)=>a.page-b.page)
  const marked=marks.some(b=>b.page===s.page)
  const label=b=>b.defaultTitle?b.title:t('markTarget',{title:b.title,page:t('page',{page:b.page})})
  const begin=b=>{
   setEditing(b?{...b,path:s.path}:{page:s.page,path:s.path,defaultTitle:true})
   setTitle(b?b.title:t('page',{page:s.page}));setNote(b?.note||'');setError('')
   dismissMenu(false);m.set({panel:'save'})
  }
  if(s.panel==='bookmarks')side=h('div',null,markSource,
   button(t('add'),()=>begin(),'bookmark',false,{ref:addRef}),
   marks.length?marks.map(b=>h('article',{key:b.id,className:'rd-result'},
    h('div',{className:'rd-row'},
     button(label(b),()=>work(async()=>{
      await m.run({action:'bookmark_open',id:b.id},m.snapshot(),()=>show(sessionId))
      if(narrow)hide()
     },'lost'),null,false,{className:'rd-item','data-mark':b.id,'aria-current':b.page===s.page?'page':undefined}),
     button(t('more'),e=>toggleMenu(b.id,e),'more',false,{'aria-expanded':menu===b.id,'data-bookmark-id':b.id})),
    b.note&&h('p',{className:'rd-muted'},b.note))):h('p',{className:'rd-muted'},t('noMarks')))
  function saveMark(e){
   e.preventDefault()
   if(saving.current||!title.trim())return
   saving.current=true
   void work(async()=>{
    const target=editing.path
    const saved=await bookmark({action:editing.id?'bookmark_update':'bookmark_add',id:editing.id,page:editing.page,expected:editing.id?editing:undefined,path:target,title,note,defaultTitle:editing.defaultTitle})
    if(m.snapshot().path!==target)return
    focusAfter.current=saved.bookmark?.id||editing.id||'add'
    m.set({panel:m.snapshot().panel==='save'?'bookmarks':m.snapshot().panel,status:saved.refreshFailed?'书签已保存，列表刷新失败，请重新打开书签面板。':'',feedback:saved.refreshFailed?'refreshError':''})
    setEditing(null)
   },'markError').finally(()=>{saving.current=false})
  }
  if(s.panel==='save')side=h('form',{onSubmit:saveMark},
   h('small',{className:'rd-source',title:s.source?documentLabel:s.path},t('markTarget',{title:documentLabel,page:t('page',{page:editing?.page||s.page})})),
   h('label',null,t('title'),h(Input,{ref:titleRef,'aria-label':t('title'),value:title,onChange:e=>{setTitle(e.target.value);setEditing({...editing,defaultTitle:false})},required:true,maxLength:200,disabled:busy})),
   h('label',null,t('note'),h('textarea',{'aria-label':t('noteLabel'),value:note,onChange:e=>setNote(e.target.value),rows:4,maxLength:2000,disabled:busy})),
   h('div',{className:'rd-row'},button(t('cancel'),close,null,busy),h('button',{type:'submit',className:'rd-primary',disabled:busy||!title.trim()},t('save'))))
  const chosen=marks.find(b=>b.id===menu)
  const popup=chosen&&h('div',null,
   button(t('edit'),()=>begin(chosen)),button(t('delete'),()=>{dismissMenu();setDeleteTarget({...chosen,path:s.path})},null,busy))
  const confirmDelete=()=>{
   const target=deleteTarget
   if(!target||busy||deleteInFlight.current)return
   deleteInFlight.current=true
   void work(async()=>{
    const index=marks.findIndex(b=>b.id===target.id)
    const saved=await bookmark({action:'bookmark_remove',id:target.id},target)
    if(m.snapshot().path!==target.path)return
    focusAfter.current=(marks[index+1]||marks[index-1])?.id||'add'
    if(saved.refreshFailed)m.set({feedback:'refreshError'})
    menuTrigger.current=null;setDeleteTarget(null)
   },'markError').finally(()=>{deleteInFlight.current=false})
  }
  const keyDown=e=>{
   if(deleteTarget||e.nativeEvent?.isComposing||e.isComposing||e.keyCode===229)return
   if(e.key==='Escape'){
    if(jump.current&&e.target===jump.current){e.preventDefault();e.stopPropagation();resetPage();return}
    if(menu){e.preventDefault();e.stopPropagation();dismissMenu();return}if(s.panel){e.preventDefault();e.stopPropagation();close();return}}
   if(e.key==='Tab'&&((s.panel&&overlay)||menu)){const scope=menu?menuBox.current:aside.current,els=[...(scope?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')||[])].filter(el=>el.getClientRects().length),first=els[0],last=els.at(-1);if(els.length&&(e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last)){e.preventDefault();(e.shiftKey?last:first).focus()}return}
   if(e.defaultPrevented||e.altKey||e.isComposing||!e.target.closest?.('.rd-paper')||e.target.closest('input,textarea,select,button,summary,[contenteditable]:not([contenteditable=false])')||(s.panel&&overlay)||menu||!s.total)return
   const modifier=e.ctrlKey||e.metaKey,zoomIn=e.key==='+'||(modifier&&e.key==='='),zoomOut=e.key==='-',reset=modifier&&e.key==='0'
   if(zoomIn||zoomOut||reset){e.preventDefault();void (reset?changeZoom(1):changeZoom(steppedZoom(logicalZoom,zoomOut?-1:1)));return}
   if(modifier||e.shiftKey)return
   const actions={ArrowLeft:()=>locate(Math.max(1,s.page-1),{source:'keyboard'}),PageUp:()=>locate(Math.max(1,s.page-1),{source:'keyboard'}),ArrowRight:()=>locate(Math.min(s.total,s.page+1),{source:'keyboard'}),PageDown:()=>locate(Math.min(s.total,s.page+1),{source:'keyboard'}),Home:()=>locate(1,{source:'keyboard'}),End:()=>locate(s.total,{source:'keyboard'})};if(actions[e.key]){e.preventDefault();void work(actions[e.key])}}
  useEffect(()=>{const el=box.current;if(!el)return;let frame=0;const wheel=e=>{if(!e.ctrlKey)return;const now=m.snapshot();if(!now.visible||!now.total)return;let pending=pendingWheel.current;const current=pending?.zoom??(now.fit==='actual'?now.zoom:painted.current?.scale||1);const point=pending?.point??captureTarget(e.clientX,e.clientY);if(!point)return;e.preventDefault();e.stopPropagation();const zoom=wheelZoom(current,e.deltaY,e.deltaMode,el.clientHeight||1);if(pending){pending.zoom=zoom}else{pending=pendingWheel.current={zoom,point};const anchor=zoomAnchor.current;if(!anchor||anchor.doc!==point.doc||anchor.page!==point.page)zoomAnchor.current=point}setZoomVisible(true);if(!frame)frame=requestAnimationFrame(()=>{frame=0;const next=pendingWheel.current;pendingWheel.current=null;if(next)void changeView({zoom:next.zoom})})};el.addEventListener('wheel',wheel,{passive:false});return()=>{el.removeEventListener('wheel',wheel);if(frame)cancelAnimationFrame(frame);pendingWheel.current=null}},[m])
  const syncFailed=typeof s.syncStatus==='string'?/error|fail|失败|未同步/i.test(s.syncStatus):s.syncStatus?.error||s.syncStatus?.status==='error'
  const deleteModal=deleteTarget&&Modal&&Button?h(Modal,{open:true,title:t('confirm'),closeLabel:t('close'),onClose:closeDeleteConfirm,
   footer:h('div',{style:{display:'flex',gap:8}},
    h(Button,{variant:'outline','data-modal-autofocus':'',onClick:closeDeleteConfirm},t('cancel')),
    h(Button,{variant:'primary',disabled:busy||deleteInFlight.current,onClick:confirmDelete},t(busy?'deleting':'delete')))},
   markSource&&h('p',{className:'rd-source',style:{overflowWrap:'anywhere'}},documentLabel),
   h('p',{style:{overflowWrap:'anywhere'}},label(deleteTarget)),error&&h('p',{role:'alert'},t(error))):null
  const pageLabel=s.pageLabels?.[s.page-1]
  const printed=pageLabel&&String(pageLabel)!==String(s.page)?t('printed',{label:pageLabel}):''
  const picking=s.panel==='open'||!s.total
  const notice=syncFailed?t('syncError'):renderError||s.canRetryRender&&!picking?t('renderError'):
   s.feedback?t(s.feedback):s.loading&&!picking?t('opening'):rendering||s.pagePending?t('loading'):
   s.textIssue?t('noText'):toast?t('copied'):''
  const spots=s.spot&&s.spot.version&&s.spot.version===s.version&&s.spot.path===s.path&&s.spot.page===s.page?s.spot.boxes:null
  const status=[error&&!s.panel?t(error):notice,printed].filter(Boolean).join(' · ')
  const marksOpen=s.panel==='bookmarks'||s.panel==='save'
  return h('section',{ref:root,className:'rd','aria-label':t('reader'),onKeyDown:keyDown},
   h('style',null,css+layerCSS),
   h('div',{className:'rd-bar',role:'toolbar','aria-label':t('toolbar')},
    h('form',{className:'rd-group',onSubmit:submitJump,'aria-label':t('pager')},
     button(t('prev'),()=>work(()=>locate(s.page-1,{source:'toolbar'})),'prev',!s.total||s.page===1),
     h('input',{key:s.path,ref:jump,className:'rd-page','aria-label':t('number'),'aria-invalid':invalid,defaultValue:s.page,inputMode:'numeric',onBlur:resetPage,onChange:()=>setInvalid(false),disabled:!s.total}),
     h('small',null,'/ '+s.total),
     button(t('next'),()=>work(()=>locate(s.page+1,{source:'toolbar'})),'next',!s.total||s.page===s.total)),
    h('div',{className:'rd-group rd-tools',role:'group','aria-label':t('tools')},
     button(t('switch'),e=>panel('open',e),'open',!s.total,{'aria-expanded':s.panel==='open'}),
     button(t('outline'),e=>{panel('outline',e);if(s.panel!=='outline')void work(()=>m.outline?.())},'outline',!s.total,{'aria-expanded':s.panel==='outline'}),
     button(t('marks'),e=>{panel('bookmarks',e);if(!marksOpen&&!editing)void work(()=>bookmarks(),'markListError')},'bookmark',!s.total,{'aria-expanded':marksOpen,'data-marked':marked,'aria-description':marked?t('marked'):undefined,title:marked?t('marked'):t('marks')}))),
   invalid&&h('div',{className:'rd-error rd-problem',role:'alert'},t('range',{total:s.total})),
   popup&&h('div',{className:'rd-menu',ref:menuBox,role:'dialog','aria-label':t('more')},popup),
   h('div',{className:'rd-main'},side&&h('div',{className:'rd-mask','aria-hidden':true,onClick:hide}),
    side&&h('aside',{ref:aside,className:'rd-side','aria-label':t('side'),role:overlay?'dialog':undefined,'aria-modal':overlay||undefined},
     h('header',{className:'rd-row'},h('h3',null,t(({open:'files',outline:'outline',bookmarks:'marks',save:editing?.id?'editMark':'add'})[s.panel])),button(t('closeSide'),hide,'close')),
     error&&!deleteTarget&&h('p',{className:'rd-error',role:'alert'},t(error)),side),
    h('div',{ref:box,className:'rd-paper',tabIndex:0,'aria-label':t('paper'),'aria-busy':!!s.loading||s.pagePending||rendering,onPointerDown:e=>{if(!e.target.closest('input,textarea,select,button,summary,[contenteditable]:not([contenteditable=false])'))e.currentTarget.focus({preventScroll:true})},onPointerMove:e=>{const r=e.currentTarget.getBoundingClientRect();const near=r.bottom-e.clientY<=128;if(near){clearTimeout(zoomHide.current);setZoomVisible(true)}else setZoomVisible(false)},onPointerLeave:()=>{clearTimeout(zoomHide.current);zoomHide.current=setTimeout(()=>setZoomVisible(false),400)}},s.total?h('div',{ref:sheet,className:'rd-sheet'},
     h('canvas',{ref:canvas,role:'img','aria-label':t('pdfPage',{page:s.page})}),
     frame&&frame.doc===m.doc()&&frame.page===s.page&&h(Layer,{key:s.path+s.page,m,s,frame}),
     spots?.map((r,i)=>h('span',{key:s.spot.stamp+'-'+i,className:'rd-spot','aria-hidden':true,style:{left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'}}))):
     h('div',{className:'rd-empty'},picker)),
    selection,h('div',{className:'rd-zoom-float'},zoomControls)),
   status&&h('footer',{className:'rd-foot',role:'status','aria-live':'polite'},
    h('span',{className:'rd-status '+(error||renderError?'rd-error':'rd-muted')},status),
    s.canRetryRender&&!picking&&button(t('retryRender'),()=>work(()=>m.retryRender())),
    renderError&&button(t('retryRender'),()=>setRevision(n=>n+1)),
    syncFailed&&button(t('retrySync'),()=>work(()=>m.retrySync?.())),
    s.loading&&!picking&&button(t('cancelOpen'),()=>m.cancelOpen?.()),
    (error||s.feedback)&&button(t('dismiss'),()=>{setError('');m.set({feedback:''})})),deleteModal)
 }
}
