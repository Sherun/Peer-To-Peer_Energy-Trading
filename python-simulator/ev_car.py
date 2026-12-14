import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import random
import datetime
import math
import time
import os
import logging

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%H:%M:%S'
)
logger = logging.getLogger(__name__)

app = FastAPI(title="EV Simulator", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Configuration ---
EV_ID = os.getenv("EV_ID", "ev-001")
BATTERY_CAPACITY_KWH = float(os.getenv("BATTERY_CAPACITY_KWH", "60.0"))
EFFICIENCY_WH_PER_KM = float(os.getenv("EFFICIENCY_WH_PER_KM", "180"))
INITIAL_SOC = float(os.getenv("INITIAL_SOC", str(random.uniform(0.2, 0.6))))
LOCATION = os.getenv("LOCATION", "Colombo 07")
TARGET_SOC = float(os.getenv("TARGET_SOC", "0.8"))
STANDBY_DRAIN_SOC_PER_HOUR = float(os.getenv("STANDBY_DRAIN_SOC_PER_HOUR", "0.001"))
SLST_OFFSET_HOURS = 5.5

# --- State Variables ---
current_soc = max(0.05, min(1.0, INITIAL_SOC))
current_location = LOCATION
last_update_time = time.time()
total_distance_driven_km = 0.0
total_energy_received_kwh = 0.0
total_charges_count = 0

# --- Pydantic Models ---
class DriveRequest(BaseModel):
    distance_km: float = Field(..., gt=0, le=500)
    destination: str = Field(None)

class ChargeRequest(BaseModel):
    amount_kwh: float = Field(..., gt=0)
    trade_id: str = Field(default="")
    prosumer_id: str = Field(default="")

class EVStatus(BaseModel):
    id: str
    demandKwh: float
    socLevel: float
    estimatedRangeKm: int
    location: str
    batteryCapacityKwh: float
    efficiencyWhPerKm: float
    timestamp: str

class SetLocationRequest(BaseModel):
    location: str = Field(..., min_length=1, max_length=100)

# --- Utility Functions ---
def get_slst_time():
    utc_now = datetime.datetime.utcnow()
    slst_offset = datetime.timedelta(hours=SLST_OFFSET_HOURS)
    return utc_now + slst_offset

def apply_standby_drain():
    global current_soc, last_update_time
    
    now = time.time()
    time_delta_seconds = now - last_update_time
    
    if time_delta_seconds > 1:
        time_delta_hours = time_delta_seconds / 3600.0
        base_drain_rate = STANDBY_DRAIN_SOC_PER_HOUR
        actual_drain_rate = base_drain_rate * random.uniform(0.8, 1.2)
        soc_decrease = time_delta_hours * actual_drain_rate
        current_soc = max(0.0, current_soc - soc_decrease)
        last_update_time = now

def get_ev_state():
    apply_standby_drain()
    needed_soc = max(0, TARGET_SOC - current_soc)
    demand_kwh = round(needed_soc * BATTERY_CAPACITY_KWH, 2)
    available_kwh = current_soc * BATTERY_CAPACITY_KWH
    estimated_range_km = 0
    if EFFICIENCY_WH_PER_KM > 0:
        estimated_range_km = math.floor(available_kwh * 1000 / EFFICIENCY_WH_PER_KM)
    return round(current_soc, 3), demand_kwh, estimated_range_km

# --- API Endpoints ---
@app.get("/")
async def root():
    return {
        "service": "EV Simulator",
        "ev_id": EV_ID,
        "version": "1.0.0"
    }

@app.get("/health")
async def health_check():
    soc, demand, range_km = get_ev_state()
    return {
        "status": "healthy",
        "ev_id": EV_ID,
        "soc_percent": round(soc * 100, 1),
        "range_km": range_km,
        "location": current_location,
        "timestamp": get_slst_time().isoformat()
    }

@app.get("/stats")
async def get_stats():
    soc, demand, range_km = get_ev_state()
    avg_efficiency = 0
    if total_distance_driven_km > 0 and total_energy_received_kwh > 0:
        avg_efficiency = (total_energy_received_kwh * 1000) / total_distance_driven_km
    
    return {
        "ev_id": EV_ID,
        "battery_capacity_kwh": BATTERY_CAPACITY_KWH,
        "current_soc_percent": round(soc * 100, 1),
        "current_range_km": range_km,
        "current_demand_kwh": demand,
        "total_distance_driven_km": round(total_distance_driven_km, 2),
        "total_energy_received_kwh": round(total_energy_received_kwh, 2),
        "total_charges": total_charges_count,
        "average_efficiency_wh_per_km": round(avg_efficiency, 1) if avg_efficiency > 0 else EFFICIENCY_WH_PER_KM,
        "rated_efficiency_wh_per_km": EFFICIENCY_WH_PER_KM,
        "location": current_location,
        "slst_time": get_slst_time().strftime("%Y-%m-%d %H:%M:%S")
    }

@app.get("/get-status", response_model=EVStatus)
async def get_status():
    soc, demand, range_km = get_ev_state()
    
    status = EVStatus(
        id=EV_ID,
        demandKwh=demand,
        socLevel=soc,
        estimatedRangeKm=range_km,
        location=current_location,
        batteryCapacityKwh=BATTERY_CAPACITY_KWH,
        efficiencyWhPerKm=EFFICIENCY_WH_PER_KM,
        timestamp=get_slst_time().isoformat()
    )
    
    logger.info(f"Status: SoC={soc*100:.1f}%, Range={range_km}km, Demand={demand:.1f}kWh @ {current_location}")
    
    return status

@app.post("/drive")
async def simulate_drive(request: DriveRequest):
    global current_soc, last_update_time, current_location, total_distance_driven_km
    
    distance_km = request.distance_km
    actual_efficiency = EFFICIENCY_WH_PER_KM * random.uniform(0.9, 1.15)
    energy_needed_kwh = (distance_km * actual_efficiency) / 1000.0
    available_kwh = current_soc * BATTERY_CAPACITY_KWH
    
    if energy_needed_kwh > available_kwh * 0.95:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient charge. Need {energy_needed_kwh:.2f}kWh, have {available_kwh:.2f}kWh"
        )
    
    soc_decrease = energy_needed_kwh / BATTERY_CAPACITY_KWH
    current_soc = max(0.0, current_soc - soc_decrease)
    last_update_time = time.time()
    total_distance_driven_km += distance_km
    
    if request.destination:
        current_location = request.destination
    
    soc_now, demand_now, range_now = get_ev_state()
    
    logger.info(f"Drove {distance_km:.1f}km to {current_location}. "
                f"Used {energy_needed_kwh:.2f}kWh. SoC: {soc_now*100:.1f}%, Range: {range_now}km")
    
    return {
        "status": "drive_completed",
        "ev_id": EV_ID,
        "distance_km": round(distance_km, 2),
        "energy_consumed_kwh": round(energy_needed_kwh, 2),
        "new_soc": soc_now,
        #"new_range_km": range_now,
        "location": current_location
    }

@app.post("/receive_charge")
async def receive_charge(request: ChargeRequest):
    global current_soc, last_update_time, total_energy_received_kwh, total_charges_count
    
    amount_kwh = request.amount_kwh
    current_kwh = current_soc * BATTERY_CAPACITY_KWH
    available_space = BATTERY_CAPACITY_KWH - current_kwh
    
    if amount_kwh > available_space * 1.1:
        logger.warning(f"Charge {amount_kwh:.2f}kWh exceeds space {available_space:.2f}kWh")
    
    charging_efficiency = random.uniform(0.88, 0.95)
    effective_kwh = amount_kwh * charging_efficiency
    soc_increase = effective_kwh / BATTERY_CAPACITY_KWH
    current_soc = min(1.0, current_soc + soc_increase)
    last_update_time = time.time()
    
    total_energy_received_kwh += amount_kwh
    total_charges_count += 1
    
    soc_now, demand_now, range_now = get_ev_state()
    
    logger.info(f"Charged: {amount_kwh:.2f}kWh from {request.prosumer_id} "
                f"(Trade: {request.trade_id}). Eff: {charging_efficiency*100:.1f}%. "
                f"New SoC: {soc_now*100:.1f}%, Range: {range_now}km")
    
    return {
        "status": "charge_received",
        "ev_id": EV_ID,
        "trade_id": request.trade_id,
        "prosumer_id": request.prosumer_id,
        "amount_received_kwh": amount_kwh,
        "effective_kwh": round(effective_kwh, 2),
        "charging_efficiency": round(charging_efficiency, 3),
        "new_soc": soc_now,
        "new_range_km": range_now,
        "remaining_demand_kwh": demand_now
    }

@app.post("/set-location")
async def set_location(request: SetLocationRequest):
    global current_location
    current_location = request.location
    logger.info(f"Location updated to: {current_location}")
    return {
        "status": "location_updated",
        "ev_id": EV_ID,
        "location": current_location
    }

@app.post("/reset")
async def reset_simulator():
    global current_soc, current_location, last_update_time
    global total_distance_driven_km, total_energy_received_kwh, total_charges_count
    
    current_soc = max(0.05, min(1.0, random.uniform(0.2, 0.6)))
    current_location = LOCATION
    last_update_time = time.time()
    total_distance_driven_km = 0.0
    total_energy_received_kwh = 0.0
    total_charges_count = 0
    
    logger.warning(f"Reset. New SoC: {current_soc*100:.1f}%")
    return {
        "status": "reset_complete",
        "ev_id": EV_ID,
        "new_soc": round(current_soc, 3),
        "location": current_location
    }

if __name__ == "__main__":
    soc_pct = current_soc * 100
    _, _, range_km = get_ev_state()
    
    logger.info(f"🚗 EV Simulator Started: {EV_ID}")
    logger.info(f"   Battery: {BATTERY_CAPACITY_KWH}kWh @ {soc_pct:.1f}% SoC")
    logger.info(f"   Range: {range_km}km")
    logger.info(f"   Efficiency: {EFFICIENCY_WH_PER_KM}Wh/km")
    logger.info(f"   Location: {current_location}")
    logger.info(f"   Server: http://0.0.0.0:8001")
    
    uvicorn.run(app, host="0.0.0.0", port=8001, log_level="warning")