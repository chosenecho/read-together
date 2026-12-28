import zh from './locale/zh.json' with {type:'json'}
import en from './locale/en.json' with {type:'json'}
import ja from './locale/ja.json' with {type:'json'}
import es from './locale/es.json' with {type:'json'}
import fr from './locale/fr.json' with {type:'json'}
import de from './locale/de.json' with {type:'json'}
import ru from './locale/ru.json' with {type:'json'}
import pt from './locale/pt.json' with {type:'json'}
import * as pdfjs from 'pdfjs-dist';
import {createReaderModel} from './navigation.mjs';
import {renderPDFPage,createPaintMonitor} from './page-render.mjs';
import {createReaderUI} from './ui.mjs';
import {pollReader} from './delivery.mjs';
import {bindQuoteInput,unavailableQuote} from './quote.mjs';
pdfjs.GlobalWorkerOptions.workerSrc='/ka-reading-worker';
window.__ModuleLoader__.load({id:'dsh-reading-together',factory(require){
 const {createElement:h,useState,useEffect,useLayoutEffect,useSyncExternalStore}=require('react'),{ZoomControls,Modal,Button,Menu,Input,Tooltip,formatQuoteText}=require('@deepseek-ai/dsh-client-ui-primitives/client'),models=new Map();
const dictionaries={zh:zh.reader,en:en.reader,ja:ja.reader,es:es.reader,fr:fr.reader,de:de.reader,ru:ru.reader,pt:pt.reader};
let t,host,locale;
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
 m.t=t;
 m.translation=()=>{
  const language=locale.getSnapshot()?.active;
  if(typeof language!=='string'||!/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/i.test(language))return;
  // A missing UI dictionary must not change the translation target.
  const prompt=dictionaries[language]?.prompt||`Translate the following text into the language with BCP 47 tag "${language}":`;
  return {language,prompt};
 };
 m.sources=[];
 m.onQuoted=({raw,path,page,detail})=>{
  const source={token:formatQuoteText(raw),path,page,detail,...m.quoteSpot};
  m.sources.push(source);
  m.quoteSpot=null;
  if(host.isFullscreen()){
   // Collapse keeps the manual presentation mode and the mounted PDF.
   host.toggleExpanded();
   if(host.isExpanded()){m.focusPaper?.();m.set({feedback:'reveal'});return}
   m.set({returnTo:source});
  }
 };

 m.subscribe(()=>paint.invalidate(m.snapshot().viewRevision));
 models.set(sid,m);return m;
}
return {inject:['locale','slots','sidebarRightTabs','sidebarRight'],apply(ctx){
host=ctx.sidebarRight;
const ns='readingTogether';
locale=ctx.locale;
ctx.effect(()=>locale.register(ns,dictionaries));
t=ctx.locale.bind(ns);
const useLanguage=()=>useSyncExternalStore(fn=>ctx.locale.subscribe(fn),()=>ctx.locale.getSnapshot());
const key='dsh-reading',kind='reading',show=sid=>ctx.sidebarRight.openTabIn(sid,kind),slot=(name,attrs,body)=>ctx.effect(()=>ctx.slots.inject(name,()=>ctx.slots.register({name,...attrs},body)));
const icon=({size=22,className})=>h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round',className,'aria-hidden':true},h('path',{d:'M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1m0-14c2-2 5-2 9-1v14c-4-1-7-1-9 1m0-14v14'}));
ctx.effect(()=>ctx.sidebarRightTabs.register({id:key,kind,title:()=>t('reading'),keepMounted:true,guide:[{id:'reading',order:41,title:()=>t('reading'),description:()=>t('intro'),icon}]}));ctx.effect(()=>ctx.sidebarRight.registerCloseHandler(kind,sid=>{models.get(sid)?.set({returnTo:null});void models.get(sid)?.close().catch(()=>{})}));
// RC.1 publishes only accepted local submissions, with their original send time.
function SubmissionPositions({sessionId,useSession}){
 const pending=useSession(state=>state.pendingSubmissions);
 const seen=require('react').useRef(new Set());
 useLayoutEffect(()=>{
  for(const {requestId,time} of pending){
   if(!seen.current.has(requestId))model(sessionId).syncSubmission(requestId,time);
  }
  seen.current=new Set(pending.map(item=>item.requestId));
 },[sessionId,pending]);
 return null;
}
function Entry({sessionId,inputActions,useSession}){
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
},[sessionId]);return h(SubmissionPositions,{key:sessionId,sessionId,useSession})}

// rc.4's native QuotePreview is display-only. Keep removal and editing native.
// Scope source commands to exact quote projections still present in this draft.
function SourceActions({sessionId,useInput}){
 useLanguage();
 const m=model(sessionId),s=useSyncExternalStore(m.subscribe,m.snapshot);
 const draft=useInput(state=>state.draft);
 const sending=useInput(state=>state.phase==='sending');
 useLayoutEffect(()=>{if(sending)m.syncOnSend()},[m,sending]);
 const [open,setOpen]=useState(false);
 const [failed,setFailed]=useState(false);
 const active=require('react').useRef(false);
 useLayoutEffect(()=>{active.current=true;return()=>{active.current=false}},[sessionId]);
 const used=new Map();
 const sources=m.sources.flatMap(source=>{
  const offset=draft.indexOf(source.token,used.get(source.token)||0);
  if(offset<0)return [];
  used.set(source.token,offset+source.token.length);
  return [{...source,offset}];
 }).sort((a,b)=>a.offset-b.offset);
 useEffect(()=>{m.sources=sources},[draft,m]);
 const go=async(source,back)=>{
  setOpen(false);setFailed(false);
  const reveal=()=>{if(active.current)return show(sessionId)};
  try{
   if(!back&&(source.path!==s.path||!s.visible)){
    await m.open(source.path,reveal,source.page,{strictPage:true,isCurrent:()=>active.current});
   }else{
    if(!back&&source.page!==s.page)await m.locate(source.page,{isCurrent:()=>active.current});
    if(!active.current)return;
    await reveal();
   }
   if(!active.current)return;
   m.set({returnTo:null,spot:{...source,stamp:Date.now()}});
  }catch{if(active.current)setFailed(true)}
 };
 if(!s.returnTo&&!sources.length)return null;
 return h('div',{style:{display:'flex',gap:2,alignItems:'center'}},
  s.returnTo&&h(Button,{size:'sm',onClick:()=>go(s.returnTo,true)},t('returnReading')),
  sources.length>0&&h(Menu,{open,portal:true,compact:true,side:'top',align:'start',
   anchor:h(Button,{size:'sm',title:t('locate'),'aria-label':t('locate'),'aria-expanded':open,onClick:()=>setOpen(!open)},h(icon,{size:16})),
   items:sources.map((source,i)=>({id:String(i),label:h('span',{style:{display:'block',maxWidth:'min(300px,70vw)',whiteSpace:'normal',overflowWrap:'anywhere'}},source.path+' · '+source.detail+' · '+source.token.split('\n')[1].slice(2,38))})),
   onSelect:id=>go(sources[Number(id)],false),onClose:()=>setOpen(false)}),
  failed&&h('small',{role:'alert'},t('lost')));
}
slot('conversation.input.left',{id:key},SourceActions);
const Body=createReaderUI(require('react'),ZoomControls,model,show,pdfjs.TextLayer,{Modal,Button,Menu,Input,Tooltip,t,useLanguage});
slot('conversation.session.header.actions',{id:key},Entry);
slot('conversation.hero.options',{id:key},Entry);
slot('sidebar.right.pane.tab',{key},Body);
slot('sidebar.right.pane.tab.title',{key},({sessionId})=>{
 useLanguage();
 const m=model(sessionId),s=useSyncExternalStore(m.subscribe,m.snapshot);
 return h('span',{title:s.path,'aria-label':s.path?t('tab',{path:s.path}):t('reading'),style:{display:'flex',gap:5,alignItems:'center',minWidth:0}},
  h(icon,{size:15}),h('span',{style:{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},s.path.split('/').pop()||t('reading')))
});
function Preview({sessionId,absolutePath}){
 useLanguage();
 const [state,setState]=useState('preview');
 return h(Button,{size:'sm',disabled:state==='opening',title:t(state),'aria-label':t(state),onClick:async()=>{
  setState('opening');
  try{await model(sessionId).open(absolutePath,()=>show(sessionId));setState('preview')}
  catch{setState('retry')}
 }},t(state==='preview'?'reading':state))
}
slot('sidebar.right.tab.document.actions',{id:key},({sessionId,absolutePath})=>/\.pdf$/i.test(absolutePath)?h(Preview,{key:absolutePath,sessionId,absolutePath}):null)
}}}})
