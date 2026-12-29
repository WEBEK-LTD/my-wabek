#!/usr/bin/env bash
# Writing, uploads, load, coming back after a stop, and the distance to the site's regions (trial only).
set -uo pipefail
[ ! -e /etc/wabek-db/live ] || { echo "live: not tested here"; exit 1; }
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1 KEY=$SERVICE_KEY ANON=$ANON_KEY
cat > /tmp/wabek-t.js <<'X'
const G='http://127.0.0.1:54321',K=process.env.KEY,A=process.env.ANON,h={apikey:K,authorization:'Bearer '+K,'content-type':'application/json'}
const f=async(m,p,b,x={})=>{const r=await fetch(G+p,{method:m,headers:{...h,...x},body:b&&(typeof b==='string'?b:JSON.stringify(b))});const t=await r.text();let j;try{j=JSON.parse(t)}catch{};return{s:r.status,j,t}}
const ok=(n,c,d='')=>console.log(c?'ok  ':'FAIL',n,c?'':d)
;(async()=>{
 const U='f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2',R={prefer:'return=representation'}
 let r=await f('POST','/rest/v1/contacts',{user_id:U,phone:'000000000001',name:'تجربة'},R);const id=r.j?.[0]?.id;ok('insert',r.s===201&&r.j[0].name==='تجربة',r.s+r.t.slice(0,150))
 r=await f('PATCH','/rest/v1/contacts?id=eq.'+id,{name:'x'},R);ok('update',r.j?.[0]?.name==='x',r.t.slice(0,150))
 r=await f('POST','/rest/v1/contacts?on_conflict=id',{id,user_id:U,phone:'000000000001',name:'y'},{prefer:'resolution=merge-duplicates,return=representation'});ok('upsert',r.j?.[0]?.name==='y',r.t.slice(0,150))
 r=await f('DELETE','/rest/v1/contacts?id=eq.'+id,null,R);ok('delete',r.j?.length===1,r.t.slice(0,150))
 r=await f('DELETE','/rest/v1/contacts');ok('delete without a filter is refused',r.s>=400,r.s)
 r=await fetch(G+'/rest/v1/users?select=email&limit=3',{headers:{apikey:A,authorization:'Bearer '+A}});const t=await r.text();ok('the public key reads no accounts',r.status>=400||t==='[]',r.status)
 r=await f('POST','/storage/v1/object/wa-media/trial/a.txt','hello',{'content-type':'text/plain'});ok('upload',r.s===200,r.t.slice(0,150))
 r=await fetch(G+'/storage/v1/object/public/wa-media/trial/a.txt');ok('public file',await r.text()==='hello')
 r=await f('POST','/storage/v1/object/sign/crm-files/none.txt',{expiresIn:60});ok('sign a missing file is refused',r.s>=400)
 r=await f('POST','/storage/v1/object/upload/sign/wa-media/trial/b.txt',{});ok('signed upload address',!!r.j?.url,r.t.slice(0,150))
 r=await fetch(G+'/storage/v1'+r.j.url,{method:'PUT',body:'b',headers:{'content-type':'text/plain'}});ok('signed upload',r.ok,r.status)
 r=await f('DELETE','/storage/v1/object/wa-media',{prefixes:['trial/a.txt','trial/b.txt']});ok('delete files',r.j?.length===2,r.t.slice(0,150))
 const n=3000,ms=[];let i=0,bad=0;const s=Date.now();await Promise.all(Array.from({length:50},async()=>{while(i++<n){const a=Date.now();const r=await fetch(G+'/rest/v1/messages?select=id,content,created_at&order=created_at.desc&limit=30&user_id=eq.'+U,{headers:h});await r.text();if(!r.ok)bad++;ms.push(Date.now()-a)}}));ms.sort((a,b)=>a-b)
 console.log(`load: ${n} requests, 50 at a time, ${(n/((Date.now()-s)/1000)).toFixed(0)}/s, middle ${ms[n>>1]} ms, 99% ${ms[Math.floor(n*.99)]} ms, failed ${bad}`)
})()
X
/opt/wabek-node/bin/node /tmp/wabek-t.js; rm -f /tmp/wabek-t.js
podman kill -s KILL wabek-db-pg >/dev/null; T=$SECONDS
for i in $(seq 1 60); do sleep 1; [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" 'http://127.0.0.1:54321/rest/v1/users?select=id&limit=1')" = 200 ] && break; done; echo "killed by force: answering again after $((SECONDS-T))s"
sleep 5; for n in pg rest auth storage gw; do echo -n "$n=$(systemctl is-active wabek-db-$n) "; done; echo
for r in eu-west-2 eu-central-1 eu-north-1; do echo "$r $(for k in 1 2 3; do curl -s -o /dev/null -m 5 -w '%{time_connect} %{time_namelookup}\n' https://dynamodb.$r.amazonaws.com/ping | awk '{printf "%.0f ", ($1-$2)*1000}'; done)ms"; done
podman stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' | grep wabek
