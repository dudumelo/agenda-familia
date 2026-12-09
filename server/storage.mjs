import { put, get } from '@vercel/blob';
export function storage() {
 return {
  async put(name, bytes, options = {}) {
   await put(name, bytes, {access:'private', addRandomSuffix:false, contentType:options.httpMetadata?.contentType ?? 'application/octet-stream'});
  },
  async get(name) {
   const response=await get(name,{access:'private'});
   return response ? {body:response.stream,httpMetadata:{contentType:response.blob.contentType}} : null;
  }
 };
}
