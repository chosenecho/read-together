import * as pdfjs from 'pdfjs-dist';
import {createReaderModel} from './navigation.mjs';
import {renderPDFPage,createPaintMonitor} from './page-render.mjs';
import {createReaderUI} from './ui.mjs';
import {pollReader} from './delivery.mjs';
import {bindQuoteInput,unavailableQuote} from './quote.mjs';
pdfjs.GlobalWorkerOptions.workerSrc='/ka-reading-worker';
window.__ModuleLoader__.load({id:'dsh-reading-together',factory(require){
 const {createElement:h,useEffect,useLayoutEffect,useSyncExternalStore}=require('react'),{ZoomControls,Modal,Button}=require('@deepseek-ai/dsh-client-ui-primitives/client'),models=new Map();
function model(sid){
 if(models.has(sid))return models.get(sid);
 const request=(action,data={},signal)=>fetch('/ka-reading',{signal,method:'POST',headers:{'Content-Type':'application/json','X-KA-Reading':'1'},body:JSON.stringify({sessionId:sid,action,...data})});
 const call=async(action,data={},signal)=>{const r=await request(action,data,signal);if(!r.ok)throw Error('阅读连接失败');const v=await r.json();if(v.error)throw Error(v.error);return v};
 const decode=value=>value===null?'':decodeURIComponent(value);
 const load=async(path,signal)=>{
  const r=await request('load',{path},signal);if(!r.ok)throw Error('阅读连接失败');
  if(r.headers.get('content-type')?.split(';')[0]!=='application/pdf'){const v=await r.json();throw Error(v.error||'无法打开 PDF')}
  const data=new Uint8Array(await r.arrayBuffer()),task=pdfjs.getDocument({
   data,isEvalSupported:false,
   // Keep PDF.js CMap lookups on the authenticated plugin origin, including Desktop.
   cMapUrl:'/ka-reading-cmap?file=/',cMapPacked:true,useWorkerFetch:false
  });
  const abort=()=>{void task.destroy().catch(()=>{})};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  try{const doc=await task.promise;return {doc,version:decode(r.headers.get('x-ka-reading-version')),path:decode(r.headers.get('x-ka-reading-path'))||path}}
  finally{signal?.removeEventListener('abort',abort)}
 };
 const paint=createPaintMonitor();
 const m=createReaderModel({call,load,present:paint.wait,render:request=>renderPDFPage(request)});
 m.painted=paint.report;
 m.insertQuote=unavailableQuote;
 m.subscribe(()=>paint.invalidate(m.snapshot().viewRevision));
 models.set(sid,m);return m;
}
return {inject:['slots','sidebarRightTabs','sidebarRight'],apply(ctx){const key='dsh-reading',kind='reading',show=sid=>ctx.sidebarRight.openTabIn(sid,kind),slot=(name,attrs,body)=>ctx.effect(()=>ctx.slots.inject(name,()=>ctx.slots.register({name,...attrs},body)));
const icon=({size=22,className})=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round',className,'aria-hidden':true},h('path',{d:'M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1m0-14c2-2 5-2 9-1v14c-4-1-7-1-9 1m0-14v14'}));
ctx.effect(()=>ctx.sidebarRightTabs.register({id:key,kind,title:()=> '阅读',keepMounted:true,guide:[{id:'reading',order:41,title:()=> '阅读',description:()=> 'PDF 翻译与导读',icon}]}));ctx.effect(()=>ctx.sidebarRight.registerCloseHandler(kind,sid=>{void models.get(sid)?.close().catch(()=>{})}));
function Entry({sessionId,inputActions}){
 useLayoutEffect(()=>bindQuoteInput(model(sessionId),inputActions),[sessionId,inputActions]);
 useEffect(()=>{
 const m=model(sessionId);let stopped=false,timer;const active=()=>!stopped;
 const reveal=()=>{if(!stopped)return show(sessionId)};
 async function poll(){try{await pollReader(m.call,active,async j=>{
  if(stopped)throw Error('会话已切换');
  let live=true
  const verify=setInterval(async()=>{try{if(!(await m.call('active',{jobId:j.id})).active)live=false}catch{live=false}},1000)
  let result
  try{result=await m.run(j.args,j.turn,reveal,()=>active()&&live&&Date.now()<j.deadline,j.id)}finally{clearInterval(verify)}
  if(stopped)throw Error('会话已切换');
  if(j.args.action==='close'){
   const tabs=ctx.sidebarRight.tabsIn(sessionId).filter(t=>t.kind===kind);
   for(const tab of tabs){if(stopped)throw Error('会话已切换');await ctx.sidebarRight.closeIn(sessionId,tab.id)}
   if(stopped)throw Error('会话已切换');
   if(ctx.sidebarRight.tabsIn(sessionId).some(t=>t.kind===kind))throw Error('阅读视图尚未关闭，请重试');
  }
  return result;
 })}catch{}finally{if(!stopped)timer=setTimeout(poll,650)}}
 void poll();return()=>{stopped=true;clearTimeout(timer);m.cancelOpen()};
},[sessionId]);return null}

 const Body=createReaderUI(require('react'),ZoomControls,model,show,pdfjs.TextLayer,{Modal,Button});
slot('conversation.session.header.actions',{id:key},Entry);slot('conversation.hero.options',{id:key},Entry);slot('sidebar.right.pane.tab',{key},Body);slot('sidebar.right.pane.tab.title',{key},({sessionId})=>{const m=model(sessionId),s=useSyncExternalStore(m.subscribe,m.snapshot);return h('span',{title:s.path},s.path.split(/[\/]/).pop()||'阅读')});slot('sidebar.right.tab.document.actions',{id:key},({sessionId,absolutePath})=>/\.pdf$/i.test(absolutePath)?h('button',{type:'button',title:'在阅读工作区打开 PDF','aria-label':'阅读 PDF',style:{font:'inherit',color:'inherit',background:'transparent',border:0,borderRadius:8,padding:'6px 10px',cursor:'pointer'},onClick:async e=>{
 const button=e.currentTarget;
 button.disabled=true;
 try{await model(sessionId).open(absolutePath,()=>show(sessionId))}
 catch(error){
  model(sessionId).set({status:error.message});
  button.title=error.message;
  button.textContent='打开失败，重试';
 }finally{button.disabled=false}
}},'阅读'):null)
}}}})
