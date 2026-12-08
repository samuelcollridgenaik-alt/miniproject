import { execFile } from 'node:child_process';
import { CONFIG } from '../config.js';
import { workspaceContext } from '../storage/workspace.js';

export const ocrEnabled = process.env.COGNIFY_OCR_ENABLED === 'true';
export class MediaUnavailable extends Error {}
export async function recognizePng(data:Buffer) {
  if(!ocrEnabled)throw new MediaUnavailable('Image OCR is unavailable on this server.');
  if(data.length<33 || !data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || data.toString('ascii',12,16)!=='IHDR')throw Error('Invalid PNG.');
  const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
  if(!width||!height||width>10000||height>10000||width*height>12000000)throw Error('Unsupported image dimensions.');
  return new Promise<string>((resolve,reject)=>{
    const proc=execFile('tesseract',['stdin','stdout','-l','eng'],{timeout:30000,killSignal:'SIGKILL',maxBuffer:2_000_000,env:{...process.env,OMP_THREAD_LIMIT:'1'}},(e,text)=>{
      if(e)reject(new MediaUnavailable('OCR could not process this image.'));else resolve(text);
    });
    proc.stdin?.on('error',()=>{});proc.stdin?.end(data);
  });
}
export async function transcribeWav(data:Buffer){
  if(!CONFIG.groq.apiKey)throw new MediaUnavailable('Audio transcription requires a configured Groq provider.');
  if(data.length<44 || data.toString('ascii',0,4)!=='RIFF' || data.toString('ascii',8,12)!=='WAVE' || data.readUInt32LE(4)+8!==data.length)throw Error('Invalid WAV.');
  const began=Date.now(),model='whisper-large-v3-turbo';
  let success=false;
  try{
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(data)],{type:'audio/wav'}),'recording.wav');
    form.set('model',model);
    const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+CONFIG.groq.apiKey},body:form,signal:AbortSignal.timeout(45000)});
    if(!response.ok)throw Error();
    const parsed=await response.json();
    if(typeof parsed.text!=='string'||!parsed.text.trim())throw Error();
    success=true;return parsed.text as string;
  }catch{throw new MediaUnavailable('Audio transcription failed. Check the recording and provider configuration.');}
  finally{const ws=workspaceContext.getStore();if(ws)(ws.aiEvents??=[]).push({provider:'groq',model,latencyMs:Date.now()-began,success});}
}
