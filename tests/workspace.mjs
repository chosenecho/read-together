export function localScope(sessionId,rootDir='/work'){
  return {sessionId,roots:[{host:{kind:'local'},rootDir}]}
}
