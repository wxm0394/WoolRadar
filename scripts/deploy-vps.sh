#!/usr/bin/env bash
# ==============================================================================
# WoolRadar VPS 一键全栈部署脚本（Debian / Ubuntu）
# 默认监听端口：26777，通过独立 env 文件管理密钥与运行参数
# 用法：
#   WOOLRADAR_SITE_URL=https://woolradar.example.com bash scripts/deploy-vps.sh
# ==============================================================================
set -euo pipefail

PORT="${PORT:-26777}"
APP_DIR="${APP_DIR:-/opt/WoolRadar}"
ENV_FILE="${ENV_FILE:-/etc/woolradar.env}"
REPO_URL="${REPO_URL:-https://github.com/wxm0394/WoolRadar.git}"
SITE_URL="${WOOLRADAR_SITE_URL:-http://127.0.0.1:${PORT}}"

echo "=== [1/5] 检查并安装 Node.js 22 与基础依赖 ==="
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 20 ]; then
  apt-get update -y
  apt-get install -y curl git ca-certificates gnupg openssl
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "Node 版本: $(node -v) | NPM 版本: $(npm -v)"

echo "=== [2/5] 拉取或更新 wxm0394/WoolRadar 仓库到 ${APP_DIR} ==="
if [ -d "${APP_DIR}/.git" ]; then
  git -C "${APP_DIR}" fetch origin
  # 避免运行期就地刷新的 public/data/*.json 阻塞 git pull
  git -C "${APP_DIR}" checkout -- public/data/ 2>/dev/null || true
  git -C "${APP_DIR}" checkout main
  git -C "${APP_DIR}" pull --ff-only origin main
else
  mkdir -p "$(dirname "${APP_DIR}")"
  git clone "${REPO_URL}" "${APP_DIR}"
fi

cd "${APP_DIR}"

echo "=== [3/5] 初始化密钥环境文件 (${ENV_FILE}) 并编译前端 ==="
if [ ! -f "${ENV_FILE}" ]; then
  ADMIN_TOKEN="$(openssl rand -hex 24)"
  LIFECYCLE_TOKEN="$(openssl rand -hex 24)"
  umask 077
  cat >"${ENV_FILE}" <<EOF
PORT=${PORT}
HOST=0.0.0.0
REFRESH_INTERVAL_MIN=15
WOOLRADAR_SITE_URL=${SITE_URL}
WOOLRADAR_ADMIN_TOKEN=${ADMIN_TOKEN}
WOOLRADAR_LIFECYCLE_TOKEN=${LIFECYCLE_TOKEN}
WOOLRADAR_CORS_ORIGIN=*
EOF
  chmod 600 "${ENV_FILE}"
  echo "已生成新凭据文件 ${ENV_FILE}（权限 600）"
fi

export NODE_OPTIONS="--max-old-space-size=1024"
npm ci
npm run build

echo "=== [4/5] 配置 systemd 守护进程 (woolradar.service) ==="
cat >/etc/systemd/system/woolradar.service <<EOF
[Unit]
Description=WoolRadar Full-Stack Intelligence Server (Port ${PORT})
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
EnvironmentFile=-${ENV_FILE}
ExecStart=/usr/bin/npx tsx scripts/vps-server.ts
Restart=always
RestartSec=5
MemoryMax=512M
NoNewPrivileges=true
PrivateTmp=true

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
  set -a && [ -f "${ENV_FILE}" ] && . "${ENV_FILE}" && set +a
  nohup env NODE_ENV=production npx tsx scripts/vps-server.ts >/var/log/woolradar.log 2>&1 &
  sleep 2
fi

echo "=== [5/5] 自检本地健康接口 http://127.0.0.1:${PORT}/api/health ==="
curl -fsS "http://127.0.0.1:${PORT}/api/health" || true
echo ""
echo "✅ 部署完成！外网访问地址: ${SITE_URL}"
