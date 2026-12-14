#!/bin/bash

set -e

echo "🚀 P2P Energy Trading System - Complete Setup"
echo "=============================================="

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

# Step 1: Check prerequisites
echo -e "\n${BLUE}Step 1: Checking prerequisites...${NC}"
command -v docker >/dev/null 2>&1 || { echo "Docker required"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Node.js required"; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "Python 3 required"; exit 1; }
command -v fablo >/dev/null 2>&1 || { echo "Fablo required. Install: npm install -g @softwaremill/fablo"; exit 1; }
echo -e "${GREEN}✓ All prerequisites installed${NC}"

# Step 2: Start Fabric network
echo -e "\n${BLUE}Step 2: Starting Hyperledger Fabric network...${NC}"
fablo up
echo -e "${GREEN}✓ Fabric network started${NC}"

# Step 3: Install backend dependencies
echo -e "\n${BLUE}Step 3: Installing backend dependencies...${NC}"
cd backend
npm install
cd ..
echo -e "${GREEN}✓ Backend dependencies installed${NC}"

# Step 4: Enroll identities
echo -e "\n${BLUE}Step 4: Enrolling blockchain identities...${NC}"
cd backend

# Enroll admins
node app/sdk.js prosumer enroll
node app/sdk.js consumer enroll
node app/sdk.js regulator enroll

# Register users
node app/sdk.js prosumer register user1
node app/sdk.js consumer register user1
node app/sdk.js regulator register user1

echo -e "${GREEN}✓ Identities enrolled${NC}"

# Step 5: Register users on blockchain
echo -e "\n${BLUE}Step 5: Registering users on blockchain...${NC}"
node app/sdk.js regulator invoke user1 RegisterUser prosumer-001 "Acme Solar Farm" PROSUMER
node app/sdk.js regulator invoke user1 RegisterUser consumer-001 "Jane Doe EV Owner" CONSUMER

cd ..
echo -e "${GREEN}✓ Users registered on blockchain${NC}"

# Step 6: Install Python dependencies
echo -e "\n${BLUE}Step 6: Installing Python simulator dependencies...${NC}"
cd python-simulator
source energy/bin/activate
pip3 install -r requirements.txt
cd ..
echo -e "${GREEN}✓ Python dependencies installed${NC}"

# Step 7: Install frontend dependencies
echo -e "\n${BLUE}Step 7: Installing frontend dependencies...${NC}"
cd frontend
npm install
cd ..
echo -e "${GREEN}✓ Frontend dependencies installed${NC}"

echo -e "\n${GREEN}=============================================="
echo -e "✅ Setup Complete!"
echo -e "=============================================="
echo -e "${NC}"
echo "Next steps:"
echo "  1. Run: ./scripts/start-all.sh"
echo "  2. Open: http://localhost:3000"
echo ""