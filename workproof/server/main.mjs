import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {readFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import * as auth from './auth.mjs';
import * as portfolio from './portfolio.mjs';
import * as market from './market.mjs';
import * as confirmations from './confirmations.mjs';
import {parseArgs} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const mime = {'.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.woff2':'font/woff2', '.svg':'image/svg+xml', '.webp':'image/webp'};
class RequestError extends Error {
  constructor(status,message){super(message); this.status=status;}
}
function fail(status,message) { throw new RequestError(status,message); }

async function serve(url,res) {
  if (/^\/proof\/(?:check|reader|studio)$/.test(url)) {
    res.writeHead(308,{Location:url+'/'});
    res.end();
    return;
  }
  const reader = url.startsWith('/proof/');
  let resource;
  if (reader) {
    if (['/proof/check/','/proof/reader/','/proof/studio/'].includes(url)) url += 'index.html';
    if (!/^\/proof\/(?:core\.mjs|share\.mjs|check\/(?:index\.html|check\.mjs)|studio\/(?:index\.html|(?:studio|issuer|holder)\.(?:css|mjs)|vault\.mjs)|reader\/(?:index\.html|reader\.css|reader\.mjs|exchange\.mjs))$/.test(url)) fail(404,'Unavailable file');
    resource = url.slice(1);
  } else {
    const page = /^\/(?:profile|post|(?:portfolio|jobs|people)(?:\/[a-zA-Z0-9-]+)?)?\/?$/.test(url);
    if(!page && !/^\/(?:art\/|fonts\/)?[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(url)) fail(404,'Page not found');
    resource='web/'+(page?'index.html':url.slice(1));
  }
  const type = mime[path.extname(resource)];
  if (!type) fail(404,'Unavailable file');
  const data = await readFile(path.join(root,resource)).catch(()=>fail(404,'Page not found'));
  res.writeHead(200,{'Content-Type':type});
  res.end(data);
}

// demo holds fictional sign-in details. Only workproof/demo.mjs sets it, for
// accounts it just created in its own directory.
export async function createServer({dir=path.join(root,'.data'),demo=null}={}) {
  await mkdir(dir,{recursive:true,mode:0o700});
  const db = new DatabaseSync(path.join(dir,'workproof.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;');
  for(const service of [auth,portfolio,market]) service.init(db);
  const server=http.createServer({requestTimeout:90000, headersTimeout:15000},async (req,res)=>{
    const authority='127.0.0.1:'+server.address().port;
    const origin='http://'+authority;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'; connect-src 'self' https://light.zcash.me");
    function send(code,data){
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
    }
    try {
      // Only the address itself is served. The familiar name leads there, for pages
      // only. Sign-in and data requests under any other name are still refused.
      if (req.headers.host==='localhost:'+server.address().port && req.method==='GET' && /^\/(?!\/|api\/)/.test(req.url)) {
        res.writeHead(307,{Location:origin+req.url});
        res.end();
        return;
      }
      if (req.headers.host!==authority || !req.url.startsWith('/') || req.url.startsWith('//')) fail(403,'Use the local Workproof address');
      const url=new URL(req.url,origin);
      if(url.origin!==origin) fail(403,'Unexpected origin');
      const method=req.method;
      if (method!=='GET' && (req.headers.origin!==origin || req.headers['x-workproof']!=='1')) fail(403,'Use the local Workproof application');
      if(!url.pathname.startsWith('/api/')){
        if(method!=='GET') fail(405,'Method not allowed');
        return await serve(url.pathname,res);
      }
      async function read(max=1048576){
        if(req.headers['content-type']?.split(';')[0]!=='application/json')fail(415,'Expected JSON');
        if(Number(req.headers['content-length'])>max)fail(413,'Request is too large');
        const chunks=[];
        let size=0;
        for await(const chunk of req){
          size+=chunk.length;
          if(size>max)fail(413,'Request is too large');
          chunks.push(chunk);
        }
        let body;
        try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
        catch{fail(400,'Invalid JSON');}
        if(!body||Array.isArray(body)||typeof body!=='object')fail(400,'Expected an object');
        return body;
      }
      const ctx={req,res,db,dir,path:url.pathname,method,read,send,fail};
      ctx.uid=auth.identify(ctx);
      // The page says which account it was opened for. Another tab may have signed
      // in as someone else since, and one name must never act for the other.
      const shown=req.headers['x-workproof-account'];
      if(shown && ctx.uid && shown!==ctx.uid)fail(409,'Another account is signed in to this browser now. Nothing was sent. Reload the page to continue as that account.');
      if(await auth.handle(ctx) || confirmations.handlePublic(ctx))return;
      if(ctx.path==='/api/demo' && method==='GET'){send(200,{demo});return;}
      if(!ctx.uid)fail(401,'Sign in to continue');
      if(await portfolio.handle(ctx) || await market.handle(ctx) || await confirmations.handle(ctx))return;
      fail(404,'Unknown command');
    } catch(err){
      if(err.status===404 && !res.headersSent && req.method==='GET' && !req.url.startsWith('/api/') && req.headers.accept?.includes('text/html')){
        res.writeHead(404,{'Content-Type':mime['.html']});
        res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Page not found · Workproof</title><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/controls.css"><main class="page empty"><h1>Page not found</h1><a class="primary" href="/">Open Workproof</a></main></html>');
        return;
      }
      if(res.headersSent){res.destroy();return;}
      if(err instanceof RequestError)send(err.status,{error:err.message});
      else{ console.error('Unexpected server error',err.code||err.name);send(500,{error:'The request could not be completed.'}); }
    }
  });
  server.once('close',()=>db.close());
  return server;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const {values}=parseArgs({options:{data:{type:'string'},port:{type:'string'}}});
  const port=Number(values.port||process.env.WORKPROOF_PORT||4271);
  const data=values.data||process.env.WORKPROOF_DATA;
  const server=await createServer(data?{dir:path.resolve(data)}:{});
  server.once('error',error=>{
    console.error(error.code==='EADDRINUSE'?'Port '+port+' is in use. Start again with --port and another number.':error.message);
    process.exit(1);
  });
  server.listen(port,'127.0.0.1',()=>console.log('Workproof is running at http://127.0.0.1:'+server.address().port+'/'));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close());
}
