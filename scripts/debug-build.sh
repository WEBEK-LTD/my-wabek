#!/bin/bash
# Temporary: capture the Netlify build output (the deploy log is not reachable
# through the API) and store its tail in a server-only table. Remove after use.
npm run build > /tmp/nbuild.log 2>&1
status=$?
node -e '
const fs=require("fs"); const log=fs.readFileSync("/tmp/nbuild.log","utf8");
const body=JSON.stringify({ body: "status='"$status"' node="+process.version+"\n"+log.slice(-60000) });
fetch((process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL||process.env.SUPABASE_DATABASE_URL).replace(/\/$/,"")+"/rest/v1/_build_debug_logs",{method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json"},body}).then(r=>console.log("log upload",r.status)).catch(e=>console.log("log upload failed",e.message))
'
exit $status
