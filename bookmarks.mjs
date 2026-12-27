import {unavailable,pdfRoots,pdfLocation,relativeName,writePolicy} from './core.mjs'
import {randomUUID} from 'node:crypto'
const BOOKMARK_FILE='.dsh-reading-bookmarks.json'
function validPath(path){return typeof path==='string'&&path.toLowerCase().endsWith('.pdf')&&!path.replaceAll(String.fromCharCode(92),'/').split('/').includes('..')&&![...path].some(c=>c.charCodeAt(0)<32)}
async function target(ctx,rootDir,path){
 if(!validPath(path))throw Error('请选择当前工作区内的 PDF。')
 const root=await ctx.fs.resolve(rootDir),file=await ctx.fs.resolve(path,{cwd:rootDir})
 if(!await ctx.fs.contains(root,file))throw Error('PDF 必须位于当前工作区。')
 return {root,file}
}
async function load(ctx,rootDir){const file=await ctx.fs.resolve(BOOKMARK_FILE,{cwd:rootDir}),root=await ctx.fs.resolve(rootDir);if(!await ctx.fs.contains(root,file))throw Error('书签文件必须位于工作区。');try{const stat=await ctx.fs.stat(file);if(!stat)return {file,stat:null,items:[]};if(stat.type!=='file')throw Error('invalid');const value=JSON.parse(new TextDecoder().decode(await ctx.fs.readBytes(file,undefined,1024*1024)));if(!Array.isArray(value)||value.some(item=>!item||typeof item.id!=='string'||!item.id||!validPath(item.path)||!Number.isInteger(item.page)||item.page<1||typeof item.title!=='string'||(item.note!=null&&typeof item.note!=='string')))throw Error('invalid');if((await ctx.fs.stat(file))?.version!==stat.version)throw Error('changed');return {file,stat,items:value}}catch(e){if(e.code==='FS_NOT_FOUND')return {file,stat:null,items:[]};throw Error('书签文件损坏，请先检查 .dsh-reading-bookmarks.json。')}}
async function save(ctx,state,items,sid){
 const roots=await pdfRoots(ctx,sid,state.scope)
 const owner=roots.find(r=>r.dir===state.dir)
 if(!owner||owner.detached)throw unavailable()
 const policy=writePolicy(ctx,sid)
 if(policy?.mode==='read-only')throw Object.assign(Error('当前为只读模式，无法保存书签。'),{readerCode:'readOnly'})
 if(Buffer.byteLength(JSON.stringify(items,null,2))>900000)throw Error('书签文件已满。');return ctx.fs.writeText(state.file,JSON.stringify(items,null,2)+'\n',state.stat?{kind:'replaceIfVersion',version:state.stat.version}:{kind:'createIfAbsent'},undefined,policy)
}
export async function bookmarkAction(ctx,sid,args,view={},scope){
 scope??=await ctx.workspaceFiles.scopeOf(sid)
 const roots=await pdfRoots(ctx,sid,scope)
 const requested=args.path||view.path
 if(!requested)throw Error('请先打开 PDF。')
 const {owner,local,prefix}=pdfLocation(roots,requested,args.root)
 // Bookmark files keep relative paths. Only the reader-facing reference is qualified.
 if(view.path){
  let source
  try{source=pdfLocation(roots,view.path)}catch{/* A detached view cannot supply the page. */}
  view=source?.owner===owner?{...view,path:source.local}:{}
 }
 const result=await inDirectory(ctx,sid,{...args,path:local},view,scope,owner.dir)
 return {...result,path:prefix+result.path}
}
async function inDirectory(ctx,sid,args,view,scope,rootDir){
 let path=args.path||view.path;if(!path)throw Error('请先打开 PDF。');const {root,file}=await target(ctx,rootDir,path),pdf=await ctx.fs.stat(file),state={...await load(ctx,rootDir),scope,dir:rootDir},items=state.items.filter(x=>x&&typeof x==='object');const original=path;path=relativeName(root,file);for(const x of items){if(x.path===original||x.path===file.displayPath||x.path===file)x.path=path}if(view.path===original)view={...view,path};if((!pdf||pdf.type!=='file')&&(!['bookmark_list','bookmark_remove','bookmark_update'].includes(args.action)||!items.some(x=>x.path===path)))throw Error('PDF 不存在。');if(['bookmark_open','bookmark_remove'].includes(args.action)&&!args.id&&items.filter(x=>x.path===path&&x.title===args.title).length>1)throw Error('多个书签同名，请用 id 指定。');if(args.action==='bookmark_list')return {path,bookmarks:items.filter(x=>x.path===path)};if(args.action==='bookmark_add'){const sameView=view.path===path;if(sameView&&view.version&&pdf.version!==view.version)throw Error('PDF 版本已变化，请重新打开后再添加书签。');const page=args.page??(sameView?view.page:undefined);if(!Number.isInteger(page)||page<1||!sameView||!Number.isInteger(view.total)||page>view.total)throw Error('请指定有效页码。');const title=typeof args.title==='string'&&args.title.trim()?args.title.trim():'第 '+page+' 页';const item={id:randomUUID(),path,page,title,...(args.defaultTitle===true||!args.title?.trim?.()?{defaultTitle:true}:{}),note:typeof args.note==='string'?args.note.trim():'',fileVersion:pdf.version,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};items.push(item);await save(ctx,state,items,sid);return {path,bookmark:item}}if(args.action==='bookmark_update'){const item=items.find(x=>x.path===path&&x.id===args.id);if(!item)throw Error('没有找到书签');if(args.expected&&['title','note','updatedAt'].some(key=>item[key]!==args.expected[key]))throw Error('书签已变化，请重新打开后编辑。');if(args.title?.trim()&&args.title.trim()!==item.title)delete item.defaultTitle;item.title=args.title?.trim()||item.title;item.note=args.note??item.note;item.updatedAt=new Date().toISOString();await save(ctx,state,items,sid);return {path,bookmark:item}}if(args.action==='bookmark_remove'){const next=items.filter(x=>x.path!==path||(args.id?x.id!==args.id:x.title!==args.title));if(next.length===items.length)return {path,removed:false,bookmarks:items.filter(x=>x.path===path)};await save(ctx,state,next,sid);return {path,removed:true}}if(args.action==='bookmark_open'){const item=items.find(x=>x.path===path&&(args.id?x.id===args.id:x.title===args.title));if(!item)throw Error('没有找到这个书签。');return {path,bookmark:item,...(view.version&&view.version!==pdf.version?{reload:true}:{})}}throw Error('未知书签操作。')}
