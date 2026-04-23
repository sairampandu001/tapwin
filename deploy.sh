#!/bin/bash
# deploy.sh — Run on your EC2 instance to deploy/update TapWin
# Usage: bash deploy.sh [full|update|frontend|backend]

set -e

APP_DIR="/var/www/tapwin"
LOG_DIR="/var/log/tapwin"
DEPLOY_TYPE=${1:-update}

GREEN='\033[0;32m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${CYAN}🚀 TapWin Deploy — Mode: ${DEPLOY_TYPE}${NC}"

# Create log dir
sudo mkdir -p $LOG_DIR
sudo chown ubuntu:ubuntu $LOG_DIR

# ── FULL SETUP (first time) ─────────────────────────────────────────
if [ "$DEPLOY_TYPE" = "full" ]; then
    echo -e "${CYAN}📦 Installing system dependencies...${NC}"

    # Node.js
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs

    # PostgreSQL
    sudo apt install -y postgresql postgresql-contrib
    sudo systemctl enable postgresql
    sudo systemctl start postgresql

    # Nginx
    sudo apt install -y nginx
    sudo systemctl enable nginx

    # PM2
    sudo npm install -g pm2

    # Certbot
    sudo apt install -y certbot python3-certbot-nginx

    echo -e "${GREEN}✅ System dependencies installed${NC}"

    # Database
    echo -e "${CYAN}🗄️  Setting up database...${NC}"
    sudo -u postgres psql -c "CREATE USER tapwin WITH PASSWORD '$(openssl rand -base64 16)';" 2>/dev/null || true
    sudo -u postgres psql -c "CREATE DATABASE tapwin OWNER tapwin;" 2>/dev/null || true
    sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE tapwin TO tapwin;" 2>/dev/null || true

    echo -e "${GREEN}✅ Database ready${NC}"
fi

# ── PULL LATEST CODE ────────────────────────────────────────────────
echo -e "${CYAN}📥 Pulling latest code...${NC}"
cd $APP_DIR
git pull origin main

# ── BACKEND ─────────────────────────────────────────────────────────
if [ "$DEPLOY_TYPE" = "full" ] || [ "$DEPLOY_TYPE" = "update" ] || [ "$DEPLOY_TYPE" = "backend" ]; then
    echo -e "${CYAN}⚙️  Deploying backend...${NC}"
    cd $APP_DIR/backend
    npm install --production

    if [ "$DEPLOY_TYPE" = "full" ]; then
        NODE_ENV=production node config/migrate.js
        NODE_ENV=production node config/seed.js
        echo -e "${GREEN}✅ Database migrated and seeded${NC}"
    fi

    pm2 restart tapwin-api 2>/dev/null || pm2 start ecosystem.config.js --only tapwin-api --env production
    echo -e "${GREEN}✅ Backend deployed${NC}"
fi

# ── FRONTEND ─────────────────────────────────────────────────────────
if [ "$DEPLOY_TYPE" = "full" ] || [ "$DEPLOY_TYPE" = "update" ] || [ "$DEPLOY_TYPE" = "frontend" ]; then
    echo -e "${CYAN}🎨 Building frontend...${NC}"
    cd $APP_DIR/frontend
    npm install
    npm run build

    pm2 restart tapwin-web 2>/dev/null || pm2 start ecosystem.config.js --only tapwin-web --env production
    echo -e "${GREEN}✅ Frontend deployed${NC}"
fi

# ── NGINX ───────────────────────────────────────────────────────────
if [ "$DEPLOY_TYPE" = "full" ]; then
    echo -e "${CYAN}🌐 Configuring Nginx...${NC}"
    sudo cp $APP_DIR/tapwin.nginx.conf /etc/nginx/sites-available/tapwin
    sudo ln -sf /etc/nginx/sites-available/tapwin /etc/nginx/sites-enabled/
    sudo rm -f /etc/nginx/sites-enabled/default
    sudo nginx -t && sudo systemctl reload nginx
    echo -e "${GREEN}✅ Nginx configured${NC}"
fi

pm2 save

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}🎮 TAPWIN DEPLOYED SUCCESSFULLY!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "${CYAN}API Status:${NC}"
pm2 status tapwin-api
echo ""
echo -e "${CYAN}Web Status:${NC}"
pm2 status tapwin-web
echo ""
echo -e "${CYAN}Next steps:${NC}"
echo "1. Edit /var/www/tapwin/backend/.env with production values"
echo "2. Edit /var/www/tapwin/frontend/.env.local with production URLs"
echo "3. Setup SSL: sudo certbot --nginx -d yourdomain.com -d api.yourdomain.com"
echo "4. Update nginx config with your actual domain names"
echo ""
