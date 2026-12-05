import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();
const root=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||4173);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.css':'text/css; charset=utf-8'};

async function geminiRequest(prompt,search){
  const key=process.env.GEMINI_API_KEY;
  if(!key)throw new Error('GEMINI_API_KEY не настроен на сервере.');
  const model=process.env.GEMINI_MODEL||'gemini-2.5-flash';
  const body={contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:.25,maxOutputTokens:5000}};
  if(search)body.tools=[{google_search:{}}];
  const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{
    method:'POST',
    headers:{'Content-Type':'application/json','x-goog-api-key':key},
    body:JSON.stringify(body)
  });
  const data=await response.json();
  if(!response.ok)throw new Error(data?.error?.message||`Ошибка Gemini: ${response.status}`);
  const text=(data.candidates?.[0]?.content?.parts||[]).map(part=>part.text||'').join('\n').trim();
  if(!text)throw new Error('Модель вернула пустой ответ.');
  const sources=(data.candidates?.[0]?.groundingMetadata?.groundingChunks||[]).map(x=>x.web).filter(x=>x?.uri);
  return {text,sources};
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET'&&(url.pathname==='/'||url.pathname==='')){
    res.writeHead(302,{Location:'/index.html'});res.end();return;
  }
  if(req.method==='GET'&&url.pathname=='/api/status'){
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({configured:Boolean(process.env.GEMINI_API_KEY),model:process.env.GEMINI_MODEL||'gemini-2.5-flash'}));return;
  }
  if(req.method==='POST'&&url.pathname=='/api/ai'){
    try{
      let body='';
      for await(const chunk of req)body+=chunk;
      if(body.length>30000){res.writeHead(413,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Запрос слишком большой.'}));return;}
      const parsed=JSON.parse(body||'{}');
      if(typeof parsed.prompt!=='string'||!parsed.prompt.trim())throw new Error('Пустой запрос.');
      const result=await geminiRequest(parsed.prompt.trim().slice(0,12000),Boolean(parsed.search));
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
    }catch(error){
      res.writeHead(error.message.includes('GEMINI_API_KEY')?503:500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));
    }
    return;
  }
  const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)&&file!==root) return;
  fs.readFile(file,(error,data)=>{
    if(error){res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');return;}
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});
    res.end(data);
  });
});
server.listen(port,'0.0.0.0',()=>console.log(`MY DAY доступен на http://localhost:${port}`));
