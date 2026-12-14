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
from typing import Dict

# --- Logging Setup ---
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%H:%M:%S'
)
logger = logging.getLogger(__name__)

app = FastAPI(title="Prosumer Simulator", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Configuration ---
METER_ID = os.getenv("METER_ID", "prosumer-001")
BESS_CAPACITY_KWH = float(os.getenv("BESS_CAPACITY_KWH", "50.0"))
MAX_SOLAR_KW = float(os.getenv("MAX_SOLAR_KW", "10.0"))
STATION_TYPE = os.getenv("STATION_TYPE", "AC")
STATION_SPEED_KW = float(os.getenv("STATION_SPEED_KW", "22"))
TOTAL_SLOTS = int(os.getenv("TOTAL_SLOTS", "2"))
BASE_PRICE_LKR = float(os.getenv("BASE_PRICE_LKR", "35.00"))
MIN_BESS_SOC = float(os.getenv("MIN_BESS_SOC", "0.20"))
MAX_CHARGE_RATE_KW = float(os.getenv("MAX_CHARGE_RATE_KW", "5.0"))
MAX_DISCHARGE_RATE_KW = float(os.getenv("MAX_DISCHARGE_RATE_KW", "5.0"))
SLST_OFFSET_HOURS = 5.5

# --- State Variables ---
current_bess_kwh = BESS_CAPACITY_KWH * float(os.getenv("INITIAL_SOC", "0.7"))
slot_occupied_until: Dict[int, float] = {}
last_sim_update_time = time.time()
total_surplus_generated = 0.0
total_trades_count = 0

# --- Pydantic Models ---
class TradeNotification(BaseModel):
    amount_kwh: float = Field(..., gt=0)
    trade_id: str = Field(default="")

class ChargeStartRequest(BaseModel):
    charge_duration_minutes: int = Field(default=60, ge=5, le=480)
    ev_id: str = Field(default="")

class MeterReading(BaseModel):
    id: str
    surplusKwh: float
    bessAvailable: float
    socLevel: float
    stationType: str
    stationSpeedKw: float
    stationSlotsAvailable: int
    offeredPriceLkr: float
    bessCapacityKwh: float
    timestamp: str

# --- Utility Functions ---
def get_slst_time():
    utc_now = datetime.datetime.utcnow()
    slst_offset = datetime.timedelta(hours=SLST_OFFSET_HOURS)
    return utc_now + slst_offset

def get_simulated_solar_kw():
    now = get_slst_time()
    hour = now.hour + now.minute / 60.0
    
    if 6 <= hour < 18:
        radians = ((hour - 6) / 12.0) * math.pi
        base_output = MAX_SOLAR_KW * math.sin(radians)
        variation = 1 + random.uniform(-0.15, 0.10)
        return max(0, base_output * variation)
    else:
        return 0.0

def get_available_slots(update_state=True):
    global slot_occupied_until
    now = time.time()
    
    if update_state:
        expired_slots = [idx for idx, end_time in slot_occupied_until.items() if now >= end_time]
        for idx in expired_slots:
            del slot_occupied_until[idx]
            logger.info(f"Slot {idx} freed (charging session ended)")
    
    return TOTAL_SLOTS - len(slot_occupied_until)

def calculate_dynamic_price(soc_level: float) -> float:
    price = BASE_PRICE_LKR
    
    if soc_level < 0.3:
        price *= 1.20
    elif soc_level < 0.5:
        price *= 1.10
    elif soc_level > 0.8:
        price *= 0.90
    elif soc_level > 0.9:
        price *= 0.85
    
    now = get_slst_time()
    hour = now.hour + now.minute / 60.0
    
    if 18.5 <= hour <= 22.5:
        price *= 1.15
    elif hour >= 22.5 or hour <= 5.5:
        price *= 0.90
    
    return round(price, 2)

def simulate_energy_flow():
    global current_bess_kwh, last_sim_update_time, total_surplus_generated

    now = time.time()
    time_delta_seconds = now - last_sim_update_time
    time_delta_seconds = min(max(time_delta_seconds, 0.1), 600)
    time_delta_hours = time_delta_seconds / 3600.0
    last_sim_update_time = now

    solar_kw = get_simulated_solar_kw()
    base_load_kw = random.uniform(0.5, 2.5)
    slots_in_use = TOTAL_SLOTS - get_available_slots(update_state=False)
    charging_load_kw = slots_in_use * STATION_SPEED_KW
    
    net_power_kw = solar_kw - base_load_kw - charging_load_kw
    min_bess_kwh = BESS_CAPACITY_KWH * MIN_BESS_SOC
    surplus_kwh_interval = 0.0

    if net_power_kw > 0:
        energy_generated_kwh = net_power_kw * time_delta_hours
        space_in_bess = BESS_CAPACITY_KWH - current_bess_kwh
        max_charge = min(MAX_CHARGE_RATE_KW * time_delta_hours, space_in_bess)
        charge_kwh = min(energy_generated_kwh, max_charge)
        current_bess_kwh += charge_kwh
        surplus_kwh_interval = max(0, energy_generated_kwh - charge_kwh)
        total_surplus_generated += surplus_kwh_interval
    else:
        energy_needed_kwh = abs(net_power_kw * time_delta_hours)
        discharge_available = current_bess_kwh - min_bess_kwh
        max_discharge = min(MAX_DISCHARGE_RATE_KW * time_delta_hours, discharge_available)
        discharge_kwh = min(energy_needed_kwh, max_discharge)
        current_bess_kwh -= discharge_kwh

    current_bess_kwh = max(min_bess_kwh, min(BESS_CAPACITY_KWH, current_bess_kwh))
    soc_level = round(current_bess_kwh / BESS_CAPACITY_KWH, 3) if BESS_CAPACITY_KWH > 0 else 0
    offered_price = calculate_dynamic_price(soc_level)
    
    return (
        round(surplus_kwh_interval, 3),
        round(current_bess_kwh, 2),
        soc_level,
        offered_price
    )

# --- API Endpoints ---
@app.get("/")
async def root():
    return {
        "service": "Prosumer Simulator",
        "meter_id": METER_ID,
        "version": "1.0.0"
    }

@app.get("/health")
async def health_check():
    soc = current_bess_kwh / BESS_CAPACITY_KWH if BESS_CAPACITY_KWH > 0 else 0
    return {
        "status": "healthy",
        "meter_id": METER_ID,
        "bess_soc": round(soc * 100, 1),
        "slots_available": get_available_slots(update_state=False),
        "timestamp": get_slst_time().isoformat()
    }

@app.get("/stats")
async def get_stats():
    soc = current_bess_kwh / BESS_CAPACITY_KWH if BESS_CAPACITY_KWH > 0 else 0
    return {
        "meter_id": METER_ID,
        "bess_capacity_kwh": BESS_CAPACITY_KWH,
        "current_bess_kwh": round(current_bess_kwh, 2),
        "soc_percent": round(soc * 100, 1),
        "total_surplus_generated": round(total_surplus_generated, 2),
        "total_trades": total_trades_count,
        "slots_occupied": len(slot_occupied_until),
        "slots_total": TOTAL_SLOTS,
        "current_solar_kw": round(get_simulated_solar_kw(), 2),
        "slst_time": get_slst_time().strftime("%Y-%m-%d %H:%M:%S")
    }

@app.get("/get-reading", response_model=MeterReading)
async def get_reading():
    surplus_interval, current_bess, soc, offered_price = simulate_energy_flow()
    slots_now = get_available_slots()
    
    reading = MeterReading(
        id=METER_ID,
        surplusKwh=surplus_interval,
        bessAvailable=current_bess,
        socLevel=soc,
        stationType=STATION_TYPE,
        stationSpeedKw=STATION_SPEED_KW,
        stationSlotsAvailable=slots_now,
        offeredPriceLkr=offered_price,
        bessCapacityKwh=BESS_CAPACITY_KWH,
        timestamp=get_slst_time().isoformat()
    )
    
    logger.info(f"Reading: SoC={soc*100:.1f}%, Surplus={surplus_interval:.2f}kWh, "
                f"Price=Rs.{offered_price}, Slots={slots_now}/{TOTAL_SLOTS}")
    
    return reading

@app.post("/simulate-charge-start")
async def simulate_charge_start(request: ChargeStartRequest):
    global slot_occupied_until
    
    slots_available = get_available_slots()
    if slots_available <= 0:
        raise HTTPException(status_code=409, detail="No charging slots available")
    
    occupied_indices = set(slot_occupied_until.keys())
    first_available = next((i for i in range(TOTAL_SLOTS) if i not in occupied_indices), None)
    
    if first_available is None:
        raise HTTPException(status_code=500, detail="Internal error")
    
    now = time.time()
    end_time = now + request.charge_duration_minutes * 60
    slot_occupied_until[first_available] = end_time
    
    end_time_str = datetime.datetime.fromtimestamp(end_time).strftime('%H:%M:%S')
    logger.info(f"Slot {first_available} occupied by {request.ev_id} "
                f"until {end_time_str} ({request.charge_duration_minutes} min)")
    
    return {
        "status": "charging_started",
        "meter_id": METER_ID,
        "slot_index": first_available,
        "ev_id": request.ev_id,
        "duration_minutes": request.charge_duration_minutes,
        "occupied_until": end_time_str,
        "station_speed_kw": STATION_SPEED_KW
    }

@app.post("/notify_trade")
async def notify_trade(notification: TradeNotification):
    global current_bess_kwh, total_trades_count
    
    amount_kwh = notification.amount_kwh
    min_bess_kwh = BESS_CAPACITY_KWH * MIN_BESS_SOC
    available_from_bess = max(0, current_bess_kwh - min_bess_kwh)
    actual_discharge = min(amount_kwh, available_from_bess)
    
    current_bess_kwh -= actual_discharge
    current_bess_kwh = max(min_bess_kwh, current_bess_kwh)
    
    total_trades_count += 1
    soc_now = current_bess_kwh / BESS_CAPACITY_KWH if BESS_CAPACITY_KWH > 0 else 0
    
    logger.info(f"Trade: {amount_kwh:.2f}kWh sold (ID: {notification.trade_id}). "
                f"BESS discharged: {actual_discharge:.2f}kWh. New SoC: {soc_now*100:.1f}%")
    
    return {
        "status": "trade_acknowledged",
        "meter_id": METER_ID,
        "trade_id": notification.trade_id,
        "amount_sold_kwh": amount_kwh,
        "bess_discharged_kwh": round(actual_discharge, 2),
        "new_bess_kwh": round(current_bess_kwh, 2),
        "new_soc": round(soc_now, 3)
    }

@app.post("/reset")
async def reset_simulator():
    global current_bess_kwh, slot_occupied_until, last_sim_update_time
    global total_surplus_generated, total_trades_count
    
    current_bess_kwh = BESS_CAPACITY_KWH * 0.7
    slot_occupied_until = {}
    last_sim_update_time = time.time()
    total_surplus_generated = 0.0
    total_trades_count = 0
    
    logger.warning("Simulator reset")
    return {"status": "reset_complete", "initial_soc": 0.7}

if __name__ == "__main__":
    logger.info(f"🔋 Starting Prosumer Simulator: {METER_ID}")
    logger.info(f"   BESS: {BESS_CAPACITY_KWH}kWh @ {(current_bess_kwh/BESS_CAPACITY_KWH)*100:.0f}% SoC")
    logger.info(f"   Solar: {MAX_SOLAR_KW}kW peak")
    logger.info(f"   Station: {STATION_TYPE} @ {STATION_SPEED_KW}kW, {TOTAL_SLOTS} slot(s)")
    logger.info(f"   Server: http://0.0.0.0:8000")
    
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning")