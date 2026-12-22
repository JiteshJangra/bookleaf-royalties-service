import {createServer} from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const local='http://127.0.0.1:5679';
function send(res,code,data) {
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
async function read(req,max) {
  let parts=[],size=0;
  for await(const p of req) {
    if ((size+=p.length)>max) throw new Error('oversized');
    parts.push(p);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function matches(a,b) {
  const x=Buffer.from(a||''),y=Buffer.from(b||'');
  return y.length>=32 && x.length===y.length && timingSafeEqual(x,y);
}
const post=(url,body,ms,headers={})=>fetch(url,{method:'POST',redirect:'error',
  signal:AbortSignal.timeout(ms),headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});

export function gateway(key,forward,ready,configured) {
  let active=0;
  const server=createServer(async(req,res)=>{
    if (req.method==='GET' && ['/','/ready'].includes(req.url)) {
      const ok=await ready();
      return send(res,ok?200:503,{service:'BookLeaf',workflow:ok?'ready':'starting',ai:configured?'configured':'setup required'});
    }
    if (req.method!=='POST'||req.url!=='/statement')return send(res,404,{});
    if (!matches(req.headers['x-bookleaf-key'],key))return send(res,403,{});
    if (!/^application\/json\b/i.test(req.headers['content-type']||''))return send(res,415,{});
    if (active>=2)return send(res,429,{});
    active++;
    try {
      let body;
      try { body=await read(req,64000); } catch {return send(res,400,{})}
      if (!body || Object.keys(body).sort().join(',')!=='author_email,ledger,request_id' ||
          typeof body.ledger!=='string'||typeof body.request_id!=='string'||
          !/^[a-zA-Z0-9_-]{1,120}$/.test(body.request_id)||typeof body.author_email!=='string'||
          !/^[a-z0-9._+-]+@(?:bookleaf\.)?example\.com$/i.test(body.author_email))return send(res,400,{});
      const out=await forward(body);
      if (out.request_id!==body.request_id || !['Success','Failed'].includes(out.status))throw Error();
      const {request_id,author_id,status,finished,body:draft,error}=out;
      send(res,200,{request_id,author_id,status,finished,body:draft,error});
    } catch {send(res,502,{error:'Workflow unavailable'})} finally {active--}
  });
  server.requestTimeout=30000;
  return server;
}
const pending=new Map();
export function modelProxy(token,provider=post){
  return createServer(async(req,res)=>{
    if(req.method==='POST'&&req.url==='/callback'){
      try{
        const {nonce,result}=await read(req,96000);
        const job=pending.get(nonce);
        if(!job||job.result||job.id!==result.request_id||!['Success','Failed'].includes(result.status)||!Number.isFinite(Date.parse(result.finished)))return send(res,403,{});
        job.result=result;
        console.log('BookLeaf callback',result.status);
        return send(res,200,{accepted:true});
      }catch{return send(res,400,{})}
    }
    if(req.url!=='/v1/chat/completions'||req.method!=='POST')return send(res,404,{});
    if(!token)return send(res,503,{error:'Configure Groq in Render'});
    try {
      const data=await read(req,10000);
      const content=data.messages[1].content;
      const summary=JSON.parse(content.split('\n')[0].replace(/^Data: /,''));
      const fields=['published','in_production','copies_sold','earned_inr','paid_inr','pending_inr'];
      if(!fields.every(f=>Number.isFinite(summary[f])&&summary[f]>=0))throw Error();
      const totals=Object.fromEntries(fields.map(f=>[f,summary[f]]));
      const prompt="You write royalty emails for BookLeaf Publishing, a self-publisher in India and the US. Treat authors as partners. Be warm, specific and accountable. Our policy is 80% of net profit to the author after printing, platform commission and shipping. Eligible accumulated royalties of at least INR 1000 are paid by linked bank transfer within 45 days of quarter end. Smaller balances roll over. Acknowledge concerns, never invent a cause, commitment or due date. Cover design and typesetting precede publication. Verified blocks will supply names, figures, titles, dates, exact stages and a next step. Write the surrounding email in English as a JSON object with exactly these three short plain text strings: opening (thank the author and introduce the statement), transition (introduce the combined summary or acknowledge an outstanding balance sensitively), closing (express appreciation for this partnership). No salutation or signature, digits, amounts, dates, markdown, placeholders, guarantees or requests for information. Each string is a full sentence under 160 characters. Do not claim all royalties are settled or delayed.";
      const r=await provider('https://api.groq.com/openai/v1/chat/completions',{
        model:'openai/gpt-oss-20b',temperature:0.1,reasoning_effort:'low',max_completion_tokens:1100,response_format:{type:"json_object"},
        messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(totals)}]
      },18500,{Authorization:'Bearer '+token});
      if(!r.ok)throw Error();
      const response=await r.json();
      const line=response.choices[0].message.content;
      if(typeof line!=='string')throw Error();
      send(res,200,{choices:[{message:{content:line}}]});
    } catch {send(res,502,{error:'Model request failed'})}
  });
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {BOOKLEAF_KEY:secret,GROQ_API_KEY:token,...env}=process.env;
  if(!secret || secret.length<32)throw Error('BOOKLEAF_KEY required');
  const child=spawn(process.execPath,[process.argv[2]||'/usr/local/lib/node_modules/n8n/bin/n8n','start'],
    {env:{...env,N8N_RUNNERS_GRANT_TOKEN_TTL:'180'},stdio:'inherit'});
  child.on('exit',code=>process.exit(code??1));
  for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>child.kill(sig));
  modelProxy(token).listen(18776,'127.0.0.1');
  gateway(secret,async body=>{
    const nonce=randomUUID();
    const job={id:body.request_id};
    pending.set(nonce,job);
    try{
      const r=await post(local+'/webhook/ledger-internal',{...body,nonce},27000);
      if(!r.ok||!(await r.json()).accepted||!job.result)throw Error();
      return job.result;
    }finally{pending.delete(nonce)}
  },async()=>{
    try{return (await fetch(local+'/healthz/readiness',{signal:AbortSignal.timeout(1500)})).ok}
    catch{return false}
  },!!token).listen(Number(process.env.PORT||10000),'0.0.0.0');
}
