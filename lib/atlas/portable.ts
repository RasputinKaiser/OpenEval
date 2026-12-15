import {z} from "zod";
const item=z.object({
  hidden:z.boolean(),note:z.string().max(1500),collection:z.string().max(80).optional(),
  tags:z.string().max(240).optional(),due:z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?$/).optional()
}).strict();
export const shelfSchema=z.record(z.string().regex(/^[a-f0-9]{64}$/),item).refine(x=>Object.keys(x).length<=2000);
export type Shelf=z.infer<typeof shelfSchema>;
export type Entry=z.infer<typeof item>;
const enc=new TextEncoder();
const header=enc.encode("OESHELF1");
async function derive(password:string,salt:Uint8Array<ArrayBuffer>){
  if(password.length<12)throw Error("Use at least 12 characters");
  const seed=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},seed,
    {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
export async function seal(items:Shelf,password:string){
  const data=enc.encode(JSON.stringify(shelfSchema.parse(items)));
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const body=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:header},await derive(password,salt),data);
  return new Blob([header,salt,iv,body],{type:"application/octet-stream"});
}
export async function unseal(file:Blob,password:string){
  if(file.size>26000000||file.size<52)throw Error("Unexpected size");
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(header.some((v,i)=>v!==bytes[i]))throw Error("Unknown format");
  const body=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(24,36),additionalData:header},
    await derive(password,bytes.slice(8,24)),bytes.slice(36));
  return shelfSchema.parse(JSON.parse(new TextDecoder().decode(body)));
}
