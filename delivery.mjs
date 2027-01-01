async function retry(call,action,data){
  for(let attempt=1;;attempt++){
    try{return await call(action,data)}catch(error){
      if(attempt===3)throw error
      await new Promise(resolve=>setTimeout(resolve,150*attempt))
    }
  }
}

export async function runReaderJob(reader,job,active,reveal,sessionSignal){
  const controller=new AbortController(),{signal}=controller
  const stop=()=>controller.abort()
  const current=()=>!signal.aborted&&active()&&Date.now()<job.deadline
  let checking=false,ownsView
  async function check(){
    try{if(!(await reader.call('active',{jobId:job.id},signal)).active)stop()}
    catch{stop()}
  }
  async function poll(){
    if(!current()||(ownsView&&!ownsView()))return stop()
    if(checking)return
    checking=true
    try{await check()}finally{checking=false}
  }
  async function verify(localSignal,valid){
    if(!current()||localSignal.aborted||!valid())return stop()
    ownsView=valid
    localSignal.addEventListener('abort',stop)
    // A transport may ignore abort. Release the view independently of its reply.
    let release
    const cancelled=new Promise(resolve=>{release=resolve})
    signal.addEventListener('abort',release)
    try{await Promise.race([check(),cancelled])}
    finally{
      signal.removeEventListener('abort',release)
      localSignal.removeEventListener('abort',stop)
      ownsView=undefined
    }
  }
  if(sessionSignal?.aborted)stop()
  sessionSignal?.addEventListener('abort',stop)
  const deadline=setTimeout(stop,Math.max(0,job.deadline-Date.now()))
  const timer=setInterval(poll,1000)
  try{return await reader.run(job.args,job.turn,reveal,current,job.id,verify)}
  finally{
    clearInterval(timer)
    clearTimeout(deadline)
    sessionSignal?.removeEventListener('abort',stop)
    stop()
  }
}

export async function pollReader(call,active,execute){
  const job=await call('poll')
  if(!job.id||!active())return
  // One token per delivery attempt, reused only for transport retries.
  const token=crypto.getRandomValues(new Uint32Array(4)).join('-')
  const claim={id:job.id,token}
  if(!(await retry(call,'claim',claim)).claimed)return
  let result
  try{result=await execute(job)}catch(error){result={error:error.message}}
  await retry(call,'ack',{...claim,result})
}
