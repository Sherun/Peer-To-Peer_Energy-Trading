#!/bin/bash

set -e

echo "🚀 Starting P2P Energy Trading System"
echo "======================================"

# Create logs directory
mkdir -p logs

# Function to kill background processes on exit
cleanup() {
    echo ""
    echo "🛑 Shutting down all services..."
    kill $(jobs -p) 2>/dev/null || true
    exit
}
trap cleanup SIGINT SIGTERM

# Start Prosumer Simulator
echo "Starting Prosumer Simulator..."
cd python-simulator
source energy/bin/activate
python3.11 prosumer_ai.py > ../logs/prosumer.log 2>&1 &
PROSUMER_PID=$!
echo "✓ Prosumer Simulator (PID: $PROSUMER_PID)"
cd ..

# Start EV Simulator
echo "Starting EV Simulator..."
cd python-simulator
source energy/bin/activate
python3.11 ev_car.py > ../logs/ev.log 2>&1 &
EV_PID=$!
echo "✓ EV Simulator (PID: $EV_PID)"
cd ..

# Wait for simulators to initialize
echo "Waiting 3s for simulators..."
sleep 3

# Start Backend API
echo "Starting Backend API..."
cd backend
npm run api > ../logs/api.log 2>&1 &
API_PID=$!
echo "✓ Backend API (PID: $API_PID)"
cd ..

# Start Backend Scheduler
echo "Starting Backend Scheduler..."
cd backend
npm run scheduler > ../logs/scheduler.log 2>&1 &
SCHEDULER_PID=$!
echo "✓ Backend Scheduler (PID: $SCHEDULER_PID)"
cd ..

# Wait for backend to initialize
echo "Waiting 3s for backend..."
sleep 3

# Start Frontend
echo "Starting Frontend..."
cd frontend
BROWSER=none npm start > ../logs/frontend.log 2>&1 &
FRONTEND_PID=$!
echo "✓ Frontend (PID: $FRONTEND_PID)"
cd ..

echo ""
echo "======================================"
echo "✅ All Services Running!"
echo "======================================"
echo ""
echo "Access Points:"
echo "  Frontend:         http://localhost:3000"
echo "  Backend API:      http://localhost:5000"
echo "  Prosumer Sim:     http://localhost:8000"
echo "  EV Sim:           http://localhost:8001"
echo "  Fabric Explorer:  http://localhost:8080"
echo ""
echo "Logs:"
echo "  Prosumer:   tail -f logs/prosumer.log"
echo "  EV:         tail -f logs/ev.log"
echo "  API:        tail -f logs/api.log"
echo "  Scheduler:  tail -f logs/scheduler.log"
echo "  Frontend:   tail -f logs/frontend.log"
echo ""
echo "Press Ctrl+C to stop all services"
echo ""

# Wait for all background processes
wait