import os
os.environ["TF_ENABLE_ONEDNN_OPTS"] = "0"

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import random
import datetime
import math
import time
import numpy as np
from collections import deque
from typing import Dict, Optional
import warnings
import logging
from dotenv import load_dotenv
import sys

# AI/ML imports
try:
    from tensorflow.keras.models import load_model
    from tensorflow.keras.optimizers import Adam
    import joblib
    AI_AVAILABLE = True
except ImportError:
    AI_AVAILABLE = False
    print("⚠️  TensorFlow not available. Using simple simulation mode.")

# InfluxDB imports (optional)
try:
    from influxdb_client import InfluxDBClient, Point
    from influxdb_client.client.write_api import SYNCHRONOUS
    import pytz
    INFLUXDB_AVAILABLE = True
except ImportError:
    INFLUXDB_AVAILABLE = False
    print("ℹ️  InfluxDB client not available. Using simulated data.")

warnings.filterwarnings("ignore")
load_dotenv()

# Logging setup
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%H:%M:%S',
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler('prosumer_ai.log')
    ]
)
logger = logging.getLogger(__name__)

app = FastAPI(title="AI-Enhanced Prosumer Simulator", version="2.1.0-Realtime")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ==================== CONFIGURATION ====================
class Config:
    # Prosumer Settings
    METER_ID = os.getenv("METER_ID", "prosumer-001")
    BESS_CAPACITY_KWH = float(os.getenv("BESS_CAPACITY_KWH", "50.0"))
    MAX_SOLAR_KW = float(os.getenv("MAX_SOLAR_KW", "10.0"))
    STATION_TYPE = os.getenv("STATION_TYPE", "AC")
    STATION_SPEED_KW = float(os.getenv("STATION_SPEED_KW", "22"))
    TOTAL_SLOTS = int(os.getenv("TOTAL_SLOTS", "2"))
    BASE_PRICE_LKR = float(os.getenv("BASE_PRICE_LKR", "35.00"))
    MIN_BESS_SOC = float(os.getenv("MIN_BESS_SOC", "0.20"))
    INITIAL_SOC = float(os.getenv("INITIAL_SOC", "0.7"))
    
    # AI Settings
    USE_AI_FORECASTING = os.getenv("USE_AI_FORECASTING", "true").lower() == "true" and AI_AVAILABLE
    MODEL_DIR = os.getenv("MODEL_DIR", "./models")
    SIMULATION_MODE = os.getenv("SIMULATION_MODE", "hybrid")  # simple, ai, hybrid
    
    # InfluxDB Settings (NOW SPLIT INTO TWO BUCKETS)
    USE_INFLUXDB = os.getenv("USE_INFLUXDB", "false").lower() == "true" and INFLUXDB_AVAILABLE
    INFLUXDB_URL = os.getenv("INFLUXDB_URL", "http://3.83.133.245:8086/")
    INFLUXDB_TOKEN = os.getenv("INFLUXDB_TOKEN", "")
    INFLUXDB_ORG = os.getenv("INFLUXDB_ORG", "University of Jaffna")
    
    INFLUXDB_BUCKET_CONS = os.getenv("INFLUXDB_BUCKET_CONS", "G1HL02")
    INFLUXDB_MEASUREMENT_CONS = os.getenv("INFLUXDB_MEASUREMENT_CONS", "Device_G1HL02")
    
    INFLUXDB_BUCKET_SOLAR = os.getenv("INFLUXDB_BUCKET_SOLAR", "IoT_ITM")
    INFLUXDB_MEASUREMENT_SOLAR = os.getenv("INFLUXDB_MEASUREMENT_SOLAR", "IoT_ITM")
    
    # BESS Parameters
    MAX_CHARGE_RATE_KW = float(os.getenv("MAX_CHARGE_RATE_KW", "5.0"))
    MAX_DISCHARGE_RATE_KW = float(os.getenv("MAX_DISCHARGE_RATE_KW", "5.0"))
    BESS_DEGRADATION_RATE = float(os.getenv("BESS_DEGRADATION_RATE", "0.0005"))
    
    # Time
    TIMEZONE = pytz.timezone("Asia/Colombo") if INFLUXDB_AVAILABLE else None
    SLST_OFFSET_HOURS = 5.5
    
    # Model feature lists
    FIELDS_POWER = [
        'current_Cons', 'humidity_dht', 'pf_Cons', 
        'power_Cons', 'temperature_dht', 'voltage_Cons'
    ]
    FIELDS_SOLAR = ['temperature', 'value'] # 'value' is irradiance

config = Config()

# ==================== STATE MANAGEMENT ====================
class ProsumerState:
    def __init__(self):
        self.current_bess_kwh = config.BESS_CAPACITY_KWH * config.INITIAL_SOC
        self.bess_capacity_usable = config.BESS_CAPACITY_KWH
        self.slot_occupied_until: Dict[int, float] = {}
        self.last_sim_update_time = time.time()
        self.last_day = datetime.date.today()
        
        # AI History buffers
        self.history_irradiance = deque(maxlen=30)
        
        # Feature histories for LSTM
        self.history_power_features = {f: deque(maxlen=60) for f in config.FIELDS_POWER}
        
        self.history_irradiance_features = {f: deque(maxlen=30)
            for f in ['temperature','time_sin','time_cos',
                      'doy_sin','doy_cos','temp_lag1','irr_lag1']}
        
        # Statistics
        self.total_energy_generated = 0.0
        self.total_energy_sold = 0.0
        self.total_revenue = 0.0
        self.forecast_count = 0
        self.forecast_errors = deque(maxlen=100)

state = ProsumerState()

# ==================== AI MODEL LOADER ====================
class AIForecaster:
    def __init__(self):
        self.irradiance_model = None
        self.power_model = None
        self.x_scaler = None
        self.y_scaler = None
        self.initialized = False
        
        if config.USE_AI_FORECASTING:
            self._load_models()
    
    def _load_models(self):
        try:
            model_path_irr = os.path.join(config.MODEL_DIR, "lstm_irradiance_model.h5")
            model_path_power = os.path.join(config.MODEL_DIR, "power_forecast_lstm.h5")
            scaler_x = os.path.join(config.MODEL_DIR, "x_scaler.pkl")
            scaler_y = os.path.join(config.MODEL_DIR, "y_scaler.pkl")
            
            if not all(os.path.exists(p) for p in [model_path_irr, model_path_power, scaler_x, scaler_y]):
                logger.warning("⚠️  AI model files not found. Using simple simulation.")
                logger.info(f"Expected models in: {config.MODEL_DIR}")
                return
            
            self.irradiance_model = load_model(model_path_irr, compile=False)
            self.power_model = load_model(model_path_power, compile=False)
            self.power_model.compile(optimizer=Adam(learning_rate=1e-5), loss='mse')
            self.x_scaler = joblib.load(scaler_x)
            self.y_scaler = joblib.load(scaler_y)
            self.initialized = True
            
            logger.info("✅ AI models loaded successfully")
            
        except Exception as e:
            logger.error(f"⚠️  Failed to load AI models: {e}")
            self.initialized = False
    
    def forecast_irradiance(self):
        """Forecast next-step solar irradiance using LSTM."""
        if not self.initialized or len(state.history_irradiance_features['temperature']) < 30:
            return None
        
        try:
            # Build sequence (30 timesteps x 7 features)
            sequence = []
            for i in range(30):
                step = [
                    state.history_irradiance_features['temperature'][i] or 25.0,
                    state.history_irradiance_features['time_sin'][i],
                    state.history_irradiance_features['time_cos'][i],
                    state.history_irradiance_features['doy_sin'][i],
                    state.history_irradiance_features['doy_cos'][i],
                    state.history_irradiance_features['temp_lag1'][i] or 25.0,
                    state.history_irradiance_features['irr_lag1'][i] or 0.0,
                ]
                sequence.append(step)
            
            irr_seq = np.array(sequence, dtype=float).reshape(1, 30, 7)
            irr_seq = np.nan_to_num(irr_seq)
            
            # Predict
            irr_scaled = self.irradiance_model.predict(irr_seq, verbose=0)
            forecast_irr = float(self.y_scaler.inverse_transform(irr_scaled)[0][0])
            
            # Physical constraints
            now = get_slst_time()
            hour = now.hour
            if hour < 6 or hour > 18:
                forecast_irr = 0.0
            
            forecast_irr = np.clip(forecast_irr, 0, 1200)  # W/m²
            
            # Blend with recent actual
            if len(state.history_irradiance) > 0:
                recent_irr = state.history_irradiance[-1] if isinstance(state.history_irradiance[-1], (int, float)) else 0
                forecast_irr = 0.7 * recent_irr + 0.3 * forecast_irr
            
            return forecast_irr
            
        except Exception as e:
            logger.error(f"Irradiance forecast error: {e}")
            return None
    
    def forecast_load(self):
        """Forecast next-step power consumption using LSTM."""
        if not self.initialized or len(state.history_power_features['power_Cons']) < 60:
            return None
        
        try:
            # Build sequence (60 timesteps x 6 features)
            sequence = []
            for i in range(60):
                step = [
                    state.history_power_features['current_Cons'][i] or 0.0,
                    state.history_power_features['humidity_dht'][i] or 60.0,
                    state.history_power_features['pf_Cons'][i] or 0.95,
                    state.history_power_features['power_Cons'][i] or 0.0,
                    state.history_power_features['temperature_dht'][i] or 25.0,
                    state.history_power_features['voltage_Cons'][i] or 230.0,
                ]
                sequence.append(step)
            
            power_seq = np.array(sequence, dtype=float).reshape(1, 60, 6)
            power_seq = np.nan_to_num(power_seq)
            
            # Predict
            forecast_power = float(self.power_model.predict(power_seq, verbose=0)[0][0])
            
            # Blend with recent actual
            if len(state.history_power_features['power_Cons']) > 0:
                recent_power = state.history_power_features['power_Cons'][-1] or 0
                forecast_power = 0.7 * recent_power + 0.3 * forecast_power
            
            forecast_power = max(0.0, forecast_power)
            
            return forecast_power / 1000.0  # Convert W to kW
            
        except Exception as e:
            logger.error(f"Load forecast error: {e}")
            return None

forecaster = AIForecaster()

# ==================== INFLUXDB DATA FETCHER ====================
class InfluxDataFetcher:
    def __init__(self):
        self.client = None
        if config.USE_INFLUXDB and config.INFLUXDB_TOKEN:
            self._connect()
    
    def _connect(self):
        try:
            self.client = InfluxDBClient(
                url=config.INFLUXDB_URL,
                token=config.INFLUXDB_TOKEN,
                org=config.INFLUXDB_ORG
            )
            # Check connection
            health = self.client.health()
            if health.status == "pass":
                logger.info("✅ Connected to InfluxDB")
            else:
                logger.warning(f"⚠️  InfluxDB health check failed: {health.message}")
                self.client = None
        except Exception as e:
            logger.warning(f"⚠️  InfluxDB connection failed: {e}")
            self.client = None
    
    def fetch_latest(self):
        """Fetch latest sensor data from InfluxDB from BOTH buckets."""
        if not self.client:
            return None
        
        try:
            query_api = self.client.query_api()
            data = {}
            timestamp = None

            def qfield(b, m, f):
                return f'''from(bucket:"{b}") |> range(start:-5m)
                    |> filter(fn:(r)=>r["_measurement"]=="{m}")
                    |> filter(fn:(r)=>r["_field"]=="{f}") |> last()'''

            # 1. Fetch Consumer data from G1HL02
            for f in config.FIELDS_POWER:
                try:
                    tables = query_api.query(qfield(
                        config.INFLUXDB_BUCKET_CONS, 
                        config.INFLUXDB_MEASUREMENT_CONS, 
                        f
                    ))
                    for t in tables:
                        for r in t.records:
                            data[f] = float(r.get_value())
                            if not timestamp: timestamp = r.get_time()
                except Exception:
                    data[f] = None
            
            # 2. Fetch Solar data from IoT_ITM
            for f in config.FIELDS_SOLAR:
                try:
                    tables = query_api.query(qfield(
                        config.INFLUXDB_BUCKET_SOLAR, 
                        config.INFLUXDB_MEASUREMENT_SOLAR, 
                        f
                    ))
                    for t in tables:
                        for r in t.records:
                            val = float(r.get_value())
                            if f == "value": 
                                data['irradiance'] = val
                            else: 
                                data[f] = val # 'temperature'
                            if not timestamp: timestamp = r.get_time()
                except Exception:
                    data[f] = None

            
            if not data or not timestamp:
                logger.warning("InfluxDB fetch: No data returned")
                return None

            data['timestamp'] = timestamp.astimezone(config.TIMEZONE)
            logger.debug(f"InfluxDB data: {data}")
            return data
            
        except Exception as e:
            logger.error(f"InfluxDB fetch error: {e}")
            return None

influx_fetcher = InfluxDataFetcher()

# ==================== SIMULATION FUNCTIONS ====================
def get_slst_time():
    """Get current time in SLST (UTC+5:30)"""
    if config.TIMEZONE:
        return datetime.datetime.now(config.TIMEZONE)
    utc_now = datetime.datetime.utcnow()
    return utc_now + datetime.timedelta(hours=config.SLST_OFFSET_HOURS)

def update_feature_histories(data_source: dict):
    """Update history buffers for AI models from a data dictionary."""
    now = get_slst_time()
    
    # === Power Features (for Load Forecast) ===
    # Use 'temperature_dht' from consumer bucket
    temp_dht = data_source.get('temperature_dht') or 25.0
    
    for f in config.FIELDS_POWER:
        state.history_power_features[f].append(data_source.get(f))

    # === Irradiance Features (for Solar Forecast) ===
    # Use 'temperature' from solar bucket
    temp_solar = data_source.get('temperature') or 25.0
    irr = data_source.get('irradiance') or 0.0

    state.history_irradiance_features['temperature'].append(temp_solar)
    state.history_irradiance_features['time_sin'].append(np.sin(now.hour * 2 * np.pi / 24))
    state.history_irradiance_features['time_cos'].append(np.cos(now.hour * 2 * np.pi / 24))
    state.history_irradiance_features['doy_sin'].append(np.sin(now.timetuple().tm_yday * 2 * np.pi / 365))
    state.history_irradiance_features['doy_cos'].append(np.cos(now.timetuple().tm_yday * 2 * np.pi / 365))
    
    # Lag features
    temp_lag = state.history_irradiance_features['temperature'][-2] if len(state.history_irradiance_features['temperature']) > 1 else temp_solar
    irr_lag = state.history_irradiance[-1] if len(state.history_irradiance) > 0 else 0
    state.history_irradiance_features['temp_lag1'].append(temp_lag)
    state.history_irradiance_features['irr_lag1'].append(irr_lag)
    
    # Store irradiance history
    state.history_irradiance.append(irr)

def get_simulated_solar_irradiance():
    """Simple sine wave simulation for solar irradiance (W/m²)."""
    now = get_slst_time()
    hour = now.hour + now.minute / 60.0
    
    if 6 <= hour < 18:
        radians = ((hour - 6) / 12.0) * math.pi
        base_irradiance = 1000 * math.sin(radians)
        variation = 1 + random.uniform(-0.15, 0.10)
        return max(0, base_irradiance * variation)
    else:
        return 0.0

def calculate_pv_power(irradiance_wm2, temperature_c=25.0):
    """Calculate PV power output with temperature coefficient."""
    if irradiance_wm2 <= 0:
        return 0.0
    
    base_power = config.MAX_SOLAR_KW * (irradiance_wm2 / 1000.0)
    temp_factor = 1 - 0.004 * (temperature_c - 25) # 0.4%/C coefficient
    actual_power = base_power * temp_factor
    
    return float(np.clip(actual_power, 0, config.MAX_SOLAR_KW))

def simulate_base_load():
    """Simulate household base load (kW)."""
    hour = get_slst_time().hour
    
    if 6 <= hour < 9:
        return random.uniform(1.5, 3.0)
    elif 18 <= hour < 22:
        return random.uniform(2.0, 3.5)
    else:
        return random.uniform(0.5, 1.5)

def get_current_inputs():
    """Get solar and load, prioritizing REAL data from InfluxDB."""
    
    # --- 1. Try to fetch REAL data ---
    if config.USE_INFLUXDB:
        sensor_data = influx_fetcher.fetch_latest()
        if sensor_data:
            irradiance_wm2 = sensor_data.get('irradiance', 0) or 0
            temperature_c = sensor_data.get('temperature', 25.0) or 25.0
            load_watts = sensor_data.get('power_Cons', 500) or 500 # Default 500W if missing
            
            solar_kw = calculate_pv_power(irradiance_wm2, temperature_c)
            load_kw = load_watts / 1000.0
            
            update_feature_histories(data_source=sensor_data)
            
            return solar_kw, load_kw, "realtime_influx", sensor_data
            
    # --- 2. Fallback to SIMULATION/AI ---
    # (If USE_INFLUXDB is false or fetch failed)
    logger.warning("InfluxDB fetch failed. Falling back to simulation/AI.")
    
    sim_data = {}
    
    # Use AI forecast if available, else simple sim
    if config.SIMULATION_MODE in ['ai', 'hybrid'] and forecaster.initialized:
        forecast_irr = forecaster.forecast_irradiance()
        if forecast_irr is not None:
            if config.SIMULATION_MODE == 'hybrid':
                sim_irr = get_simulated_solar_irradiance()
                final_irr = 0.6 * forecast_irr + 0.4 * sim_irr
            else:
                final_irr = forecast_irr
        else:
            final_irr = get_simulated_solar_irradiance()
    else:
        final_irr = get_simulated_solar_irradiance()
        
    sim_data['irradiance'] = final_irr
    sim_data['temperature'] = 25.0 # Assume 25C for simulation
    solar_kw = calculate_pv_power(final_irr, 25.0)

    # Use AI forecast if available, else simple sim
    if config.SIMULATION_MODE in ['ai', 'hybrid'] and forecaster.initialized:
        forecast_load_kw = forecaster.forecast_load()
        if forecast_load_kw is not None:
            if config.SIMULATION_MODE == 'hybrid':
                sim_load_kw = simulate_base_load()
                final_load_kw = 0.6 * forecast_load_kw + 0.4 * sim_load_kw
            else:
                final_load_kw = forecast_load_kw
        else:
            final_load_kw = simulate_base_load()
    else:
        final_load_kw = simulate_base_load()
    
    sim_data['power_Cons'] = final_load_kw * 1000.0
    load_kw = final_load_kw
    
    update_feature_histories(data_source=sim_data)
    
    return solar_kw, load_kw, f"fallback_{config.SIMULATION_MODE}", sim_data


def degrade_bess():
    """Apply daily BESS degradation."""
    today = datetime.date.today()
    if today != state.last_day:
        state.bess_capacity_usable *= (1 - config.BESS_DEGRADATION_RATE)
        state.current_bess_kwh = min(state.current_bess_kwh, state.bess_capacity_usable)
        state.last_day = today
        logger.info(f"📉 BESS degraded. New capacity: {state.bess_capacity_usable:.2f} kWh")

def get_available_slots(update_state=True):
    """Get available charging slots."""
    now = time.time()
    if update_state:
        expired = [idx for idx, end_time in state.slot_occupied_until.items() if now >= end_time]
        for idx in expired:
            del state.slot_occupied_until[idx]
            logger.info(f"Slot {idx} freed")
    return config.TOTAL_SLOTS - len(state.slot_occupied_until)

def calculate_dynamic_price(soc_level):
    """Calculate offered price based on SoC and time."""
    price = config.BASE_PRICE_LKR
    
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
    """Main energy simulation with BESS routing."""
    now = time.time()
    time_delta_seconds = now - state.last_sim_update_time
    
    # Avoid huge jumps if server was paused
    time_delta_seconds = min(max(time_delta_seconds, 1), 600) 
    time_delta_hours = time_delta_seconds / 3600.0
    state.last_sim_update_time = now
    
    # --- Get Solar & Load (Real or Simulated) ---
    solar_kw, base_load_kw, mode, sensor_data = get_current_inputs()
    
    state.total_energy_generated += solar_kw * time_delta_hours
    
    # Calculate total loads
    slots_in_use = config.TOTAL_SLOTS - get_available_slots(update_state=False)
    charging_load_kw = slots_in_use * config.STATION_SPEED_KW
    
    total_load_kw = base_load_kw + charging_load_kw
    net_power_kw = solar_kw - total_load_kw
    
    # BESS routing
    min_bess_kwh = state.bess_capacity_usable * config.MIN_BESS_SOC
    surplus_kwh_interval = 0.0
    
    if net_power_kw > 0:  # Excess generation
        energy_generated_kwh = net_power_kw * time_delta_hours
        space_in_bess = state.bess_capacity_usable - state.current_bess_kwh
        max_charge_kwh = min(config.MAX_CHARGE_RATE_KW * time_delta_hours, space_in_bess)
        charge_kwh = min(energy_generated_kwh, max_charge_kwh)
        state.current_bess_kwh += charge_kwh
        surplus_kwh_interval = max(0, energy_generated_kwh - charge_kwh)
    else:  # Net consumption
        energy_needed_kwh = abs(net_power_kw * time_delta_hours)
        discharge_available = state.current_bess_kwh - min_bess_kwh
        max_discharge_kwh = min(config.MAX_DISCHARGE_RATE_KW * time_delta_hours, discharge_available)
        discharge_kwh = min(energy_needed_kwh, max_discharge_kwh)
        state.current_bess_kwh -= discharge_kwh
    
    # Clamp BESS
    state.current_bess_kwh = np.clip(state.current_bess_kwh, min_bess_kwh, state.bess_capacity_usable)
    
    # Calculate outputs
    soc_level = state.current_bess_kwh / state.bess_capacity_usable if state.bess_capacity_usable > 0 else 0
    offered_price = calculate_dynamic_price(soc_level)
    
    return {
        'surplus_kwh': round(surplus_kwh_interval, 3),
        'bess_kwh': round(state.current_bess_kwh, 2),
        'soc': round(soc_level, 3),
        'offered_price': offered_price,
        'solar_kw': round(solar_kw, 2),
        'load_kw': round(total_load_kw, 2),
        'irradiance': round(sensor_data.get('irradiance', 0) or 0, 1),
        'temperature': round(sensor_data.get('temperature', 0) or 0, 1),
        'mode': mode
    }

# ==================== PYDANTIC MODELS ====================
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
    # AI/Sensor metrics
    mode: str = Field(default="simple")
    solarGeneration: Optional[float] = None
    currentLoad: Optional[float] = None
    irradiance: Optional[float] = None
    temperature: Optional[float] = None

class TradeNotification(BaseModel):
    amount_kwh: float = Field(..., gt=0)
    trade_id: str = Field(default="")
    price: Optional[float] = None # Added to track revenue

class ChargeStartRequest(BaseModel):
    charge_duration_minutes: int = Field(default=60, ge=5, le=480)
    ev_id: str = Field(default="")

class SimulatorStats(BaseModel):
    meter_id: str
    mode: str
    ai_available: bool
    influxdb_connected: bool
    bess_capacity_kwh: float
    current_bess_kwh: float
    soc_percent: float
    total_energy_generated: float
    total_energy_sold: float
    total_revenue: float
    bess_health_percent: float
    forecast_count: int
    avg_forecast_error: Optional[float] = None

# ==================== API ENDPOINTS ====================
@app.get("/", tags=["Info"])
async def root():
    return {
        "service": "AI-Enhanced Prosumer Simulator",
        "version": "2.1.0-Realtime",
        "meter_id": config.METER_ID,
        "mode": "realtime_influx" if config.USE_INFLUXDB else f"fallback_{config.SIMULATION_MODE}",
        "ai_enabled": forecaster.initialized,
        "influxdb_enabled": influx_fetcher.client is not None,
    }

@app.get("/health", tags=["Info"])
async def health_check():
    soc = state.current_bess_kwh / state.bess_capacity_usable if state.bess_capacity_usable > 0 else 0
    return {
        "status": "healthy",
        "meter_id": config.METER_ID,
        "bess_soc": round(soc * 100, 1),
        "slots_available": get_available_slots(update_state=False),
        "timestamp": get_slst_time().isoformat(),
        "ai_status": "active" if forecaster.initialized else "inactive",
        "influxdb_status": "connected" if influx_fetcher.client else "disconnected",
        "mode": "realtime_influx" if (config.USE_INFLUXDB and influx_fetcher.client) else f"fallback_{config.SIMULATION_MODE}",
    }

@app.get("/stats", response_model=SimulatorStats, tags=["Info"])
async def get_stats():
    soc = state.current_bess_kwh / state.bess_capacity_usable if state.bess_capacity_usable > 0 else 0
    avg_error = sum(state.forecast_errors) / len(state.forecast_errors) if state.forecast_errors else None
    
    return SimulatorStats(
        meter_id=config.METER_ID,
        mode="realtime_influx" if (config.USE_INFLUXDB and influx_fetcher.client) else f"fallback_{config.SIMULATION_MODE}",
        ai_available=forecaster.initialized,
        influxdb_connected=influx_fetcher.client is not None,
        bess_capacity_kwh=state.bess_capacity_usable,
        current_bess_kwh=round(state.current_bess_kwh, 2),
        soc_percent=round(soc * 100, 1),
        total_energy_generated=round(state.total_energy_generated, 2),
        total_energy_sold=round(state.total_energy_sold, 2),
        total_revenue=round(state.total_revenue, 2),
        bess_health_percent=round((state.bess_capacity_usable / config.BESS_CAPACITY_KWH) * 100, 1),
        forecast_count=state.forecast_count,
        avg_forecast_error=round(avg_error, 2) if avg_error else None
    )

@app.get("/get-reading", response_model=MeterReading, tags=["Prosumer"])
async def get_reading():
    """Get current prosumer meter reading - used by backend scheduler."""
    degrade_bess()
    result = simulate_energy_flow()
    slots_now = get_available_slots()
    
    mode_str = result['mode']
    if forecaster.initialized:
        mode_str += "_AI"
    
    reading = MeterReading(
        id=config.METER_ID,
        surplusKwh=result['surplus_kwh'],
        bessAvailable=result['bess_kwh'],
        socLevel=result['soc'],
        stationType=config.STATION_TYPE,
        stationSpeedKw=config.STATION_SPEED_KW,
        stationSlotsAvailable=slots_now,
        offeredPriceLkr=result['offered_price'],
        bessCapacityKwh=state.bess_capacity_usable,
        timestamp=get_slst_time().isoformat(),
        mode=mode_str,
        solarGeneration=result.get('solar_kw'),
        currentLoad=result.get('load_kw'),
        irradiance=result.get('irradiance'),
        temperature=result.get('temperature')
    )
    
    logger.info(f"📊 Reading [{mode_str}]: SoC={result['soc']*100:.1f}%, "
                f"Solar={result['solar_kw']:.2f}kW, Irr={result['irradiance']:.0f}W/m², "
                f"Load={result['load_kw']:.2f}kW, Price=Rs.{result['offered_price']}")
    
    return reading

@app.post("/simulate-charge-start", tags=["Simulation"])
async def simulate_charge_start(request: ChargeStartRequest):
    """Simulate EV charging session."""
    slots_available = get_available_slots()
    if slots_available <= 0:
        raise HTTPException(status_code=409, detail="No charging slots available")
    
    occupied_indices = set(state.slot_occupied_until.keys())
    first_available = next((i for i in range(config.TOTAL_SLOTS) if i not in occupied_indices), None)
    
    if first_available is None:
        raise HTTPException(status_code=500, detail="Slot allocation error")
    
    now = time.time()
    end_time = now + request.charge_duration_minutes * 60
    state.slot_occupied_until[first_available] = end_time
    
    end_time_str = datetime.datetime.fromtimestamp(end_time).strftime('%H:%M:%S')
    logger.info(f"🔌 Slot {first_available} occupied by {request.ev_id} "
                f"until {end_time_str} ({request.charge_duration_minutes} min)")
    
    return {
        "status": "charging_started",
        "meter_id": config.METER_ID,
        "slot_index": first_available,
        "ev_id": request.ev_id,
        "duration_minutes": request.charge_duration_minutes,
        "occupied_until": end_time_str,
        "station_speed_kw": config.STATION_SPEED_KW
    }

@app.post("/notify_trade", tags=["Blockchain"])
async def notify_trade(notification: TradeNotification):
    """Backend notifies that energy was sold on blockchain."""
    amount_kwh = notification.amount_kwh
    min_bess_kwh = state.bess_capacity_usable * config.MIN_BESS_SOC
    
    available_from_bess = max(0, state.current_bess_kwh - min_bess_kwh)
    actual_discharge = min(amount_kwh, available_from_bess)
    
    state.current_bess_kwh -= actual_discharge
    state.current_bess_kwh = max(min_bess_kwh, state.current_bess_kwh)
    
    state.total_energy_sold += amount_kwh
    
    # Track revenue
    if notification.price:
        state.total_revenue += amount_kwh * notification.price
    
    soc_now = state.current_bess_kwh / state.bess_capacity_usable if state.bess_capacity_usable > 0 else 0
    
    logger.info(f"💰 Trade: {amount_kwh:.2f}kWh sold (ID: {notification.trade_id}). "
                f"BESS discharged: {actual_discharge:.2f}kWh. New SoC: {soc_now*100:.1f}%")
    
    return {
        "status": "trade_acknowledged",
        "meter_id": config.METER_ID,
        "trade_id": notification.trade_id,
        "amount_sold_kwh": amount_kwh,
        "bess_discharged_kwh": round(actual_discharge, 2),
        "new_bess_kwh": round(state.current_bess_kwh, 2),
        "new_soc": round(soc_now, 3)
    }

@app.post("/reset", tags=["Simulation"])
async def reset_simulator():
    """Reset simulator state."""
    global state
    state = ProsumerState()
    logger.warning("🔄 Simulator reset to initial state")
    return {
        "status": "reset_complete",
        "meter_id": config.METER_ID,
        "initial_soc": config.INITIAL_SOC
    }

# ==================== STARTUP ====================
@app.on_event("startup")
async def startup_event():
    logger.info("=" * 70)
    logger.info("🚀 AI-Enhanced Prosumer Simulator Starting...")
    logger.info("=" * 70)
    logger.info(f"   Meter ID: {config.METER_ID}")
    logger.info(f"   BESS: {config.BESS_CAPACITY_KWH}kWh @ {config.INITIAL_SOC*100:.0f}% SoC")
    logger.info(f"   Solar: {config.MAX_SOLAR_KW}kW peak")
    logger.info(f"   Station: {config.STATION_TYPE} @ {config.STATION_SPEED_KW}kW, {config.TOTAL_SLOTS} slot(s)")
    logger.info("=" * 70)
    logger.info(f"   InfluxDB Mode: {'✅ REAL-TIME' if config.USE_INFLUXDB else '❌ SIMULATED'}")
    logger.info(f"   InfluxDB Status: {'✅ Connected' if influx_fetcher.client else '❌ Disabled/Failed'}")
    logger.info(f"   AI Forecasting: {'✅ Enabled' if forecaster.initialized else '❌ Disabled'}")
    logger.info(f"   Fallback Mode: {config.SIMULATION_MODE}")
    logger.info("=" * 70)
    logger.info(f"   Server: http://0.0.0.0:8000")
    logger.info(f"   Docs: http://localhost:8000/docs")
    logger.info("=" * 70)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")

