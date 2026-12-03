// Direct Responses transport. Requires an independently authorized native credential provider.
(function(root){
'use strict';
const base='https://api.openai.com/v1';
const fail=code=>Object.assign(new Error(code),{code});
function valid(v,s){
if(s.type==='string')return typeof v==='string'&&(!s.enum||s.enum.includes(v));
if(s.type==='integer')return Number.isInteger(v);
if(s.type==='array')return Array.isArray(v)&&v.every(x=>valid(x,s.items));
if(s.type==='object')return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>Object.hasOwn(s.properties,k))&&s.required.every(k=>Object.hasOwn(v,k)&&valid(v[k],s.properties[k]));
return false;
}
function create({authorize,fetcher=globalThis.fetch}){
const history=[];
async function token(){const a=await authorize();if(!a||typeof a.token!=='string'||!a.token||!Array.isArray(a.scopes)||!a.scopes.includes('chatgpt.tokens.use.direct'))throw fail('NO_AUTH');return a.token;}
async function request(path,t,opts={}){const r=await fetcher(base+path,{...opts,redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(120000),headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'}});if(!r.ok)throw fail(r.status===429?'LIMIT':r.status===401?'NO_AUTH':'HTTP_ERROR');return r;}
async function models(t){const data=await(await request('/models',t)).json();return data.models.filter(m=>m.visibility==='list'&&typeof m.slug==='string'&&typeof m.display_name==='string').map(({slug,display_name})=>({slug,display_name}));}
async function call({model,system,prompt,schema}){
const row={startedAt:Date.now(),status:'failed'};
try{
const t=await token();if(!(await models(t)).some(m=>m.slug===model))throw fail('MODEL_UNAVAILABLE');
row.model=model;
const r=await request('/responses',t,{method:'POST',body:JSON.stringify({model,instructions:system,input:prompt,store:false,stream:true,text:{format:{type:'json_schema',name:'vault_result',strict:true,schema}}})});
if(!r.body)throw fail('STREAM_ERROR');
let buffer='',output='',completed=false;
const reader=r.body.getReader(),decoder=new TextDecoder();
try{for(;;){const {done,value}=await reader.read();buffer+=decoder.decode(value,{stream:!done});if(buffer.length>2000000)throw fail('STREAM_ERROR');let match;
while((match=/\r?\n\r?\n/.exec(buffer))){const block=buffer.slice(0,match.index);buffer=buffer.slice(match.index+match[0].length);const data=block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!data||data==='[DONE]')continue;const e=JSON.parse(data);if(completed)throw fail('STREAM_ERROR');if(['response.failed','response.incomplete','error','response.refusal.delta','response.refusal.done'].includes(e.type))throw fail('RESPONSE_FAILED');if(e.type==='response.output_text.delta'){if(typeof e.delta!=='string')throw fail('STREAM_ERROR');output+=e.delta;}if(output.length>2000000)throw fail('STREAM_ERROR');if(e.type==='response.completed')completed=true;}if(done)break;}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
if(!completed||buffer.trim())throw fail('STREAM_ERROR');const result=JSON.parse(output);if(!valid(result,schema))throw fail('INVALID_OUTPUT');row.status='completed';return result;
}catch(e){throw fail(['NO_AUTH','LIMIT','HTTP_ERROR','MODEL_UNAVAILABLE','STREAM_ERROR','RESPONSE_FAILED','INVALID_OUTPUT'].includes(e.code)?e.code:'CODEX_ERROR');}finally{row.durationMs=Date.now()-row.startedAt;history.push(row);if(history.length>100)history.shift();}
}
return {call,listModels:async()=>models(await token()),history:()=>history.map(x=>({...x})),clear:()=>{history.length=0;}};
}
root.PV=root.PV||{};root.PV.codex={create};
})(globalThis);
