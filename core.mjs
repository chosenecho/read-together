import {createHash} from 'node:crypto'
import {basename,parse,isAbsolute,relative,resolve,sep} from 'node:path'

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

// A reference travels through the existing reader, message snapshots and quotes.
// Never use its display label, list index or client-supplied path as a filesystem root.
function directory(dir){
 const label=(basename(dir)||'root').replace(/[\\/:\x00-\x1f]/g,'_')
 const id=createHash('sha256').update(dir).digest('hex').slice(0,12)
 return {dir,label,key:'@'+label+'~'+id+':'}
}
export const unavailable=()=>Object.assign(Error('PDF 目录不可用，请刷新后重新选择。'),{readerCode:'rootLost'})
const reference=/^(@[^/\\]+~[0-9a-f]{12}:)[/\\]/
const within=(dir,path)=>{
 const rel=relative(dir,path)
 return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)
}

// Compute display names from this request's verified roots only.
function nameRoots(roots){
 const parts=roots.map(({dir})=>dir.slice(parse(dir).root.length).split(sep)
  .filter(Boolean).map(p=>p.replace(/[\\/:\x00-\x1f]/g,'_')))
 const used=new Set()
 for(const root of [...roots].sort((a,b)=>a.dir<b.dir?-1:1)){
  const i=roots.indexOf(root)
  let peers=roots.map((_,j)=>j).filter(j=>j!==i&&roots[j].label===root.label)
  let label=root.label
  for(let n=2;peers.length&&n<=parts[i].length;n++){
   const parent=parts[i].at(-n)
   const next=peers.filter(j=>parts[j].at(-n)===parent)
   if(next.length<peers.length)label=parent+(n===2?' / ':' / … / ')+label
   peers=next
  }
  // Identical tails on separate volumes, or sanitized names that coincide.
  if(peers.length)label+=' ('+(1+roots.filter(r=>r.label===root.label&&r.dir<root.dir).length)+')'
  let unique=label
  for(let n=2;used.has(unique);n++)unique=label+' ('+n+')'
  used.add(unique)
  root.source=unique
 }
 return roots
}

export async function pdfRoots(ctx,sid,scope){
 const base=localRoot(scope,sid),primary=directory(base)
 const registry=ctx.get?.('workspaceRegistry')
 const envId=registry?.resolveBySession(sid)?.defaultEnvironmentId
 const resources=envId&&registry.environments.get(envId)?.resources
 const roots=[primary]
 if(!resources)return roots
 const dirs=resources.filter(r=>r.kind==='dir'&&typeof r.path==='string'&&isAbsolute(r.path)).map(r=>r.path)
 primary.detached=!dirs.some(dir=>within(dir,base))
 const session=ctx.sessions.get(sid)
 const policy=session&&ctx.get('sandboxPolicy')?.resolve({session})
 if(policy?.workspaceRoot!==base)return roots
 // Runtime grants can also include private storage belonging to other plugins.
 // Match exact registered physical directories only, even under full access.
 const grants=new Set(policy.additionalWritableRoots)
 for(const dir of dirs){
  if(!grants.has(dir)||roots.some(r=>within(r.dir,dir)))continue
  try{
   const target=await ctx.fs.resolve(dir)
   if(ctx.fs.processPath(target)!==dir||(await ctx.fs.stat(target))?.type!=='directory')continue
   roots.push(directory(dir))
  }catch{/* A missing or remapped extra directory is not available. */}
 }
 return nameRoots(roots)
}

export function pdfLocation(roots,path,root){
 if(typeof path!=='string'||!path.toLowerCase().endsWith('.pdf')||slash(path).split('/').includes('..')||/[\x00-\x1f]/.test(path))throw Error('请选择当前工作区内的 PDF。')
 const tagged=reference.exec(path)
 const requested=root??tagged?.[1]
 const absolute=isAbsolute(path)
 let owner=roots[0]
 if(requested!==undefined){
  owner=roots.find(r=>r.key===requested||r.dir===requested)
  if(!owner||tagged&&owner.key!==tagged[1])throw unavailable()
 }else if(absolute){
  owner=roots.filter(r=>within(r.dir,path)).sort((a,b)=>b.dir.length-a.dir.length)[0]
  if(!owner)throw Error('PDF 必须位于当前工作区。')
 }
 if(owner.detached)throw unavailable()
 if(tagged)path=path.slice(tagged[0].length)
 if(absolute?!within(owner.dir,path):isAbsolute(path))throw unavailable()
 const local=absolute?slash(relative(owner.dir,path)):slash(path)
 // An outer configured root must not create a second bookmark store for a
 // document already owned by the session's nested working directory.
 if(roots.some(r=>r!==owner&&within(owner.dir,r.dir)&&within(r.dir,resolve(owner.dir,local))))throw unavailable()
 const prefix=tagged||roots.length>1?owner.key+'/':''
 return {owner,local,prefix,ref:prefix+local}
}

// A bare relative tool path still means the session directory. Do not silently
// choose one copy if another root contains a file at that same relative path.
export async function toolPDF(ctx,sid,path,root){
 const roots=await pdfRoots(ctx,sid,await ctx.workspaceFiles.scopeOf(sid))
 const {ref,local}=pdfLocation(roots,path,root)
 if(root==null&&!isAbsolute(path)&&slash(path)===local&&roots.length>1){
  for(const other of roots.slice(1)){
   if(local.split('/')[0].toLowerCase()===other.label.toLowerCase())
    throw Error('目录名不能代替工作区路径，请使用完整 PDF 路径或 root 指定目录。')
   const dir=await ctx.fs.resolve(other.dir)
   const file=await ctx.fs.resolve(local,{cwd:other.dir})
   if(!await ctx.fs.contains(dir,file))continue
   const stat=await ctx.fs.stat(file).catch(e=>{if(e.code!=='FS_NOT_FOUND')throw e})
   if(stat?.type==='file')throw Error('请明确 PDF 所属目录，使用完整路径或 root 指定目录。')
  }
 }
 return ref
}

export async function pdfCatalog(ctx,sid,scope,request,signal){
 const roots=await pdfRoots(ctx,sid,scope)
 const current=request.currentPath
 const options=roots.filter(r=>!r.detached).map(({key,source,label})=>({key,label,source:source??label}))
 const key=request.root??reference.exec(current)?.[1]??roots[0].key
 const requested=roots.find(r=>r.key===key&&!r.detached)
 // Older clients expect a catalog even when the current document is detached.
 if(!requested&&(request.requireSelection||roots[0].detached))
  return {roots:options,root:'',unavailable:true,files:[],skipped:0}
 const selected=requested??roots[0]
 const prefix=roots.length>1?selected.key+'/':''
 const nested=roots.filter(r=>r!==selected&&within(selected.dir,r.dir))
 const result=await listPDFs(ctx.fs,selected.dir,undefined,signal,nested.map(r=>r.dir))
 for(const file of result.files){
  file.ref=prefix+file.path
  file.current=current===file.ref||current===selected.key+'/'+file.path||selected===roots[0]&&current===file.path
 }
 return {...result,root:selected.key,roots:options,unavailable:!requested}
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

export async function listPDFs(fs,workspaceRoot,currentPath,signal,excluded=[]){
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
   if(type==='directory'&&excluded.length&&excluded.includes(fs.processPath(child)))continue
   if(type==='directory')folders.push({target:child,prefix:path+'/'})
   else files.push({path,size,modified:modified(entry),tooLarge:size>maxPDFBytes,
    current:path===currentPath||!!current&&child.targetKey===current})
  }
 }
 files.sort((a,b)=>(b.modified??-Infinity)-(a.modified??-Infinity)||a.path.localeCompare(b.path))
 return {files,skipped}
}

export async function readPDF(ctx,sessionId,path) {
 const scope=await ctx.workspaceFiles.scopeOf(sessionId)
 return loadPDF(ctx,sessionId,scope,path)
}

export async function loadPDF(ctx,sid,scope,path){
 const {owner,local,prefix}=pdfLocation(await pdfRoots(ctx,sid,scope),path)
 const pdf=await readScopedPDF(ctx.fs,owner.dir,local)
 return {...pdf,path:prefix+pdf.path,...(prefix?{source:owner.source??owner.label}:{})}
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
