#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  🛣️  Pavement Inspection App — Oracle Cloud ARM Setup      ║
# ║  One-command deployment script for Ubuntu 22.04/24.04 ARM  ║
# ║  Run as: sudo bash setup-oracle.sh                         ║
# ╚══════════════════════════════════════════════════════════════╝

set -e

# ── Colors ──
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

echo -e "${CYAN}"
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║  🛣️  Pavement Inspection App — Oracle Cloud ARM Setup      ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# ── Check root ──
if [ "$EUID" -ne 0 ]; then
    echo -e "${RED}❌ Run this script as root: sudo bash setup-oracle.sh${NC}"
    exit 1
fi

# ── Configuration ──
APP_NAME="pavement-inspection"
APP_USER="pavement"
APP_DIR="/home/${APP_USER}/app"
NODE_VERSION="22"
DB_DIR="${APP_DIR}/db"
FRAMES_DIR="/tmp/pavement-sessions"
PORT=3000

# ── Ask for configuration ──
echo -e "${YELLOW}📋 Configuration${NC}"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

read -p "🌐 Domain name (or press Enter to use IP): " DOMAIN
read -p "🔑 NVIDIA NIM API Key: " NVIDIA_API_KEY
read -p "📦 GitHub repo URL (https://github.com/USER/REPO.git): " GITHUB_REPO

if [ -z "$NVIDIA_API_KEY" ]; then
    echo -e "${RED}❌ NVIDIA API Key is required!${NC}"
    exit 1
fi

if [ -z "$GITHUB_REPO" ]; then
    echo -e "${RED}❌ GitHub repo URL is required!${NC}"
    exit 1
fi

echo ""
echo -e "${GREEN}✅ Configuration received. Starting setup...${NC}"
echo ""

# ── Step 1: System updates ──
echo -e "${BLUE}[1/10] 🔄 Updating system packages...${NC}"
apt update && apt upgrade -y
apt install -y software-properties-common apt-transport-https
echo -e "${GREEN}✅ System updated${NC}"

# ── Step 2: Create app user ──
echo -e "${BLUE}[2/10] 👤 Creating app user '${APP_USER}'...${NC}"
if ! id "${APP_USER}" &>/dev/null; then
    adduser --disabled-password --gecos "Pavement Inspection App" "${APP_USER}"
    usermod -aG sudo "${APP_USER}"
    echo "${APP_USER} ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/${APP_USER}
fi
echo -e "${GREEN}✅ User created${NC}"

# ── Step 3: Install Node.js ──
echo -e "${BLUE}[3/10] 📦 Installing Node.js ${NODE_VERSION}...${NC}"
if ! command -v node &>/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
    apt install -y nodejs
fi
echo "Node.js $(node --version) installed"
echo "npm $(npm --version) installed"
echo -e "${GREEN}✅ Node.js installed${NC}"

# ── Step 4: Install Python + OpenCV ──
echo -e "${BLUE}[4/10] 🐍 Installing Python 3 + OpenCV...${NC}"
apt install -y python3 python3-pip python3-venv
# Create venv for clean dependencies
sudo -u ${APP_USER} python3 -m venv /home/${APP_USER}/.venv
sudo -u ${APP_USER} /home/${APP_USER}/.venv/bin/pip install --quiet opencv-python-headless
echo "Python $(python3 --version) installed"
echo -e "${GREEN}✅ Python + OpenCV installed${NC}"

# ── Step 5: Install supporting tools ──
echo -e "${BLUE}[5/10] 🔧 Installing supporting tools...${NC}"
apt install -y \
    git \
    nginx \
    certbot \
    python3-certbot-nginx \
    build-essential \
    libvips-dev \
    curl \
    wget \
    ufw

# Install PM2 globally
npm install -g pm2

echo -e "${GREEN}✅ Supporting tools installed${NC}"

# ── Step 6: Clone repo and install app ──
echo -e "${BLUE}[6/10] 📥 Cloning app from GitHub...${NC}"

mkdir -p ${APP_DIR}
chown ${APP_USER}:${APP_USER} ${APP_DIR}

# Clone as the app user
sudo -u ${APP_USER} git clone ${GITHUB_REPO} ${APP_DIR}

cd ${APP_DIR}

# Install dependencies
echo "Installing npm dependencies..."
sudo -u ${APP_USER} npm install

# Build the app
echo "Building the app..."
sudo -u ${APP_USER} npm run build

# Create necessary directories
mkdir -p ${DB_DIR}
mkdir -p ${FRAMES_DIR}
chown -R ${APP_USER}:${APP_USER} ${DB_DIR}
chown -R ${APP_USER}:${APP_USER} ${FRAMES_DIR}

# Create .env.production
echo -e "${BLUE}📝 Creating .env.production...${NC}"
cat > ${APP_DIR}/.env.production << ENVFILE
DATABASE_URL=file:${DB_DIR}/production.db
PYTHON_BIN=/home/${APP_USER}/.venv/bin/python3
NVIDIA_API_KEY=${NVIDIA_API_KEY}
VLM_MODEL=meta/llama-3.2-11b-vision-instruct
LLM_MODEL=meta/llama-3.3-70b-instruct
NIM_BASE_URL=https://integrate.api.nvidia.com/v1
MAX_FRAMES_PER_SESSION=6
FRAME_EXTRACTION_FPS=1
MAX_FRAME_BASE64_KB=30
NEXT_PUBLIC_MAX_FRAMES=6
NODE_ENV=production
ENVFILE

# Also create .env for prisma commands
cp ${APP_DIR}/.env.production ${APP_DIR}/.env

chown ${APP_USER}:${APP_USER} ${APP_DIR}/.env.production ${APP_DIR}/.env

# Initialize database
echo "Initializing database..."
cd ${APP_DIR} && sudo -u ${APP_USER} npx prisma db push

echo -e "${GREEN}✅ App cloned and built${NC}"

# ── Step 7: Configure PM2 ──
echo -e "${BLUE}[7/10] ⚙️ Configuring PM2 process manager...${NC}"

cat > ${APP_DIR}/ecosystem.config.js << EOF
module.exports = {
  apps: [{
    name: "${APP_NAME}",
    script: "npm",
    args: "start",
    cwd: "${APP_DIR}",
    env: {
      NODE_ENV: "production",
      PORT: ${PORT},
    },
    instances: 1,
    autorestart: true,
    max_memory_restart: "500M",
    watch: false,
    max_restarts: 10,
    restart_delay: 5000,
  }]
};
EOF

chown ${APP_USER}:${APP_USER} ${APP_DIR}/ecosystem.config.js

# Start with PM2 as the app user
sudo -u ${APP_USER} bash -c "cd ${APP_DIR} && pm2 start ecosystem.config.js"
sudo -u ${APP_USER} pm2 save

# Configure PM2 to start on boot
pm2 startup systemd -u ${APP_USER} --hp /home/${APP_USER} 2>/dev/null || true

echo -e "${GREEN}✅ PM2 configured${NC}"

# ── Step 8: Configure Nginx ──
echo -e "${BLUE}[8/10] 🌐 Configuring Nginx...${NC}"

if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "" ]; then
    SERVER_NAME="${DOMAIN}"
else
    PUBLIC_IP=$(curl -s --max-time 5 ifconfig.me || echo "localhost")
    SERVER_NAME="${PUBLIC_IP}"
fi

cat > /etc/nginx/sites-available/${APP_NAME} << NGINXCONF
server {
    listen 80;
    server_name ${SERVER_NAME};

    # Allow large uploads (for legacy video upload mode)
    client_max_body_size 500M;

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;

        # Long timeouts for AI analysis (~2 minutes)
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
        proxy_connect_timeout 10s;
    }
}
NGINXCONF

ln -sf /etc/nginx/sites-available/${APP_NAME} /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl restart nginx

echo -e "${GREEN}✅ Nginx configured${NC}"

# ── Step 9: Configure Firewall ──
echo -e "${BLUE}[9/10] 🔥 Configuring firewall...${NC}"

ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo -e "${GREEN}✅ Firewall configured${NC}"

# ── Step 10: Setup HTTPS ──
echo -e "${BLUE}[10/10] 🔒 Setting up HTTPS...${NC}"

if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "" ]; then
    certbot --nginx -d ${DOMAIN} --non-interactive --agree-tos --register-unsafely-without-email || {
        echo -e "${YELLOW}⚠️ HTTPS setup failed. Run manually later:${NC}"
        echo -e "${YELLOW}   certbot --nginx -d ${DOMAIN}${NC}"
    }
    echo -e "${GREEN}✅ HTTPS configured${NC}"
else
    echo -e "${YELLOW}⚠️ No domain — skipping HTTPS.${NC}"
    echo -e "${YELLOW}   Add later: certbot --nginx -d your-domain.com${NC}"
fi

# ── Setup GitHub Actions SSH key ──
echo ""
echo -e "${CYAN}🔐 Setting up GitHub Actions deployment key...${NC}"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

mkdir -p /home/${APP_USER}/.ssh
sudo -u ${APP_USER} ssh-keygen -t ed25519 -f /home/${APP_USER}/.ssh/github_actions -N "" -C "github-actions-deploy"
sudo -u ${APP_USER} bash -c "cat /home/${APP_USER}/.ssh/github_actions.pub >> /home/${APP_USER}/.ssh/authorized_keys"
sudo -u ${APP_USER} chmod 600 /home/${APP_USER}/.ssh/authorized_keys

# ── Final status ──
PUBLIC_IP=$(curl -s --max-time 5 ifconfig.me || echo "YOUR_VPS_IP")

echo ""
echo -e "${GREEN}╔══════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  🎉  ¡Pavement Inspection App desplegada exitosamente!     ║${NC}"
echo -e "${GREEN}╚══════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "🌐 App URL: ${CYAN}http://${SERVER_NAME}${NC}"
if [ -n "$DOMAIN" ]; then
    echo -e "🔒 HTTPS:   ${CYAN}https://${SERVER_NAME}${NC}"
fi
echo ""
echo -e "${YELLOW}📋 Add these secrets to your GitHub repo → Settings → Secrets → Actions:${NC}"
echo ""
echo -e "  ${CYAN}VPS_HOST${NC}    = ${PUBLIC_IP}"
echo -e "  ${CYAN}VPS_USER${NC}    = ${APP_USER}"
echo -e "  ${CYAN}VPS_PORT${NC}    = 22"
echo -e "  ${CYAN}VPS_SSH_KEY${NC} = (see below)"
echo ""
echo -e "${YELLOW}🔑 Private SSH key (copy ALL of this as VPS_SSH_KEY):${NC}"
echo ""
sudo -u ${APP_USER} cat /home/${APP_USER}/.ssh/github_actions
echo ""
echo -e "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo -e "📊 Comandos útiles:"
echo -e "   ${CYAN}pm2 status${NC}                  — Ver estado de la app"
echo -e "   ${CYAN}pm2 logs pavement-inspection${NC} — Ver logs en tiempo real"
echo -e "   ${CYAN}pm2 restart pavement-inspection${NC} — Reiniciar la app"
echo -e "   ${CYAN}sudo nginx -t${NC}               — Verificar nginx"
echo -e "   ${CYAN}sudo systemctl restart nginx${NC}  — Reiniciar nginx"
echo ""
echo -e "🚀 Deploy continuo: cada ${CYAN}git push origin main${NC} → deploy automático"
echo ""
echo -e "📂 Directorios:"
echo -e "   App:    ${CYAN}${APP_DIR}${NC}"
echo -e "   DB:     ${CYAN}${DB_DIR}${NC}"
echo -e "   Frames: ${CYAN}${FRAMES_DIR}${NC}"
echo -e "   Env:    ${CYAN}${APP_DIR}/.env.production${NC}"
