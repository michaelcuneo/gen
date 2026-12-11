import { json } from '@sveltejs/kit';
import { Resource } from 'sst';
import type { RequestHandler } from './$types';
const allowed = new Set(['square', 'landscape', 'portrait']);
export const POST: RequestHandler = async ({ request }) => {
 let payload: unknown;
 try { payload = await request.json(); } catch { return json({error:'Invalid JSON'}, {status:400}); }
 if (!payload || typeof payload !== 'object') return json({error:'Invalid request'}, {status:400});
 const {prompt,aspect} = payload as {prompt?:unknown;aspect?:unknown};
 if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000 || typeof aspect !== 'string' || !allowed.has(aspect)) return json({error:'Enter a prompt and a valid canvas format.'},{status:400});
 const url = Resource.ModalUrl.value;
 const token = Resource.ModalToken.value;
 if (!url || !token) return json({error:'Image backend is not configured.'},{status:503});
 try {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),55000);
  let response:Response;
  try { response = await fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({prompt:prompt.trim(),aspect}),signal:controller.signal}); }
  finally { clearTimeout(timer); }
  if (!response.ok) { console.error('Modal error:',response.status); return json({error:'Image generation failed.'},{status:502}); }
  const result = await response.json() as {image?:string;seed?:number};
  if (!result.image) throw new Error('Empty image');
  return json(result,{headers:{'cache-control':'no-store'}});
 } catch(e) { console.error('Generation:',e); return json({error:'GPU worker unavailable or timed out.'},{status:504}); }
};