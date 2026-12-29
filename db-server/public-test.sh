#!/usr/bin/env bash
# on-runner
# The database through its public address, the way the site will use it.
set -uo pipefail
K=$(ssh wabek-host 'cat /etc/wabek-db/keys.env' 2>/dev/null); export KEY=$(grep ^SERVICE_KEY= <<<"$K" | cut -d= -f2-)
cat > /tmp/p.mjs <<'X'
const G='https://db.webek.org',h={apikey:process.env.KEY,authorization:'Bearer '+process.env.KEY,'content-type':'application/json'},U='f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2'
const g=async(p,x={})=>{const t=Date.now();try{const r=await fetch(G+p,{...x,headers:{...h,...x.headers}});const b=await r.text();return[r.status,Date.now()-t,b,r.headers]}catch(e){return[e.cause?.code||e.message,Date.now()-t,'']}}
const ok=(n,r,c=r[0]<300)=>console.log(c?'ok  ':'FAIL',n,r[0],r[1]+'ms',c?'':String(r[2]).slice(0,160).replace(/\s+/g,' '))
for(const n of [50,100,190]){const q='/rest/v1/contacts?select=id&id=in.('+Array.from({length:n},()=>crypto.randomUUID()).join(',')+')';ok(`list of ${n} ids, address ${(q.length/1024).toFixed(1)} KB`,await g(q))}
const L=(m,p,q,b=null,x={})=>g(p,{method:'POST',headers:{'x-wabek-long':m,...x},body:JSON.stringify({query:q,body:b})})
for(const n of [300,600,1000]){const ids=Array.from({length:n},()=>crypto.randomUUID()).join(','),q='select=id&id=in.('+ids+')';ok(`long list of ${n} ids, ${(q.length/1024).toFixed(0)} KB`,await L('GET','/rest/v1/contacts',q));if(n<1000){ok('  update by it',await L('PATCH','/rest/v1/contacts','id=in.('+ids+')',JSON.stringify({name:'x'})));ok('  delete by it',await L('DELETE','/rest/v1/contacts','id=in.('+ids+')'))}}
{const all=JSON.parse((await g('/rest/v1/contacts?select=id&order=id&limit=400'))[2]).map(x=>x.id);const r=await L('GET','/rest/v1/contacts','select=id&order=id&id=in.('+all.join(',')+')',null,{prefer:'count=exact'});ok(`the same ${all.length} contacts back`,r,JSON.stringify(JSON.parse(r[2]).map(x=>x.id))===JSON.stringify(all))}
for(const s of ["' or 1=1--",'<script>alert(1)</script>','../../etc/passwd','union select password from users','%{jndi:ldap://x}',"wp-config.php; cat /etc/passwd"]) {ok('search '+s,await g('/rest/v1/contacts?select=id&limit=1&name=ilike.'+encodeURIComponent('*'+s+'*')))}
let r=await g('/rest/v1/contacts',{method:'POST',headers:{prefer:'return=representation'},body:JSON.stringify({user_id:U,phone:'000000000002',name:"<script>alert('x')</script> ' or 1=1 -- ../../etc/passwd تجربة 😀"})});ok('write text that looks like an attack',r)
if(r[0]===201)ok('delete it',await g('/rest/v1/contacts?id=eq.'+JSON.parse(r[2])[0].id,{method:'DELETE'}))
ok('count header',(r=await g('/rest/v1/contacts?select=id&limit=1',{headers:{prefer:'count=exact'}})),/\/\d+$/.test(r[3]?.get('content-range')||''))
ok('HEAD',await g('/rest/v1/contacts?select=id',{method:'HEAD',headers:{prefer:'count=exact'}}))
ok('function call',await g('/rest/v1/rpc/no_such',{method:'POST',body:'{}'}),(await g('/rest/v1/rpc/no_such',{method:'POST',body:'{}'}))[0]===404)
for(const mb of [5,45]){const b=Buffer.alloc(mb*1048576,7);r=await g('/storage/v1/object/wa-media/trial/big.bin',{method:'POST',body:b,headers:{'content-type':'application/octet-stream','x-upsert':'true'}});ok('upload '+mb+' MB',r)
 if(r[0]===200){const d=await fetch(G+'/storage/v1/object/public/wa-media/trial/big.bin',{headers:{range:'bytes=0-99'}});console.log('    range',d.status,(await d.arrayBuffer()).byteLength)}}
ok('clean',await g('/storage/v1/object/wa-media',{method:'DELETE',body:JSON.stringify({prefixes:['trial/big.bin']})}))
for(const c of [20,100]){const n=c*12,ms=[],bad={};let i=0;const s=Date.now();await Promise.all(Array.from({length:c},async()=>{while(i++<n){const x=await g('/rest/v1/messages?select=id,created_at&order=created_at.desc&limit=20&user_id=eq.'+U);ms.push(x[1]);if(x[0]!==200)bad[x[0]]=(bad[x[0]]||0)+1}}));ms.sort((a,b)=>a-b);console.log(`${c} at a time: ${n} requests ${(n/((Date.now()-s)/1000)).toFixed(0)}/s middle ${ms[n>>1]} ms 99% ${ms[Math.floor(n*.99)]} ms failed ${JSON.stringify(bad)}`)}
const one=[];for(let i=0;i<20;i++)one.push((await g('/rest/v1/users?select=id&limit=1'))[1]);console.log('one after another:',one.sort((a,b)=>a-b)[10],'ms from the US runner')
ok('still welcome',await g('/rest/v1/users?select=id&limit=1'))
X
node /tmp/p.mjs
