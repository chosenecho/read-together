import {resolveView} from './view-controls.mjs'

// Browser-side reader model: one PDF, existing text layer.
// Nothing here renders canvases, reads images, searches or persists progress.
export async function readOutline(doc) {
 const walk=async items=>Promise.all((items??[]).map(async item=>{
  let page;
  try {const dest=typeof item.dest==='string'?await doc.getDestination(item.dest):item.dest;if(dest?.length){const index=typeof dest[0]==='number'?dest[0]:await doc.getPageIndex(dest[0]);if(Number.isInteger(index)&&index>=0&&index<doc.numPages)page=index+1}}catch{}
  return {title:String(item.title??''),page,items:await walk(item.items)};
 }));
 return walk(await doc.getOutline?.());
}
export function validPage(page,total) {if(!Number.isInteger(page)||page<1||page>total)throw Error('请指定有效文件页序。');return page}
export const MAX_PAGE_TEXT=20000;
// Some PDFs simulate bold with consecutive impressions of the same glyph.
// Compare to the first impression so small offsets cannot drift across a line.
export function withoutOverprint(content) {
 const items=[]
 for(const [i,item] of content.items.entries()){
  const prev=items.at(-1),a=prev?.transform,b=item.transform
  // PDF.js can join the last impression of one glyph to the first of
  // the next. Drop the pair only if both single glyphs cover it.
  if(item.str?.length===2 && !item.hasEOL && !prev?.hasEOL && prev?.str===item.str[0]){
   const next=content.items[i+1],c=next?.transform
   if(next?.str===item.str[1] && item.dir==='ltr' && b?.[0]>0 && b[1]===0 && b[2]===0 &&
      [prev,next].every(x=>x.fontName===item.fontName && x.dir===item.dir && x.height===item.height && x.width>0) &&
      a?.[5]===b[5] && c?.[5]===b[5] && Math.abs(a[4]-b[4])<=prev.width*.04 &&
      Math.abs(c[4]+next.width-b[4]-item.width)<=next.width*.04 &&
      Math.abs(item.width-prev.width-next.width)<=item.height*.04)continue
  }
  if(prev && !prev.hasEOL && prev.str===item.str && item.str?.trim() &&
     prev.fontName===item.fontName && prev.dir===item.dir &&
     item.width>0 && item.height>0 && prev.width===item.width && prev.height===item.height &&
     a?.length===6 && b?.length===6 && a[0]===b[0] && a[1]===b[1] && a[2]===b[2] && a[3]===b[3] &&
     Math.hypot(a[4]-b[4],a[5]-b[5])<=Math.min(item.width,item.height)*0.04){
   if(item.hasEOL)items[items.length-1]={...prev,hasEOL:true}
  }else items.push(item)
 }
 return items.length===content.items.length?content:{...content,items}
}
// Plain PDF.js text extraction only: no rendering, no images, no OCR fallback.
export async function readPageText(doc,page,limit=MAX_PAGE_TEXT) {
 const p=await doc.getPage(page),content=await p.getTextContent();
 const items=content?.items?withoutOverprint(content).items:[]
 let text=items.map(x=>(x.str||'')+(x.hasEOL?'\n':' ')).join('');
 text=text.trim();
 let end=0,count=0;
 for(const char of text){
  if(count++===limit)break;
  end+=char.length;
 }
 const truncated=end<text.length;
 if(truncated)text=text.slice(0,end).trimEnd();
 if(!text)throw Error('当前版本只支持文字型 PDF，这一页没有可提取的文字。');
 return {text,truncated};
}

// The UI and the tool bridge share this per-session model. A page is published
// only after its detached render succeeds.
export function createReaderModel({call,load,render=async()=>null,present}) {
 let s={path:'',page:1,total:0,version:'',visible:false,loading:false,pagePending:false,status:'',zoom:1,fit:'width',viewRevision:0,outline:[],pageLabels:[],bookmarks:[],syncStatus:'idle',syncError:'',panel:null,locationNotice:'',focusId:0};
 let doc,frame=null,layout={width:800,height:1000,narrow:false},epoch=0,openGeneration=0,openTask,pageTask,pageGeneration=0,position=0,syncRevision=0,syncTail=Promise.resolve(),lastSyncError='';
 let retryRender;
 const listeners=new Set();
 const timestamp=()=>performance.timeOrigin+performance.now();
 function set(patch){
  if(patch.viewRevision!=null)patch.displayedAt=timestamp();
  if(patch.visible)patch.collapsed=false;
  s={...s,...patch};listeners.forEach(f=>f())
 }
 async function displayed(revision){
  if(!present)return;
  const paintedAt=await present(revision);
  if(s.viewRevision!==revision||!s.visible)throw stale();
  set({displayedAt:paintedAt??timestamp()});
 }
 const stale=()=>Error('阅读任务已取消或目标已切换，请重试。');
 const moved=()=>Error('阅读位置已变化，请重新核对。');
 const current=(id,guard)=>{if(id!==epoch||(guard&&!guard()))throw stale()};
 const dispose=async value=>{if(!value)return;try{await value.destroy?.()}catch{}};

 // RC.1 has one native send in flight per composer. Keep its confirmed frame
 // until the accepted echo, independently of the ordinary view write.
 const syncing=new Set();
 let painted,sending,corrected;
 async function publish(action,view){
  const reply=await call(action,view);
  // A response for a finished job can arrive after the current correction.
  if(reply?.jobId&&(!corrected||reply.order>corrected.order))corrected=reply;
 }
 function syncOnSend(){
  sending=painted?.viewRevision===s.viewRevision&&(painted.visible||painted.collapsed)
   ?{view:painted,until:Infinity}:undefined;
  // RC.1 enters sending before inbox insertion. Re-send only an outstanding
  // snapshot without waiting for the view queue or delaying the message.
  for(const view of syncing)if(view.viewRevision===s.viewRevision)void publish('view',view).catch(()=>{});
 }
 function syncSubmission(requestId,time){
  // The echo can arrive after another manual turn. Locate the last paint at
  // submission time, including intermediate paints queued behind a slow write.
  const sent=sending&&sending.view.displayedAt<=time&&time<sending.until;
  const view=sent?sending.view:[...syncing].findLast(v=>v.displayedAt<=time);
  if(sent){
   sending=undefined;
   if(view.viewRevision===s.viewRevision&&s.syncStatus==='saved')return;
  }else if(!view||view.path!==s.path||view.version!==s.version||(view.visible?!s.visible:!view.collapsed))return;
  const {path,page,version,viewRevision,displayedAt}=view;
  const position=view.visible?{page}:{visible:false,collapsed:true};
  void publish('submission',{requestId,time,path,version,viewRevision,displayedAt,...position}).catch(()=>{});
 }
 // Serialize host view writes. Obsolete queued views are skipped; the newest one still runs.
 // Only the whitelisted view shape leaves the browser.
 function sync(){
  const revision=++syncRevision;
  const view={displayedAt:s.displayedAt,path:s.path,page:s.page,total:s.total,version:s.version,visible:s.visible,viewRevision:s.viewRevision};
  if(!s.visible&&s.collapsed)view.collapsed=true;
  if(sending&&view.viewRevision!==sending.view.viewRevision)
   sending.until=Math.min(sending.until,view.displayedAt);
  painted=view;
  syncing.add(view);
  set({syncStatus:'saving',syncError:''});
  const result=syncTail.then(async()=>{
   if(revision!==syncRevision)return {superseded:true};
   try{await publish('view',view)}catch(e){
    if(revision!==syncRevision)return {superseded:true};
    const message='宿主视图同步失败（'+(e?.message||e)+'）';
    if(revision===syncRevision){lastSyncError=message;set({syncStatus:'error',syncError:message,status:message})}
    throw Error(message);
   }
   if(revision===syncRevision){
    const clear=!!lastSyncError&&s.status===lastSyncError;
    lastSyncError='';
    set({syncStatus:'saved',syncError:'',...(clear?{status:''}:{})});
   }
   return {saved:true};
  }).finally(()=>syncing.delete(view));
  syncTail=result.catch(()=>{});
  return result;
 }
 function cancelOpenTask(){
  openGeneration++;
  openTask?.controller.abort(stale());
  openTask=null;
 }
 function cancelOpen(){cancelOpenTask();set({loading:false,status:''})}
 function cancelPageTask(){
  pageGeneration++;
  pageTask?.controller.abort(stale());
  pageTask=null;
 }

 async function open(path,show=()=>{},page,options={}){
  const previous=openTask,initialPosition=position;
  const id=++openGeneration;
  previous?.controller.abort(stale());
  const controller=new AbortController();
  openTask={id,controller,delegated:!!options.isCurrent};
  retryRender=null;
  set({loading:true,delegatedOpen:openTask.delegated,canRetryRender:false,status:'打开中…',syncError:''});
  let loaded=null,prepared=null,committed=false,rendering=false;
  const current=()=>openTask?.id===id&&!controller.signal.aborted&&(!options.isCurrent||(options.isCurrent()&&position===initialPosition));
  try{
   loaded=await load(path,controller.signal);
   if(!current())throw stale();
   const source=loaded?.doc;
   if(!source)throw Error('无法打开 PDF。');
   const total=source.numPages;
   let target;
   if(page!==undefined){
    if(options.strictPage)validPage(page,total);
    target=Number.isInteger(page)?Math.max(1,Math.min(page,total)):1;
   }else{
    const same=!!doc&&s.path===String(loaded.path||path);
    target=same?Math.max(1,Math.min(s.page,total)):1;
   }
   let labels=[];try{const value=await source.getPageLabels?.();if(Array.isArray(value))labels=value}catch{}
   if(!current())throw stale();
   rendering=true;
   prepared=await render({doc:source,page:target,zoom:s.zoom,fit:s.fit,...layout,signal:controller.signal});
   if(!current())throw stale();
   rendering=false;
   const old=doc,oldFrame=frame,oldState=s;
   pageTask?.controller.abort(stale());pageTask=null;pageGeneration++;
   doc=source;frame=prepared;epoch++;committed=true;position++;lastSyncError='';openTask=null;
   set({path:loaded.path||path,page:target,total,version:loaded.version??'',visible:true,loading:false,pagePending:false,status:'',viewRevision:s.viewRevision+1,outline:[],pageLabels:labels,bookmarks:[],panel:options.panel??null,locationNotice:options.notice??(page!==undefined?'已定位到第 '+target+' 页':''),focusId:(s.focusId||0)+1});
   const revision=s.viewRevision;
   try{
    const showing=show?.();
    if(showing?.then)await showing;
    if(present)await displayed(revision);
    await sync();
    if(options.isCurrent&&(!options.isCurrent()||s.viewRevision!==revision))throw stale();
   }catch(error){
    if(s.viewRevision===revision&&(old||s.syncStatus!=='error')){
     doc=old;frame=oldFrame;epoch++;position++;
     set({...oldState,loading:false,pagePending:false,status:error.message,viewRevision:revision+1,
      syncStatus:s.syncStatus,syncError:s.syncError});
     if(source!==old)void dispose(source);
    }else if(old&&old!==source)void dispose(old);
    throw error;
   }
   if(old&&old!==source)void dispose(old);
   return s;
  }catch(e){
   if(!committed)await dispose(loaded?.doc);
   if(openTask?.id===id){
    openTask=null;
    if(rendering&&!controller.signal.aborted)retryRender=()=>open(path,show,page,{...options,isCurrent:undefined});
    set({canRetryRender:!!retryRender,loading:false,status:controller.signal.aborted?'':e?.message||String(e)});
   }
   throw controller.signal.aborted?stale():e;
  }
 }

 async function locate(page,meta={}){
  if(!doc)throw Error('请先打开 PDF。');
  if(meta.path&&meta.path!==s.path)throw stale();
  validPage(page,s.total);
  // A user turn owns the view from render start, before its page is published.
  if(!meta.isCurrent&&openTask?.delegated)cancelOpen();
  pageTask?.controller.abort(stale());
  const id=++pageGeneration,source=doc,began=epoch,controller=new AbortController();
  const before=s,oldFrame=frame;
  pageTask={id,controller};
  retryRender=null;
  set({canRetryRender:false,pagePending:true,delegatedPage:!!meta.isCurrent,status:''});
  let prepared
  try{
   prepared=await render({doc:source,page,zoom:s.zoom,fit:s.fit,...layout,signal:controller.signal});
   if(pageTask?.id!==id||epoch!==began||controller.signal.aborted||(meta.isCurrent&&!meta.isCurrent()))throw stale();
   if(meta.source==='wheel'&&page===s.page-1&&prepared)prepared={...prepared,wheelBottom:true};
   pageTask=null;frame=prepared;position++;
   set({page,...(meta.reveal?{visible:true}:{}),pagePending:false,viewRevision:s.viewRevision+1,locationNotice:meta.notice||meta.title||'已定位到第 '+page+' 页',status:''});
  }catch(e){
   if(pageTask?.id===id){
    pageTask=null;
    if(!controller.signal.aborted&&(!meta.isCurrent||meta.isCurrent()))retryRender=()=>locate(page,{...meta,isCurrent:undefined});
    set({canRetryRender:!!retryRender,pagePending:false,status:controller.signal.aborted?'':e?.message||String(e)});
   }
   throw controller.signal.aborted?stale():e;
  }

  const revision=s.viewRevision;
  try{
   if(meta.reveal)await meta.show?.();
   if(present)await displayed(revision);
  }catch(e){
   if(revision===s.viewRevision){
    frame=oldFrame;position++;
    set({...before,pagePending:false,viewRevision:revision+1,status:e.message});
   }
   throw e;
  }
  await sync();
  return s;
 }

 async function view(options){
  if(!s.visible||!doc)throw Error('请先打开 PDF。')
  const next=resolveView(options)
  position++
  set({...next,viewRevision:s.viewRevision+1,status:''})
  const result={path:s.path,page:s.page,...next}
  if(present)await displayed(s.viewRevision)
  await sync()
  return result
 }

 async function outline(){
  const id=epoch,source=doc;
  if(!source)throw Error('请先打开 PDF。');
  const items=await readOutline(source);
  current(id);
  set({outline:items});
  return items;
 }

 async function reveal(){
  if(!doc||s.visible)return;
  position++;
  set({visible:true,panel:null,viewRevision:s.viewRevision+1,status:'',loading:false,locationNotice:''});
  if(present)await displayed(s.viewRevision);
  await sync();
 }

 // Closing hides the reader view but keeps the in-memory document for this session.
 async function hide(collapsed){
  cancelOpen();
  cancelPageTask();
  // Only closing the tab retires the document and its outstanding text reads.
  if(!collapsed)epoch++;
  position++;
  lastSyncError='';
  retryRender=null;
  set({visible:false,collapsed,canRetryRender:false,pagePending:false,panel:null,viewRevision:s.viewRevision+1,locationNotice:'',syncError:''});
  return sync();
 }
 const close=()=>hide(false);

 async function run(a={},turn={},show=()=>{},isCurrent=()=>true,jobId){
  if(!isCurrent())throw stale();
  if(a.action==='open'&&a.relative!==undefined)throw Error('打开 PDF 请使用指定页序，不能使用 relative。');
  // A later correction may restore an earlier revision after a manual turn.
  if(jobId&&corrected?.jobId===jobId&&corrected.order>(turn.order??0))turn=corrected.turn;
  if(turn.invalid)throw stale();
  for(const view of syncing){
   if(view.visible&&view.path===turn.path&&(view.version??'')===(turn.version??'')&&
      turn.viewRevision<view.viewRevision&&view.displayedAt<=turn.insertedAt){
    turn={...turn,page:view.page,viewRevision:view.viewRevision};
   }
  }
  if(jobId&&(s.pagePending||s.loading||(turn.viewRevision!=null&&turn.viewRevision!==s.viewRevision))&&!['pages','bookmark_add','bookmark_list'].includes(a.action)){
   if(a.action==='navigate'&&s.visible&&turn.path===s.path&&(!turn.version||turn.version===s.version)&&
      Number.isInteger(turn.page)&&Number.isInteger(a.relative)&&a.page===undefined){
    const target=turn.page+a.relative;
    if(target>=1&&target<=s.total)throw Error('阅读位置已变化，未翻页。发言时在第 '+turn.page+' 页，原目标为第 '+target+' 页。如需解释，请直接用 pages(page='+target+') 取文，保留用户当前视图。');
   }
   throw moved();
  }
  if(a.action==='open'){
   const opened=await open(a.path,show,a.page,{isCurrent,strictPage:true});
   return {path:opened.path,page:opened.page};
  }
  if(a.action==='close'){
   await close();
   if(!isCurrent())throw stale();
   return {visible:false};
  }
  const began=epoch,at=position,initialPageGeneration=pageGeneration;
  const check=()=>current(began,isCurrent);

  if(a.action==='pages'){
   if(!doc||(!s.visible&&!(s.collapsed&&turn.path===s.path)))throw Error('请先打开 PDF。');
   if(a.path&&a.path!==s.path)throw stale();
   if(turn.path&&turn.path!==s.path)throw stale();
   if(turn.version&&s.version&&turn.version!==s.version)throw stale();
   if(a.page!==undefined&&a.relative!==undefined)throw Error('page 和 relative 不能同时指定。');
   const hasTurnPage=Object.prototype.hasOwnProperty.call(turn,'page');
   if(hasTurnPage)validPage(turn.page,s.total);
   const base=turn.path===s.path&&hasTurnPage?turn.page:s.page;
   const relative=a.relative!==undefined;
   let target;
   if(a.page!==undefined){if(!Number.isInteger(a.page))throw Error('请指定有效的文件页序。');target=a.page}
   else if(relative){if(!Number.isInteger(a.relative))throw Error('relative 必须是整数。');target=base+a.relative}
   else target=base;
   if(!Number.isInteger(target))throw Error('请指定有效的文件页序。');
   if(target<1)throw Error(relative?'前面没有更多页了。':'这一页不存在。');
   if(target>s.total)throw Error(relative?'后面没有更多页了。':'这一页不存在。');
   check();
   const path=s.path,source=doc;
   const {text,truncated}=await readPageText(source,target);
   check();
   return truncated?{path,page:target,text,truncated:true}:{path,page:target,text};
  }

  if(a.action==='navigate'){
   if(!s.visible||!doc)throw Error('请先打开 PDF。');
   if(a.path&&a.path!==s.path)throw stale();
   if(turn.path&&turn.path!==s.path)throw stale();
   if(turn.version&&s.version&&turn.version!==s.version)throw stale();
   if(a.page===undefined&&a.relative===undefined)throw Error('请指定要前往的文件页序。');
   if(a.page!==undefined&&a.relative!==undefined)throw Error('page 和 relative 不能同时指定。');
   const hasTurnPage=Object.prototype.hasOwnProperty.call(turn,'page');
   if(hasTurnPage)validPage(turn.page,s.total);
   const base=turn.path===s.path&&hasTurnPage?turn.page:s.page;
   const relative=a.relative!==undefined;
   let target;
   if(a.page!==undefined){if(!Number.isInteger(a.page))throw Error('请指定有效的文件页序。');target=a.page}
   else{if(!Number.isInteger(a.relative))throw Error('relative 必须是整数。');target=base+a.relative}
   if(!Number.isInteger(target))throw Error('请指定有效的文件页序。');
   if(relative)target=Math.max(1,Math.min(target,s.total));
   else if(target<1||target>s.total)throw Error('这一页不存在。');
   if(jobId&&turn.viewRevision!=null&&turn.viewRevision!==s.viewRevision)throw moved();
   const path=s.path;
   check();
   await locate(target,{isCurrent,notice:'AI 已定位到第 '+target+' 页'});
   check();
   if(position!==at+1)throw stale();
   return {path,page:target};
  }

  if(a.action==='view'){
   if(!s.visible||!doc)throw Error('请先打开 PDF。');
   if(a.path&&a.path!==s.path)throw stale();
   if(turn.path&&turn.path!==s.path)throw stale();
   if(turn.version&&s.version&&turn.version!==s.version)throw stale();
   const options={};
   if(Object.prototype.hasOwnProperty.call(a,'fit'))options.fit=a.fit;
   if(Object.prototype.hasOwnProperty.call(a,'zoom'))options.zoom=a.zoom;
   const result=await view(options);
   check();
   if(position!==at+1)throw stale();
   return result;
  }

  if(['bookmark_add','bookmark_list','bookmark_open','bookmark_remove','bookmark_update'].includes(a.action)){
   let target=turn.path?{...turn,...(turn.path===s.path?{total:s.total,version:s.version}:{})}:s;
   if(a.action==='bookmark_add'){
    if(!s.visible||!doc||target.path!==s.path||(turn.version&&turn.version!==s.version))throw stale();
    if(a.path&&a.path!==s.path){
     const other=await load(a.path,new AbortController().signal);
     try{
      check();
      const total=other.doc.numPages;
      validPage(a.page,total);
      target={path:other.path||a.path,total,version:other.version,page:a.page};
     }finally{if(other.doc!==doc)await dispose(other.doc)}
    }else validPage(a.page??target.page,s.total);
    if(!a.title?.trim()&&m.t)a={...a,title:m.t('page',{page:a.page??target.page}),defaultTitle:true};
   }
   const result=await call('bookmark',{args:a,view:target,jobId});
   check();
   if(['bookmark_add','bookmark_update','bookmark_remove'].includes(a.action)){
    try{
     const list=await call('bookmark',{args:{action:'bookmark_list',path:result?.path||target.path},view:target});
     check();
     if(s.path===(result?.path||target.path))set({bookmarks:Array.isArray(list?.bookmarks)?list.bookmarks:[]});
    }catch(e){
     if(began!==epoch||!isCurrent())throw stale();
     if(s.visible)set({status:'书签已保存，列表刷新失败，请重新打开书签面板。'});
    }
   }
   if(a.action==='bookmark_open'&&result?.bookmark){
    if(at!==position||initialPageGeneration!==pageGeneration)throw stale();
    check();
    const bookmark=result.bookmark,notice='已定位到书签 '+(bookmark.title||'');
    if(result.path===s.path&&!result.reload){
     await locate(bookmark.page,{notice,isCurrent,reveal:!s.visible,show});
     check();
     if(position!==at+1)throw stale();
    }else{
     await open(result.path,show,bookmark.page,{isCurrent,strictPage:true,notice});
     if(position!==at+1)throw stale();
    }
   }
   if(result?.reload){const {reload,...publicResult}=result;return publicResult}
   return result;
  }
  throw Error('未知的阅读操作。');
 }

 function panelVisibility(visible){
  if(visible)return reveal();
  if(s.visible||openTask)return hide(true);
 }
 function activeChapter(){
  let best;
  function walk(items){
   for(const item of items){
    if(item.page<=s.page&&item.page>=(best?.page??1))best=item;
    walk(item.items??[]);
   }
  }
  walk(s.outline);
  return best;
 }
 const m={retryRender:()=>retryRender?.(),panelVisibility,activeChapter,set,call,open,run,outline,locate,view,reveal,close,cancelOpen,sync,syncOnSend,syncSubmission,retrySync:()=>sync(),setLayout:next=>{layout={...layout,...next}},snapshot:()=>s,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f)},doc:()=>doc,frame:()=>frame,page:page=>locate(page)};
 return m;
}
