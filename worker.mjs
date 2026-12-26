// Tannus Meme — Cloudflare Workers + D1. Read-only Solana monitoring.
// Secrets: TELEGRAM_BOT_TOKEN, HELIUS_API_KEY. No additional setup secret.
// Optional until /id: ADMIN_CHAT_ID. D1 binding: DB.
const ORIGIN = 'https://tannus-meme-bot.alexwayner.workers.dev';
const MAX_WALLETS = 30;
const QUOTES = new Set(['So11111111111111111111111111111111111111112','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v','Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const addr = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const modes = {dev:'🔵 DEV SNIPE',copy:'🟢 COPY TRADE',both:'🟢🔵 AMBOS'};
const modeKeys = {inline_keyboard:[[{text: '🔵 Dev Snipe',callback_data:'mode:dev'},{text:'🟢 Copy Trade',callback_data:'mode:copy'}],[{text:'🟢🔵 Ambos',callback_data:'mode:both'}]]};
const menu = {keyboard:[[{text:'/vigiar'},{text:'/listar'}],[{text:'/renomear'},{text:'/estado'}],[{text:'/remover'},{text:'/sincronizar'}]],resize_keyboard:true};
const response = (msg,status=200) => new Response(msg,{status,headers:{'cache-control':'no-store','content-type':'text/plain; charset=utf-8','x-content-type-options':'nosniff'}});
const equal = (a,b) => { if(!a||!b||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0; };
async function derived(secret,scope){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope+':'+secret))),v=>v.toString(16).padStart(2,'0')).join('');}
const db = (e,q,...args)=>e.DB.prepare(q).bind(...args);
const all = async(e,q,...a)=>(await db(e,q,...a).all()).results;
const first = (e,q,...a)=>db(e,q,...a).first();
const run = (e,q,...a)=>db(e,q,...a).run();
const get = async(e,k)=>(await first(e,'SELECT v FROM cfg WHERE k=?',k))?.v;
const set=(e,k,v)=>run(e,'INSERT INTO cfg(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',k,String(v));
async function init(e) {
  await e.DB.batch([
    e.DB.prepare('CREATE TABLE IF NOT EXISTS wallets (address TEXT PRIMARY KEY, label TEXT NOT NULL, mode TEXT NOT NULL, started INTEGER NOT NULL)'),
    e.DB.prepare('CREATE TABLE IF NOT EXISTS cfg (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    e.DB.prepare('CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, stamp INTEGER NOT NULL)'),
    e.DB.prepare('CREATE INDEX IF NOT EXISTS seen_stamp ON seen(stamp)')
  ]);
}
async function call(url,method='GET',body) {
 const r=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
 if(!r.ok) throw Error('HTTP '+r.status);
 if(r.status===204)return {};
 const bodyText=await r.text();
 return bodyText?JSON.parse(bodyText):{};
}
async function tg(e,method,payload){
 const r=await call('https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/'+method,'POST',payload);
 if(!r.ok)throw Error('Telegram recusou operação');return r.result;
}
const send=(e,chat,text,reply_markup=menu)=>tg(e,'sendMessage',{chat_id:chat,text,reply_markup,link_preview_options:{is_disabled:true}});
const helius=(e,path='',method='GET',body)=>call('https://api.helius.xyz/v0/webhooks'+path+'?api-key='+encodeURIComponent(e.HELIUS_API_KEY),method,body);
async function sync(e) {
 const wallets=await all(e,'SELECT address FROM wallets ORDER BY address');
 const addresses=wallets.map(w=>w.address);
 const {url,id}=JSON.parse(await get(e,'hook')||'{"url":"","id":""}');
 const target=ORIGIN+'/helius';
 const payload={webhookURL:target,webhookType:'enhanced',transactionTypes:['ANY'],accountAddresses:addresses,authHeader:await derived(e.TELEGRAM_BOT_TOKEN,'helius')};
 let hook=id&&url===target?id:null;
 if(!hook){
   const hooks=await helius(e);
   const matches=Array.isArray(hooks)?hooks.filter(h=>h.webhookURL===target):[];
   if(matches.length>1)throw Error('Há webhooks duplicados; revisar no painel Helius');
   hook=matches[0]?.webhookID;
 }
 if(!addresses.length){
   if(hook)await helius(e,'/'+encodeURIComponent(hook),'DELETE');
   await set(e,'hook','');await set(e,'synced','1');return;
 }
 let result;
 if(hook)result=await helius(e,'/'+encodeURIComponent(hook),'PUT',payload);
 else result=await helius(e,'','POST',payload);
 const saved=result?.webhookID||hook;
 if(!saved)throw Error('Webhook sem ID');
 await set(e,'hook',JSON.stringify({id:saved,url:target}));await set(e,'synced','1');
}
async function syncNote(e){
 await set(e,'synced','0');
 try{await sync(e);return '\n✅ Helius sincronizada.';}
 catch{return '\n⚠️ Cadastro preservado, mas Helius não sincronizada. Use /sincronizar.';}
}
const safeLabel=x=>x&&[...x].length<=48&&!/[\u0000-\u001f\u007f\u202a-\u202e]/u.test(x)&&!x.startsWith('/');
const fmt=n=>Number(n).toLocaleString('pt-BR',{maximumFractionDigits:9});
const br=t=>new Date(t*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' — Brasília';
const line=w=>modes[w.mode]+' · 🎮 '+w.label+'\n'+w.address;
async function list(e,chat) {
 const rows=await all(e,'SELECT * FROM wallets ORDER BY label,address');
 if(!rows.length)return send(e,chat,'Nenhuma carteira cadastrada. Use /vigiar.');
 for(let i=0;i<rows.length;i+=6){
  const part=rows.slice(i,i+6);
  await send(e,chat,'Carteiras ('+rows.length+')\n\n'+part.map(line).join('\n\n'),{inline_keyboard:part.map(w=>[{text:'📋 Copiar',copy_text:{text:w.address}},{text:'✏️ '+w.label.slice(0,18),callback_data:'rename:'+w.address},{text:'🗑 Remover',callback_data:'remove:'+w.address}])});
 }
}
// Private, administrator-only bulk restoration. Watchlist entries are never stored in GitHub.
export function parseImport(text) {
 const rows=String(text).trim().split(/\r?\n/).slice(1).filter(x=>x.trim());
 if(!rows.length||rows.length>MAX_WALLETS)throw Error('Envie de 1 a '+MAX_WALLETS+' linhas após /importar.');
 const seen=new Set(),result=[];
 for(const [i,row] of rows.entries()){
  const parts=row.split('|').map(s=>s.trim());const [mode,label,address]=parts;
  if(parts.length!==3||!Object.hasOwn(modes,mode)||!safeLabel(label)||!addr(address))throw Error('Linha '+(i+1)+' inválida. Use dev|Nome do jogo|ENDERECO.');
  if(seen.has(address))throw Error('Endereço repetido na linha '+(i+1)+'.');
  seen.add(address);result.push({mode,label,address});
 }
 return result;
}
async function bulkImport(e,chat,text) {
 let items;try{items=parseImport(text);}catch(err){return send(e,chat,err.message);}
 const existing=new Set((await all(e,'SELECT address FROM wallets')).map(w=>w.address));
 const pending=items.filter(w=>!existing.has(w.address));
 if(existing.size+pending.length>MAX_WALLETS)return send(e,chat,'Limite de '+MAX_WALLETS+' carteiras. Nenhuma foi alterada.');
 if(!pending.length)return send(e,chat,'Todas as '+items.length+' carteiras já estão cadastradas. Nenhum cadastro foi alterado.');
 const now=Math.floor(Date.now()/1000);
 await e.DB.batch(pending.map(w=>db(e,'INSERT OR IGNORE INTO wallets(address,label,mode,started) VALUES(?,?,?,?)',w.address,w.label,w.mode,now)));
 return send(e,chat,'✅ Importadas: '+pending.length+'\nJá cadastradas e preservadas: '+(items.length-pending.length)+await syncNote(e));
}
async function telegram(e,u){
 const m=u.message||u.callback_query?.message;
 if(!m||m.chat?.type!=='private')return;
 const chat=String(m.chat.id);
 const sender=String(u.callback_query?.from?.id||u.message?.from?.id);
 if(chat!==sender)return;
 const text=(u.message?.text||'').trim();
 if(text==='/id')return send(e,chat,'Seu ID do Telegram: '+chat);
 if(!e.ADMIN_CHAT_ID||chat!==String(e.ADMIN_CHAT_ID))return;
 const key='draft:'+chat;
 let draft=JSON.parse(await get(e,key)||'null');
 if(draft?.expires<Date.now())draft=null;
 const saveDraft=v=>set(e,key,v?JSON.stringify({...v,expires:Date.now()+600000}):'null');
 const q=u.callback_query;
 if(q){
  await tg(e,'answerCallbackQuery',{callback_query_id:q.id});
  const [action,arg]=String(q.data||'').split(':');
  if(action==='mode'&&modes[arg]&&draft?.step==='mode'){
    await saveDraft({step:'address',mode:arg,address:draft.address});
    if(draft.address){await saveDraft({step:'label',mode:arg,address:draft.address});return send(e,chat,'🎮 Envie o nome do jogo para '+draft.address);}
    return send(e,chat,'Envie o endereço Solana completo.');
  }
  if(action==='rename'&&addr(arg)&&await first(e,'SELECT address FROM wallets WHERE address=?',arg)){
   await saveDraft({step:'rename',address:arg});return send(e,chat,'Envie o novo nome do jogo.');
  }
  if(action==='remove'&&addr(arg))return send(e,chat,'Remover '+arg+'?',{inline_keyboard:[[{text:'Confirmar remoção',callback_data:'confirm:'+arg},{text:'Cancelar',callback_data:'cancel'}]]});
  if(action==='confirm'&&addr(arg)){await run(e,'DELETE FROM wallets WHERE address=?',arg);return send(e,chat,'Carteira removida.'+await syncNote(e));}
  if(action==='cancel'){await saveDraft(null);return send(e,chat,'Cancelado.');}
  return;
 }
 const [raw,...args]=text.split(/\s+/);const cmd=raw?.split('@')[0];
 if(cmd==='/start'||cmd==='/menu'||cmd==='/cancelar'){await saveDraft(null);return send(e,chat,'🏁 Tannus Meme Bot\n/vigiar — adicionar carteira\n/listar — carteiras e nomes\n/renomear — editar\n/remover — remover\n/estado — conexão\n/sincronizar — atualizar Helius\nSomente alertas, sem operações financeiras.');}
 if(cmd==='/importar'){await saveDraft(null);return bulkImport(e,chat,text);}
 if(['/vigiar','/acompanhar'].includes(cmd)){
   if(args.length&&!addr(args[0]))return send(e,chat,'Endereço inválido. Use /vigiar ou /vigiar ENDEREÇO.');
   await saveDraft({step:'mode',address:args[0]||null});return send(e,chat,'Escolha a modalidade:',modeKeys);
 }
 if(['/listar','/vigias','/renomear','/remover','/jogos'].includes(cmd)){await saveDraft(null);return list(e,chat);}
 if(cmd==='/estado'){const n=(await first(e,'SELECT COUNT(*) AS n FROM wallets')).n;return send(e,chat,'Worker online · '+n+' carteira(s)\nHelius: '+(await get(e,'synced')==='1'?'configuração sincronizada':'pendente')+'\nO estado não garante entrega em tempo real.');}
 if(cmd==='/sincronizar')return send(e,chat,'Sincronização:'+await syncNote(e));
 if(text.startsWith('/'))return send(e,chat,'Comando não reconhecido. Use /start.');
 if(draft?.step==='address'){
   if(!addr(text))return send(e,chat,'Envie um endereço Solana válido.');
   await saveDraft({step:'label',address:text,mode:draft.mode});return send(e,chat,'🎮 Envie o nome do jogo (até 48 caracteres).');
 }
 if(draft?.step==='label'&&modes[draft.mode]&&addr(draft.address)){
   if(!safeLabel(text))return send(e,chat,'Nome inválido. Envie de 1 a 48 caracteres.');
   const exists=await first(e,'SELECT address FROM wallets WHERE address=?',draft.address);
   if(!exists&&(await first(e,'SELECT COUNT(*) AS n FROM wallets')).n>=MAX_WALLETS)return send(e,chat,'Limite de '+MAX_WALLETS+' carteiras.');
   await run(e,'INSERT INTO wallets(address,label,mode,started) VALUES(?,?,?,?) ON CONFLICT(address) DO UPDATE SET label=excluded.label,mode=excluded.mode',draft.address,text,draft.mode,Math.floor(Date.now()/1000));
   await saveDraft(null);return send(e,chat,'✅ '+modes[draft.mode]+' · 🎮 '+text+'\n'+draft.address+await syncNote(e));
 }
 if(draft?.step==='rename'&&addr(draft.address)){
   if(!safeLabel(text))return send(e,chat,'Nome inválido. Até 48 caracteres.');
   await run(e,'UPDATE wallets SET label=? WHERE address=?',text,draft.address);await saveDraft(null);return send(e,chat,'✅ Nome atualizado: '+text);
 }
 if(addr(text)){await saveDraft({step:'mode',address:text});return send(e,chat,'Escolha a modalidade:',modeKeys);}
 return send(e,chat,'Use /vigiar para adicionar uma carteira.');
}
// Interpret only explicit transfer records and recognized swaps. Mint events are not proof of token creation.
export function classify(t,w) {
 const a=w.address, dev=w.mode!=='copy',copy=w.mode!=='dev',events=[];
 if(!t.signature||t.transactionError||!Number.isFinite(t.timestamp)||t.timestamp<w.started)return events;
 const native=Array.isArray(t.nativeTransfers)?t.nativeTransfers:[];
 const tokens=Array.isArray(t.tokenTransfers)?t.tokenTransfers:[];
 if(t.type==='SWAP'){
  const delta=new Map();let sol=0;
  for(const x of native){if(x.toUserAccount===a)sol+=Number(x.amount)/1e9;if(x.fromUserAccount===a)sol-=Number(x.amount)/1e9;}
  for(const x of tokens){if(!addr(x.mint))continue;const n=Number(x.tokenAmount);if(!Number.isFinite(n))continue;let d=0;if(x.toUserAccount===a)d+=n;if(x.fromUserAccount===a)d-=n;if(d)delta.set(x.mint,(delta.get(x.mint)||0)+d);}
  const nonQuote=[...delta].filter(([m,d])=>!QUOTES.has(m)&&Math.abs(d)>1e-9);
  const quotes=[sol+(delta.get('So11111111111111111111111111111111111111112')||0),delta.get('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')||0,delta.get('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB')||0].filter(d=>Math.abs(d)>0.000001);
  if(nonQuote.length===1&&quotes.length){
   const [mint,d]=nonQuote[0];
   if(quotes.every(q=>q*d<0)&&((d>0&&copy)||(d<0&&(copy||dev))))events.push({kind:'swap',mint,text:(d>0?'🟢 COMPRA DETECTADA':'🔴 VENDA DETECTADA')+'\nCA: '+mint+'\nTokens (estimativa): '+fmt(Math.abs(d))});
  }
  return events;
 }
 if(!dev)return events;
 for(const x of native){
  const out=x.fromUserAccount===a,inc=x.toUserAccount===a;
  const n=Number(x.amount)/1e9;
  if(out!==inc&&Number.isFinite(n)&&n>=(out?0.01:0.1))events.push({kind:'sol',dest:out?x.toUserAccount:null,text:(out?'🔴 SAÍDA':'🟢 ENTRADA')+'\nOrigem: '+x.fromUserAccount+'\nDestino: '+x.toUserAccount+'\nValor: '+fmt(n)+' SOL'});
 }
 for(const x of tokens){
  if(x.fromUserAccount===a&&x.toUserAccount!==a&&addr(x.mint)&&Number(x.tokenAmount)>0)events.push({kind:'token',mint:x.mint,dest:x.toUserAccount,text:'🔴 TRANSFERÊNCIA DE TOKEN\nDestino: '+(x.toUserAccount||'não identificado')+'\nCA: '+x.mint+'\nTokens: '+fmt(x.tokenAmount)});
 }
 if(['TOKEN_MINT','CREATE_TOKEN'].includes(t.type)&&t.feePayer===a)events.push({kind:'mint',mint:tokens.find(x=>addr(x.mint))?.mint,text:'🚨 EVENTO DE MINT IDENTIFICADO PELA HELIUS\nNão confirma criação de um novo token. Verifique a transação.'});
 return events;
}
async function onHelius(e,payload) {
 if(!Array.isArray(payload)||!e.ADMIN_CHAT_ID)return;
 const wallets=await all(e,'SELECT * FROM wallets');
 // Process a bounded number of alerts sequentially; provider retries on failure.
 let attempts=0;
 for(const t of payload){
  if(!t||typeof t.signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{70,100}$/.test(t.signature))continue;
  for(const w of wallets){
   const events=classify(t,w);
   if(!events.length)continue;
   const id=t.signature+':'+w.address;
   if(await first(e,'SELECT id FROM seen WHERE id=?',id))continue;
   if(++attempts>10)throw Error('Lote grande; tentar novamente');
   const buttons=[];const mint=events.find(x=>addr(x.mint))?.mint;const dest=events.find(x=>addr(x.dest))?.dest;
   if(mint)buttons.push([{text:'📋 Copiar CA',copy_text:{text:mint}},{text:'GMGN',url:'https://gmgn.ai/sol/token/'+mint},{text:'Pump.fun',url:'https://pump.fun/coin/'+mint}]);
   if(dest)buttons.push([{text:'📋 Copiar destino',copy_text:{text:dest}}]);
   buttons.push([{text:'Ver transação',url:'https://solscan.io/tx/'+t.signature}]);
   await send(e,e.ADMIN_CHAT_ID,line(w)+'\n\n'+events.map(x=>x.text).join('\n\n').slice(0,2800)+'\n'+br(t.timestamp),{inline_keyboard:buttons});
   await run(e,'INSERT OR IGNORE INTO seen(id,stamp) VALUES(?,?)',id,Math.floor(Date.now()/1000));
  }
 }
 // Small cleanup at most once per calendar day, retaining 7 days of deduplication.
 const day=Math.floor(Date.now()/86400000);
 if(await get(e,'clean_day')!==String(day)){await run(e,'DELETE FROM seen WHERE stamp<?',Math.floor(Date.now()/1000)-604800);await set(e,'clean_day',day);}
}
// Only a fixed, verified bot and fixed HTTPS receiver can be activated.
// No request can supply a token, webhook URL, administrator, or other configuration.
const SETUP_HTML=(status,button=true)=>`<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tannus Meme</title><style>body{font:17px system-ui;max-width:440px;margin:48px auto;padding:20px}button{font:inherit;background:#167d4b;color:white;border:0;padding:14px 22px;border-radius:10px}</style><h1>Tannus Meme Bot</h1><p>${status}</p>${button?'<form method="post"><button>Ativar agora</button></form>':''}</html>`;
async function activate(e) {
  if (!e.DB || !e.TELEGRAM_BOT_TOKEN) return 'missing';
  const fingerprint=await derived(e.TELEGRAM_BOT_TOKEN,'activation-v3');
  try { await get(e,'telegram_activation'); }
  catch { await init(e); }
  if(await get(e,'telegram_activation')===fingerprint)return 'active';
  const now=Math.floor(Date.now()/1000);
  // Atomic D1 lease limits retries from manual and scheduled requests.
  const lease=await first(e,"INSERT INTO cfg(k,v) VALUES('activation_lease',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE CAST(cfg.v AS INTEGER)<=? RETURNING v",String(now+60),now);
  if(!lease)return 'waiting';
  let phase='getMe';
  try{
    const me=await tg(e,'getMe',{});
    if(String(me?.username||'').toLowerCase()!=='tannusmemebot'){
      await set(e,'activation_error','wrong_bot');return 'wrong_bot';
    }
    phase='webhook';
    await tg(e,'setWebhook',{url:ORIGIN+'/telegram',secret_token:await derived(e.TELEGRAM_BOT_TOKEN,'telegram'),allowed_updates:['message','callback_query'],max_connections:1,drop_pending_updates:false});
    const hook=await tg(e,'getWebhookInfo',{});
    if(hook?.url!==ORIGIN+'/telegram')throw Error('Webhook not verified');
    await set(e,'telegram_activation',fingerprint);
    await set(e,'activation_error','');
    try{await tg(e,'setMyCommands',{commands:[{command:'start',description:'Menu'},{command:'id',description:'Meu ID'},{command:'vigiar',description:'Adicionar carteira'},{command:'listar',description:'Minhas carteiras'},{command:'estado',description:'Estado da vigia'},{command:'sincronizar',description:'Sincronizar Helius'}]});}catch{}
    return 'active';
  }catch(err){
    const code=phase==='getMe'&&/HTTP (401|404)/.test(String(err?.message))?'token_invalid':phase==='getMe'?'telegram_unavailable':'webhook_error';
    await set(e,'activation_error',code);
    return code;
  }
}
async function setupStatus(e){
 if(!e.DB||!e.TELEGRAM_BOT_TOKEN)return ['Confira o binding DB e a variável TELEGRAM_BOT_TOKEN em Production.',false];
 try{
   if(await get(e,'telegram_activation')===await derived(e.TELEGRAM_BOT_TOKEN,'activation-v3'))return ['Telegram conectado! Envie /id ao Tannusmeme. Depois configure ADMIN_CHAT_ID e envie /start.',false];
   const err=await get(e,'activation_error');
   const status={wrong_bot:'O token cadastrado pertence a outro bot. Copie o token de @Tannusmemebot no BotFather.',token_invalid:'O Telegram rejeitou o token. Revise TELEGRAM_BOT_TOKEN.',telegram_unavailable:'Não foi possível consultar o Telegram. Tente novamente em um minuto.',webhook_error:'O Telegram não confirmou o webhook. Tente novamente em um minuto.'};
   if(status[err])return [status[err],true];
 }catch{}
 return ['Aguardando ativação. Você pode iniciar a conexão agora.',true];
}
export default {
 async scheduled(controller,e,ctx) {
  try { await activate(e); } catch { console.error('TELEGRAM_ACTIVATION_RETRY'); }
 },
 async fetch(req,e) {
  const u=new URL(req.url),p=u.pathname;
  if(p==='/'&&req.method==='GET')return response('Tannus Meme Worker online. A ativação do Telegram está em /setup.');
  if(p==='/setup'&&req.method==='GET'){
    const [message,button]=await setupStatus(e);
    return new Response(SETUP_HTML(message,button),{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"}});
  }
  if(req.method!=='POST')return response('Not found',404);
  if(!e.DB||!e.TELEGRAM_BOT_TOKEN)return response('Configuração incompleta',503);
  try{
   if(p==='/setup'){
    const origin=req.headers.get('Origin');
    if(origin!==ORIGIN && !(origin===null&&req.headers.get('Sec-Fetch-Site')==='same-origin'))return response('Não autorizado',403);
    await activate(e);
    return new Response(null,{status:303,headers:{location:ORIGIN+'/setup','cache-control':'no-store'}});
   }
   if(p==='/telegram'){
    if(!equal(req.headers.get('X-Telegram-Bot-Api-Secret-Token'),await derived(e.TELEGRAM_BOT_TOKEN,'telegram')))return response('Não autorizado',403);
    await telegram(e,await req.json());return response('ok');
   }
   if(p==='/helius'){
    if(!equal(req.headers.get('Authorization'),await derived(e.TELEGRAM_BOT_TOKEN,'helius')))return response('Não autorizado',403);
    await onHelius(e,await req.json());return response('ok');
   }
   return response('Not found',404);
  }catch{ return response('Falha temporária; confira configuração e logs.',503); }
 }
};
