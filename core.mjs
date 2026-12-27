import {isAbsolute} from 'node:path'

export function localRoot(scope,sessionId){
 if(typeof sessionId!=='string'||!sessionId.trim())return
 if(scope?.sessionId!==sessionId||!Array.isArray(scope.roots))return
 const [binding]=scope.roots
 if(binding?.host?.kind!=='local')return
 const {rootDir}=binding
 if(typeof rootDir==='string'&&!rootDir.includes('\0')&&isAbsolute(rootDir))return rootDir
}

const slash=p=>String(p).replaceAll(String.fromCharCode(92),'/')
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
 const rootDir=localRoot(await ctx.workspaceFiles.scopeOf(sessionId),sessionId)
 if(!rootDir||typeof path!=='string'||!path.toLowerCase().endsWith('.pdf')||path.replaceAll(String.fromCharCode(92),'/').split('/').includes('..')||[...path].some(c=>c.charCodeAt(0)<32)) throw Error('请选择当前工作区内的 PDF。')
 const root=await ctx.fs.resolve(rootDir),file=await ctx.fs.resolve(path,{cwd:rootDir})
 if(!await ctx.fs.contains(root,file)) throw Error('PDF 必须位于当前工作区。')
 const stat=await ctx.fs.stat(file)
 if(!stat) throw Error('找不到 PDF，请刷新文件列表。'); if(stat.type!=='file'||stat.size>maxPDFBytes) throw Error('体验版支持不超过 64 MiB 的 PDF。')
 const bytes=await ctx.fs.readBytes(file,undefined,maxPDFBytes)
 if(!Buffer.from(bytes).subarray(0,1024).includes(Buffer.from('%PDF-'))||(await ctx.fs.stat(file))?.version!==stat.version) throw Error('PDF 无效或读取时已变化。')
 return {data:Buffer.from(bytes),version:stat.version}
}
