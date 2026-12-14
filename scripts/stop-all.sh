#!/bin/bash

echo "🛑 Stopping P2P Energy Trading System"
echo "======================================"

# Kill processes by port
echo "Stopping services..."

# Frontend (port 3000)
lsof -ti:3000 | xargs kill -9 2>/dev/null && echo "✓ Frontend stopped" || echo "  Frontend not running"

# API (port 5000)
lsof -ti:5000 | xargs kill -9 2>/dev/null && echo "✓ API stopped" || echo "  API not running"

# Prosumer (port 8000)
lsof -ti:8000 | xargs kill -9 2>/dev/null && echo "✓ Prosumer stopped" || echo "  Prosumer not running"

# EV (port 8001)
lsof -ti:8001 | xargs kill -9 2>/dev/null && echo "✓ EV stopped" || echo "  EV not running"

# Kill any remaining Node.js and Python processes (be careful!)
# pkill -f "node.*scheduler.js" 2>/dev/null && echo "✓ Scheduler stopped"
# pkill -f "python.*prosumer" 2>/dev/null && echo "✓ Python processes stopped"

echo ""
echo "======================================"
echo "✅ All services stopped"
echo "======================================"
echo ""
echo "To stop Fabric network:"
echo "  fablo down"
echo ""