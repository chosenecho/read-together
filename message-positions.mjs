// In-memory bridge between DSH message events and reading locations.
// Message ids never leave the host plugin.
function sessionId(value) {
 if(typeof value==='string')return value
 return value?.agent?.session?.id ?? value?.session?.id ?? value?.sessionId ?? (typeof value?.id==='string'?value.id:undefined)
}
function positionOf(view) {
 return view?.visible!==false&&typeof view?.path==='string'&&view.path&&Number.isInteger(view.page)&&view.page>0
  ?{path:view.path,page:view.page,...(typeof view.version==='string'?{version:view.version}:{}),...(Number.isInteger(view.viewRevision)?{viewRevision:view.viewRevision}:{})}:null
}
function viewKey(view) {
 return view&&typeof view.path==='string'&&view.path?JSON.stringify([view.path,view.version??'']):null
}

export function createMessagePositions() {
 const pending=new Map()
 const sessions=new Map()
 function state(sid) {
  let value=sessions.get(sid)
  if(!value) sessions.set(sid,value={turn:undefined,view:undefined,visible:false,entries:new Map(),current:[]})
  return value
 }
 function retire(value) {
  for(const entry of value.entries.values()) entry.valid=false
  value.current=[]
 }
 function invalidate(input) {
  const sid=sessionId(input),value=sid&&sessions.get(sid)
  if(!value)return false
  retire(value)
  for(const [id,item] of pending)if(item.sid===sid)pending.delete(id)
  return true
 }
 function observeView(input,view) {
  const sid=sessionId(input)
  if(!sid)return false
  const value=state(sid),visible=view?.visible!==false,key=viewKey(view)
  // A painted page can reach the host after inbox insertion. Only repair
  // snapshots taken after that paint, never those preceding a manual turn.
  const changed=!visible||!key||(value.visible&&value.view!==key)
  function reconcile(item){
   if(Number.isFinite(view?.displayedAt)&&view.displayedAt<=item.insertedAt&&!item.committed){
    item.position=positionOf(view)
    return true
   }
   return !changed
  }
  for(const [id,item] of pending)if(item.sid===sid&&!reconcile(item))pending.delete(id)
  value.current=value.current.filter(entry=>{
   if(reconcile(entry))return true
   entry.valid=false
   return false
  })
  value.view=key
  value.visible=visible&&!!key
  return true
 }
 function recordInserted(input,view) {
  const sid=sessionId(input),message=input?.message??input,id=message?.id,position=positionOf(view??input?.view??input?.position)
  if(!sid||typeof id!=='string'||!id)return false
  const value=state(sid)
  if(position&&!value.visible){
   const key=viewKey(view??input?.view??input?.position)
   if(key){value.view=key;value.visible=true}
  }
  pending.set(id,{sid,position,insertedAt:performance.timeOrigin+performance.now()})
  return true
 }
 function recordClaimed(input,maybeMessages) {
  const sid=sessionId(input),turn=input?.turn
  if(!sid)return[]
  const list=Array.isArray(maybeMessages)?maybeMessages:Array.isArray(input?.messages)?input.messages:[input?.message??input]
  const value=state(sid)
  if(value.turn!==turn){
   retire(value)
   value.entries.clear()
   value.turn=turn
  }
  for(const message of list){
   const id=message?.id,saved=typeof id==='string'&&pending.get(id)
   if(!saved||saved.sid!==sid)continue
   pending.delete(id)
   const entry={id,insertedAt:saved.insertedAt,position:saved.position?{...saved.position}:null,valid:true}
   value.entries.set(id,entry)
   value.current=value.current.filter(item=>item.id!==id)
   value.current.push(entry)
  }
  return contextFor(sid)
 }
 function contextFor(input) {
  const sid=sessionId(input),value=sid&&sessions.get(sid)
  if(!value?.visible)return[]
  const list=value.current.map(entry=>entry.valid&&entry.position?{path:entry.position.path,page:entry.position.page}:null)
  return list.some(Boolean)?list:[]
 }
 function sourceFor(input,messageId) {
  const sid=sessionId(input),value=sid&&sessions.get(sid),id=messageId??input?.messageId
  if(!value)return null
  const valid=value.current.filter(item=>item.valid)
  const located=valid.filter(item=>item.position)
  const entry=id!=null?valid.find(item=>item.id===id):valid.length===1?valid[0]:located.length===1?located[0]:undefined
  if(!entry)return null
  const result={messageId:entry.id,...(entry.position??{})}
  Object.defineProperty(result,'insertedAt',{value:entry.insertedAt,enumerable:false})
  Object.defineProperty(result,'sessionId',{value:sid,enumerable:false})
  return result
 }
 function sourceAt(input,index){
  const entry=sessions.get(sessionId(input))?.current[index-1]
  return entry?.valid&&entry.position?sourceFor(input,entry.id):null
 }
 function commit(source,view) {
  const sid=sessionId(source),id=source?.messageId,position=positionOf(view??source?.position??source?.view)
  const value=sid&&sessions.get(sid),entry=id&&value?.entries.get(id)
  if(!value||!entry||!position)return false
  entry.position={...position}
  entry.valid=true
  entry.committed=true
  if(!value.current.includes(entry))value.current.push(entry)
  value.view=viewKey(view??source?.position??source?.view)??value.view
  value.visible=true
  return true
 }
 function clear(input) {
  if(input==null){pending.clear();sessions.clear();return}
  const sid=sessionId(input)
  for(const [id,item] of pending)if(item.sid===sid)pending.delete(id)
  sessions.delete(sid)
 }
 function hasClaimed(input) {
  const sid=sessionId(input),value=sid&&sessions.get(sid)
  return value?.turn!==undefined
 }
 return {
  inserted:recordInserted,recordInserted,
  claimed:recordClaimed,recordClaimed,
  observeView,
  context:contextFor,currentContext:contextFor,
  sourceAt,source:sourceFor,sourcePosition:sourceFor,
  commit,commitSuccess:commit,
  invalidate,close:invalidate,switchView:invalidate,
  hasClaimed,
  clear,
  size:()=>({pending:pending.size,sessions:sessions.size}),
 }
}

export default createMessagePositions
