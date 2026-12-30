// One layer per local SessionFace, shared by duplicate mounts of this plugin.
// The host can acknowledge a submission without ever showing a local inbox row.
export function createSubmissionObserver(binding) {
 const records=new WeakMap(),inactive=new WeakMap()
 return function observe(sid,face,capture,publish) {
  if(typeof face?.beginSubmission!=='function')return
  let record=records.get(face)
  if(!record){
   inactive.get(face.beginSubmission)?.(face)
   const original=face.beginSubmission,own=Object.getOwnPropertyDescriptor(face,'beginSubmission')
   const observers=new Set()
   function restore(target=face){
    if(target!==face||observers.size)return false
    try {
     if(Object.getOwnPropertyDescriptor(face,'beginSubmission')?.value!==begin)return false
     if(own)Object.defineProperty(face,'beginSubmission',own)
     else delete face.beginSubmission
     return true
    } catch {return false}
   }
   function begin(input){
    if(!observers.size){
     restore()
     return original.call(this,input)
    }
    const observer=Array.from(observers).at(-1)
    if(this!==face)return original.call(this,input)
    let frame,time,handle,accepted=false
    try {
     time=performance.timeOrigin+performance.now()
     frame=observer.capture()
    } catch { /* A missing frame must not block the native send. */ }
    if(!frame)return original.call(this,input)
    const wrapped=Object.create(input,{onAccept:{value:function(...args){
     try { return input.onAccept?.apply(this,args) }
     finally {
      if(!accepted){
       accepted=true
       try {
        if(handle?.requestId&&binding(observer.sid)?.session===face)
         observer.publish(handle.requestId,time,frame)
       } catch { /* Preserve native callback exceptions and return values. */ }
      }
     }
    }}})
    handle=original.call(this,wrapped)
    return handle
   }
   record={observers,begin,restore}
   try {Object.defineProperty(face,'beginSubmission',{value:begin,configurable:true,writable:true,enumerable:own?.enumerable??false})}
   catch {return}
   records.set(face,record)
  }
  const observer={sid,capture,publish}
  record.observers.add(observer)
  return ()=>{
   if(!record.observers.delete(observer)||record.observers.size)return
   records.delete(face)
   // An outer wrapper may restore this function after the microtask.
   inactive.set(record.begin,record.restore)
   if(!record.restore())queueMicrotask(record.restore)
  }
 }
}
