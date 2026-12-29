#!/usr/bin/env bash
# The web server's own limits for one request (read only).
F=/usr/local/lsws/conf/httpd_config.xml
grep -nE "maxReqURLLen|maxReqHeaderSize|maxReqBodySize|maxConnections|maxSSLConnections|connTimeout|keepAliveTimeout|maxKeepAliveReq" $F | tr -s ' '
cat /usr/local/lsws/VERSION; stat -c '%a %U:%G %y' $F
