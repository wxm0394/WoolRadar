#!/usr/bin/env bash
# ==============================================================================
# WoolRadar VPS 一键全栈部署脚本（专为 Debian 13 / switched.cloud France-2 容器定制）
# 默认监听端口：26777（匹配 fr2.switched.cloud:26777 同号 NAT 端口映射）
# 用法：
#   curl -fsSL https://raw.githubusercontent.com/wxm0394/WoolRadar/main/scripts/deploy-vps.sh | bash
# 或在仓库目录下执行：
#   bash scripts/deploy-vps.sh
# ==============================================================================
set -euo pipefail

PORT="${PORT:-26777}"
APP_DIR="${APP_DIR:-/opt/WoolRadar}"
REPO_URL="${REPO_URL:-https://github.com/wxm0394/WoolRadar.git}"
SITE_URL="${WOOLRADAR_SITE_URL:-http://fr2.switched.cloud:${PORT}}"

echo "=== [1/5] 检查并安装 Node.js 22 与基础依赖 (Debian 13) ==="
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 20 ]; then
  apt-get update -y
  apt-get install -y curl git ca-certificates gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "Node 版本: $(node -v) | NPM 版本: $(npm -v)"

echo "=== [2/5] 拉取或更新 wxm0394/WoolRadar 仓库到 ${APP_DIR} ==="
if [ -d "${APP_DIR}/.git" ]; then
  git -C "${APP_DIR}" fetch origin
  git -C "${APP_DIR}" checkout main
  git -C "${APP_DIR}" pull origin main
else
  mkdir -p "$(dirname "${APP_DIR}")"
  git clone "${REPO_URL}" "${APP_DIR}"
fi

cd "${APP_DIR}"

echo "=== [3/5] 安装依赖并编译自适应前端产物 (NODE_OPTIONS=--max-old-space-size=1024) ==="
export NODE_OPTIONS="--max-old-space-size=1024"
npm ci
npm run build

echo "=== [4/5] 配置 systemd 守护进程 (woolradar.service 监听 0.0.0.0:${PORT}) ==="
cat >/etc/systemd/system/woolradar.service <<EOF
[Unit]
Description=WoolRadar Full-Stack Intelligence Server (Port ${PORT})
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=HOST=0.0.0.0
Environment=REFRESH_INTERVAL_MIN=15
Environment=WOOLRADAR_SITE_URL=${SITE_URL}
ExecStart=/usr/bin/npx tsx scripts/vps-server.ts
Restart=always
RestartSec=5
MemoryMax=512M

[Install]
WantedBy=multi-user.target
EOF

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl enable woolradar.service
  systemctl restart woolradar.service
  sleep 2
  systemctl status woolradar.service --no-pager || true
else
  echo "当前容器未启用 systemd，使用后台 nohup 守护启动..."
  pkill -f "scripts/vps-server.ts" || true
  nohup env PORT="${PORT}" HOST="0.0.0.0" WOOLRADAR_SITE_URL="${SITE_URL}" npx tsx scripts/vps-server.ts >/var/log/woolradar.log 2>&1 &
  sleep 2
fi

echo "=== [5/5] 自检本地健康接口 http://127.0.0.1:${PORT}/api/health ==="
curl -fsS "http://127.0.0.1:${PORT}/api/health" || true
echo ""
echo "✅ 部署完成！外网访问地址: ${SITE_URL}"
