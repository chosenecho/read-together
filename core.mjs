const slash=p=>String(p).replaceAll(String.fromCharCode(92),'/')
// Relative PDF paths and the bookmark store must have exactly one local owner.
export function localRoot(scope,sid){
 const roots=scope?.roots
 const binding=Array.isArray(roots)&&roots.length===1?roots[0]:null
 const dir=binding?.rootDir
 if(!sid||scope?.sessionId!==sid||binding?.host?.kind!=='local'||
    typeof dir!=='string'||dir.includes('\0')||
    !/^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(dir))
  throw Error('PDF 需要唯一的本机工作区绝对路径。')
 return dir
}

export function relativeName(root,target){
 const base=slash(root.displayPath??root).replace(/[/]$/,'')+'/'
 const full=slash(target.displayPath??target)
 if(!full.startsWith(base)&&!(/^[A-Za-z]:\//.test(base)&&full.toLowerCase().startsWith(base.toLowerCase())))throw Error('无法确定工作区相对路径。')
 return full.slice(base.length)
}
export function writePolicy(ctx,sid){
 const service=ctx.get?.('sandboxPolicy');if(!service)return
 const session=ctx.sessions.get(sid);if(!session)throw Error('会话不可用')
 return service.resolve({session})
}
const maxPDFBytes=64*1024*1024

// Desktop encodes mtime in nanoseconds in dev:ino:size:mtimeNs:ctimeNs.
function modified(entry){
 const parts=String(entry.version).split(':')
 const ms=entry.mtimeMs??(parts.length===5?Number(parts[3])/1e6:NaN)
 return Number.isFinite(ms)?ms:null
}

export async function listPDFs(fs,workspaceRoot,currentPath,signal){
 const root=await fs.resolve(workspaceRoot)
 const folders=[{target:root,prefix:''}],seen=new Set(),files=[]
 let skipped=0,current
 if(currentPath){
  try{current=(await fs.resolve(currentPath,{cwd:workspaceRoot})).targetKey}catch{/* The open file may have moved. */}
 }
 for(const {target,prefix} of folders){
  signal?.throwIfAborted()
  const key=target.targetKey??target
  if(seen.has(key))continue
  seen.add(key)
  let entries
  try{entries=await fs.listDir(target,signal)}catch(e){
   if(!prefix||signal?.aborted)throw e
   skipped++;continue
  }
  for(const entry of entries){
   const {name,type,target:child,size}=entry
   if(!name||name.includes(String.fromCharCode(92))||name.startsWith('.')||/[\/\x00-\x1f]/.test(name))continue
   if(type==='directory'?name==='node_modules':type!=='file'||!name.toLowerCase().endsWith('.pdf'))continue
   if(!child||!await fs.contains(root,child))continue
   const path=prefix+name
   if(type==='directory')folders.push({target:child,prefix:path+'/'})
   else files.push({path,size,modified:modified(entry),tooLarge:size>maxPDFBytes,
    current:path===currentPath||!!current&&child.targetKey===current})
  }
 }
 files.sort((a,b)=>(b.modified??-Infinity)-(a.modified??-Infinity)||a.path.localeCompare(b.path))
 return {files,skipped}
}

export async function readPDF(ctx,sessionId,path) {
 return readScopedPDF(ctx.fs,localRoot(await ctx.workspaceFiles.scopeOf(sessionId),sessionId),path)
}

export async function readScopedPDF(fs,rootDir,path){
 if(typeof path!=='string'||!path.toLowerCase().endsWith('.pdf')||path.replaceAll(String.fromCharCode(92),'/').split('/').includes('..')||[...path].some(c=>c.charCodeAt(0)<32)) throw Error('请选择当前工作区内的 PDF。')
 const root=await fs.resolve(rootDir),file=await fs.resolve(path,{cwd:rootDir})
 if(!await fs.contains(root,file)) throw Error('PDF 必须位于当前工作区。')
 const stat=await fs.stat(file)
 if(!stat) throw Error('找不到 PDF，请刷新文件列表。'); if(stat.type!=='file'||stat.size>maxPDFBytes) throw Error('体验版支持不超过 64 MiB 的 PDF。')
 const bytes=await fs.readBytes(file,undefined,maxPDFBytes)
 if(!Buffer.from(bytes).subarray(0,1024).includes(Buffer.from('%PDF-'))||(await fs.stat(file))?.version!==stat.version) throw Error('PDF 无效或读取时已变化。')
 return {path:relativeName(root,file),data:Buffer.from(bytes),version:stat.version}
}
