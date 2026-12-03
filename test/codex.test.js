'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../app/js/codex.js');
const {create}=globalThis.PV.codex;
const schema={type:'object',properties:{title:{type:'string'}},required:['title'],additionalProperties:false};
const args={model:'fixture-model',system:'fixture system',prompt:'fixture private prompt',schema};
const auth=async()=>({token:'fixture-token',scopes:['chatgpt.tokens.use.direct']});
const event=(type,extra={})=>'data: '+JSON.stringify({type,...extra})+'\n\n';
function fixture(events,authorize=auth){
 const requests=[];
 const client=create({authorize,fetcher:async(url,opts)=>{
 requests.push({url,opts});
 if(url.endsWith('/models'))return Response.json({models:[{slug:'fixture-model',display_name:'Fixture',visibility:'list'},{slug:'hidden',display_name:'Hidden',visibility:'hidden'}]});
 const bytes=new TextEncoder().encode(events);
 return new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close();}}));
 }});
 return {client,requests};
}
const success=event('response.output_text.delta',{delta:'{"title":"测试"}'})+event('response.completed');
test('direct endpoint, fragmented UTF-8, no tools or server storage',async()=>{
 const {client,requests}=fixture(success);
 assert.deepEqual(await client.call(args),{title:'测试'});
 assert.equal(requests[1].url,'https://api.openai.com/v1/responses');
 const body=JSON.parse(requests[1].opts.body);
 assert.equal(body.store,false);assert.equal(body.stream,true);assert.equal(body.tools,undefined);
 assert.equal(requests[1].opts.redirect,'error');
 const history=JSON.stringify(client.history());
 assert.ok(!history.includes('fixture-token'));assert.ok(!history.includes(args.prompt));assert.ok(!history.includes('测试'));
 client.clear();assert.deepEqual(client.history(),[]);
});
test('scope required before any network call',async()=>{
 const {client,requests}=fixture(success,async()=>({token:'fixture-token',scopes:[]}));
 await assert.rejects(client.call(args),{code:'NO_AUTH'});assert.equal(requests.length,0);
});
test('hidden model cannot be invoked',async()=>{
 const {client,requests}=fixture(success);
 await assert.rejects(client.call({...args,model:'hidden'}),{code:'MODEL_UNAVAILABLE'});assert.equal(requests.length,1);
});
test('truncated stream is not successful',async()=>{
 const {client}=fixture(event('response.output_text.delta',{delta:'{"title":"ok"}'}));
 await assert.rejects(client.call(args),{code:'STREAM_ERROR'});assert.equal(client.history()[0].status,'failed');
});
for(const type of ['response.failed','response.incomplete','response.refusal.delta']){
 test(type+' fails closed',async()=>{const {client}=fixture(event(type));await assert.rejects(client.call(args),{code:'RESPONSE_FAILED'});});
}
test('extra output fields rejected',async()=>{
 const {client}=fixture(event('response.output_text.delta',{delta:'{"title":"ok","secret":"extra"}'})+event('response.completed'));
 await assert.rejects(client.call(args),{code:'INVALID_OUTPUT'});
});
