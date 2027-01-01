// Only reading positions enter the model context. PDF contents remain tool data.
function position(value) {
 return value?.visible!==false&&typeof value?.path==='string'&&value.path&&!/^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(value.path)&&Number.isInteger(value.page)&&value.page>0
  ?{path:value.path,page:value.page}:null
}

export function readingContext(input) {
 const list=Array.isArray(input)?input:(input?[input]:[])
 const positions=list.map(position)
 if(!positions.some(Boolean))return''
 return 'PDF positions for the current user messages, in order:\n'+
  JSON.stringify(positions)
}
