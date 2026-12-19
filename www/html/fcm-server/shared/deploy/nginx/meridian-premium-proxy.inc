# /etc/nginx/snippets/meridian-premium-proxy.inc
proxy_pass http://127.0.0.1:3100;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;   # один прокси: сервер доверяет ровно одному hop (trust proxy = 1)
proxy_set_header X-Forwarded-Proto $scheme;
proxy_read_timeout 40s;                          # AI-анализ может занимать до ~25 c
client_max_body_size 1m;
