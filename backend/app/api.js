'use strict';

const express = require('express');
const cors = require('cors');
const { Gateway, Wallets } = require('fabric-network');
const path = require('path');
const fs = require('fs');
const fetch = require('node-fetch');

const app = express();
app.use(cors());
app.use(express.json());

// --- CONFIGURATION ---
const config = {
    PORT: process.env.PORT || 5000,
    CHANNEL_NAME: process.env.CHANNEL_NAME || 'energychannel',
    CHAINCODE_NAME: process.env.CHAINCODE_NAME || 'energycc',
    WALLET_PATH: path.resolve(__dirname,  'wallet'),
    EV_SIMULATORS: (process.env.EV_SIMULATORS || 'http://localhost:8001').split(','),
    PROSUMER_SIMULATORS: (process.env.PROSUMER_SIMULATORS || 'http://localhost:8000').split(','),
    FABLO_TARGET_DIR: path.resolve(__dirname, '..', '..', 'fablo-target'),
};

console.log('[API] Configuration loaded:');
console.log(`  Wallet: ${config.WALLET_PATH}`);
console.log(`  Fablo Target: ${config.FABLO_TARGET_DIR}`);

// --- FABRIC CONNECTION ---
function getOrgConfig(org) {
    const profileDir = path.join(config.FABLO_TARGET_DIR, 'fabric-config', 'connection-profiles');
    const profileMap = {
        'prosumer': 'connection-profile-prosumers.json',
        'consumer': 'connection-profile-evowners.json',
        'regulator': 'connection-profile-regulator.json'
    };
    
    const profileName = profileMap[org];
    if (!profileName) throw new Error(`Unknown organization: ${org}`);
    
    const profilePath = path.join(profileDir, profileName);
    if (!fs.existsSync(profilePath)) {
        throw new Error(`Connection profile not found: ${profilePath}`);
    }
    
    return { profilePath };
}

async function executeTransaction(org, userName, func, isQuery = false, ...args) {
    let gateway;
    const startTime = Date.now();
    
    try {
        const { profilePath } = getOrgConfig(org);
        const ccp = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
        const wallet = await Wallets.newFileSystemWallet(config.WALLET_PATH);
        const identityLabel = `${org}-${userName}`;
        const identity = await wallet.get(identityLabel);
        
        if (!identity) {
            throw new Error(`Identity not found: ${identityLabel}. Run enrollment first.`);
        }

        gateway = new Gateway();
        await gateway.connect(ccp, {
            wallet,
            identity: identityLabel,
            discovery: { enabled: true, asLocalhost: true }
        });
        
        const network = await gateway.getNetwork(config.CHANNEL_NAME);
        const contract = network.getContract(config.CHAINCODE_NAME);

        const displayArgs = args.length > 3 ? 
            `${args.slice(0, 3).join(', ')}, ...` : 
            args.join(', ');
        
        console.log(`[API] ${isQuery ? 'Query' : 'Invoke'} ${func}(${displayArgs}) as ${identityLabel}`);

        const resultBuffer = isQuery
            ? await contract.evaluateTransaction(func, ...args)
            : await contract.submitTransaction(func, ...args);

        const duration = Date.now() - startTime;
        console.log(`[API] ✓ ${func} completed in ${duration}ms`);

        const resultString = resultBuffer.toString();
        if (!resultString) return isQuery ? [] : {};
        
        try {
            return JSON.parse(resultString);
        } catch (e) {
            console.warn(`[API] Non-JSON response from ${func}:`, resultString);
            return resultString;
        }

    } catch (error) {
        const duration = Date.now() - startTime;
        const errorMsg = error.message.includes('message=') 
            ? error.message.split('message=')[1].split(',')[0].trim()
            : error.message;
        
        console.error(`[API] ✗ ${func} failed after ${duration}ms:`, errorMsg);
        throw new Error(errorMsg);
        
    } finally {
        if (gateway) {
            gateway.disconnect();
        }
    }
}

// --- SIMULATOR COMMUNICATION ---
async function notifySimulator(url, method = 'POST', body = null, timeoutMs = 3000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    
    try {
        const options = {
            method,
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' }
        };
        
        if (body) {
            options.body = JSON.stringify(body);
        }
        
        console.log(`[API] Notifying simulator: ${method} ${url}`);
        const response = await fetch(url, options);
        clearTimeout(timeoutId);
        
        if (!response.ok) {
            const errorText = await response.text();
            console.warn(`[API] Simulator notification failed: ${response.status} - ${errorText}`);
            return { success: false, error: errorText };
        }
        
        const result = await response.json();
        console.log(`[API] ✓ Simulator notified successfully`);
        return { success: true, data: result };
        
    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            console.warn(`[API] Simulator timeout: ${url}`);
        } else {
            console.warn(`[API] Simulator error: ${error.message}`);
        }
        return { success: false, error: error.message };
    }
}

// --- API HANDLER WRAPPER ---
const apiHandler = (handler) => async (req, res) => {
    const startTime = Date.now();
    try {
        console.log(`[API] ${req.method} ${req.path}`, Object.keys(req.body).length > 0 ? req.body : req.params);
        const result = await handler(req, res);
        const duration = Date.now() - startTime;
        console.log(`[API] ${req.method} ${req.path} ✓ ${duration}ms`);
        
        // Don't double-send if handler already sent response
        if (!res.headersSent) {
            res.status(200).json({ success: true, data: result });
        }
    } catch (error) {
        const duration = Date.now() - startTime;
        console.error(`[API] ${req.method} ${req.path} ✗ ${duration}ms:`, error.message);
        
        if (!res.headersSent) {
            res.status(error.statusCode || 500).json({
                success: false,
                error: error.message || 'Internal server error'
            });
        }
    }
};

// ========================================
// HEALTH & INFO ENDPOINTS
// ========================================

app.get('/', (req, res) => {
    res.json({
        service: 'Energy Trading Backend API',
        version: '1.0.0',
        status: 'running',
        endpoints: {
            health: '/health',
            info: '/api/info',
            register: 'POST /api/register',
            submitMeter: 'POST /api/submit-meter-data',
            submitEV: 'POST /api/submit-ev-status',
            createRequest: 'POST /api/request',
            acceptRequest: 'POST /api/accept-request',
            rejectRequest: 'POST /api/reject-request',
            queryAssets: 'GET /api/assets/:type',
            pendingRequests: 'GET /api/requests/pending',
            balance: 'GET /api/balance/:userId'
        }
    });
});

app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        config: {
            channel: config.CHANNEL_NAME,
            chaincode: config.CHAINCODE_NAME,
            port: config.PORT
        }
    });
});

app.get('/api/info', apiHandler(async () => {
    return {
        channel: config.CHANNEL_NAME,
        chaincode: config.CHAINCODE_NAME,
        prosumerSimulators: config.PROSUMER_SIMULATORS,
        evSimulators: config.EV_SIMULATORS,
        walletPath: config.WALLET_PATH
    };
}));

// ========================================
// USER MANAGEMENT
// ========================================

app.post('/api/register', apiHandler(async (req) => {
    const { userId, name, role } = req.body;
    
    if (!userId || !name || !role) {
        throw new Error('Missing required fields: userId, name, role');
    }
    
    const validRoles = ['PROSUMER', 'CONSUMER', 'REGULATOR'];
    if (!validRoles.includes(role.toUpperCase())) {
        throw new Error(`Invalid role. Must be one of: ${validRoles.join(', ')}`);
    }
    
    return executeTransaction('regulator', 'user1', 'RegisterUser', false, 
        userId, name, role.toUpperCase()
    );
}));

app.get('/api/users', apiHandler(async () => {
    return executeTransaction('regulator', 'user1', 'QueryByType', true, 'USER');
}));

app.get('/api/balance/:userId', apiHandler(async (req) => {
    return executeTransaction('consumer', 'user1', 'QueryBalance', true, req.params.userId);
}));

// ========================================
// DEVICE STATUS SUBMISSION
// ========================================

app.post('/api/submit-meter-data', apiHandler(async (req) => {
    const { 
        meterId, surplusKwh, bessAvailable, socLevel, stationType, 
        stationSpeedKw, stationSlotsAvailable, offeredPriceLkr, bessCapacityKwh 
    } = req.body;
    
    // Validate required fields
    const requiredFields = {
        meterId, surplusKwh, bessAvailable, socLevel, stationType,
        stationSpeedKw, stationSlotsAvailable, offeredPriceLkr, bessCapacityKwh
    };
    
    const missingFields = Object.entries(requiredFields)
        .filter(([key, value]) => value === undefined || value === null)
        .map(([key]) => key);
    
    if (missingFields.length > 0) {
        throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }
    
    return executeTransaction('prosumer', 'user1', 'SubmitMeterData', false,
        meterId,
        String(surplusKwh),
        String(bessAvailable),
        String(socLevel),
        stationType,
        String(stationSpeedKw),
        String(stationSlotsAvailable),
        String(offeredPriceLkr),
        String(bessCapacityKwh)
    );
}));

// FIXED: Only 6 parameters (removed efficiencyWhPerKm)
app.post('/api/submit-ev-status', apiHandler(async (req) => {
    const { 
        evId, demandKwh, socLevel, location, 
        estimatedRangeKm, batteryCapacityKwh 
    } = req.body;
    
    // Validate required fields
    const requiredFields = {
        evId, demandKwh, socLevel, location,
        estimatedRangeKm, batteryCapacityKwh
    };
    
    const missingFields = Object.entries(requiredFields)
        .filter(([key, value]) => value === undefined || value === null)
        .map(([key]) => key);
    
    if (missingFields.length > 0) {
        throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }
    
    // FIXED: Send only 6 parameters (deployed chaincode doesn't support efficiencyWhPerKm)
    return executeTransaction('consumer', 'user1', 'SubmitEVStatus', false,
        evId,                               // 1
        String(demandKwh),                 // 2
        String(socLevel),                  // 3
        location,                           // 4
        String(estimatedRangeKm),          // 5
        String(batteryCapacityKwh)         // 6
        // efficiencyWhPerKm removed - not supported by deployed chaincode
    );
}));

// ========================================
// REQUEST MANAGEMENT
// ========================================

app.post('/api/request', apiHandler(async (req) => {
    const { consumerId, evId, amount, maxPrice } = req.body;
    
    if (!consumerId || !evId || !amount || !maxPrice) {
        throw new Error('Missing required fields: consumerId, evId, amount, maxPrice');
    }
    
    if (amount <= 0) {
        throw new Error('Amount must be greater than 0');
    }
    
    if (maxPrice <= 0) {
        throw new Error('Max price must be greater than 0');
    }
    
    // Generate unique request ID
    const reqId = `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    return executeTransaction('consumer', 'user1', 'CreateRequest', false,
        reqId, consumerId, evId, String(amount), String(maxPrice)
    );
}));

app.get('/api/requests/pending', apiHandler(async () => {
    return executeTransaction('consumer', 'user1', 'QueryPendingRequests', true);
}));

app.get('/api/request/:reqId', apiHandler(async (req) => {
    // Query all requests and filter by ID (if QueryRequest function doesn't exist)
    const allRequests = await executeTransaction('consumer', 'user1', 'QueryByType', true, 'REQUEST');
    const request = allRequests.find(r => r.requestId === req.params.reqId);
    
    if (!request) {
        throw new Error(`Request ${req.params.reqId} not found`);
    }
    
    return request;
}));

// ========================================
// TRADE EXECUTION
// ========================================

app.post('/api/accept-request', apiHandler(async (req) => {
    const { reqId, prosumerId, price } = req.body;
    
    if (!reqId || !prosumerId || !price) {
        throw new Error('Missing required fields: reqId, prosumerId, price');
    }
    
    if (price <= 0) {
        throw new Error('Price must be greater than 0');
    }
    
    // Execute trade on blockchain
    const tradeResult = await executeTransaction('prosumer', 'user1', 'AcceptRequest', false,
        reqId, prosumerId, String(price)
    );
    
    // Notify simulators asynchronously (don't wait for response)
    if (tradeResult && tradeResult.energyKwh > 0) {
        // Notify EV to receive charge
        if (config.EV_SIMULATORS.length > 0) {
            const evSimUrl = config.EV_SIMULATORS[0];
            notifySimulator(`${evSimUrl}/receive_charge`, 'POST', {
                amount_kwh: tradeResult.energyKwh,
                trade_id: tradeResult.tradeId,
                prosumer_id: tradeResult.prosumerId
            }).catch(err => console.warn('[API] EV notification failed:', err));
        }
        
        // Notify Prosumer
        if (config.PROSUMER_SIMULATORS.length > 0) {
            const prosumerSimUrl = config.PROSUMER_SIMULATORS[0];
            notifySimulator(`${prosumerSimUrl}/notify_trade`, 'POST', {
                amount_kwh: tradeResult.energyKwh,
                trade_id: tradeResult.tradeId,
                consumer_id: tradeResult.consumerId
            }).catch(err => console.warn('[API] Prosumer notification failed:', err));
        }
    }
    
    return tradeResult;
}));

app.post('/api/reject-request', apiHandler(async (req) => {
    const { reqId, reason } = req.body;
    
    if (!reqId) {
        throw new Error('Missing required field: reqId');
    }
    
    return executeTransaction('prosumer', 'user1', 'RejectRequest', false,
        reqId, reason || 'Rejected via API'
    );
}));

// ========================================
// QUERY ENDPOINTS
// ========================================

app.get('/api/assets/:type', apiHandler(async (req) => {
    const validTypes = ['USER', 'METER', 'EV', 'REQUEST', 'TRADE'];
    const type = req.params.type.toUpperCase();
    
    if (!validTypes.includes(type)) {
        throw new Error(`Invalid type. Must be one of: ${validTypes.join(', ')}`);
    }
    
    return executeTransaction('consumer', 'user1', 'QueryByType', true, type);
}));

app.get('/api/meters', apiHandler(async () => {
    return executeTransaction('prosumer', 'user1', 'QueryByType', true, 'METER');
}));

app.get('/api/evs', apiHandler(async () => {
    return executeTransaction('consumer', 'user1', 'QueryByType', true, 'EV');
}));

app.get('/api/trades', apiHandler(async () => {
    return executeTransaction('consumer', 'user1', 'QueryByType', true, 'TRADE');
}));

app.get('/api/trades/prosumer/:id', apiHandler(async (req) => {
    return executeTransaction('prosumer', 'user1', 'QueryTradesForProsumer', true, req.params.id);
}));

app.get('/api/trades/consumer/:id', apiHandler(async (req) => {
    return executeTransaction('consumer', 'user1', 'QueryTradesForConsumer', true, req.params.id);
}));

// ========================================
// SIMULATOR PROXY ENDPOINTS (Optional)
// ========================================

app.get('/api/simulator/ev/:evId/status', apiHandler(async (req) => {
    const evSimUrl = config.EV_SIMULATORS[0];
    const response = await fetch(`${evSimUrl}/get-status`);
    
    if (!response.ok) {
        throw new Error(`EV simulator returned ${response.status}`);
    }
    
    return await response.json();
}));

app.post('/api/simulator/ev/:evId/drive', apiHandler(async (req) => {
    const { distance_km, destination } = req.body;
    
    if (!distance_km) {
        throw new Error('Missing required field: distance_km');
    }
    
    const evSimUrl = config.EV_SIMULATORS[0];
    const response = await fetch(`${evSimUrl}/drive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ distance_km, destination })
    });
    
    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Drive simulation failed: ${error}`);
    }
    
    return await response.json();
}));

// ========================================
// ERROR HANDLING
// ========================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: `Endpoint not found: ${req.method} ${req.path}`
    });
});

app.use((err, req, res, next) => {
    console.error('[API] Unhandled error:', err);
    res.status(500).json({
        success: false,
        error: err.message || 'Internal server error'
    });
});

// ========================================
// START SERVER
// ========================================

app.listen(config.PORT, () => {
    console.log('='.repeat(70));
    console.log('  🚀 Energy Trading Backend API');
    console.log('='.repeat(70));
    console.log(`  Server: http://localhost:${config.PORT}`);
    console.log(`  Health: http://localhost:${config.PORT}/health`);
    console.log(`  API Docs: http://localhost:${config.PORT}/`);
    console.log(`  Channel: ${config.CHANNEL_NAME}`);
    console.log(`  Chaincode: ${config.CHAINCODE_NAME}`);
    console.log('='.repeat(70));
    console.log('  Available Endpoints:');
    console.log('    POST /api/register');
    console.log('    POST /api/submit-meter-data');
    console.log('    POST /api/submit-ev-status');
    console.log('    POST /api/request');
    console.log('    POST /api/accept-request');
    console.log('    POST /api/reject-request');
    console.log('    GET  /api/assets/:type');
    console.log('    GET  /api/requests/pending');
    console.log('    GET  /api/balance/:userId');
    console.log('    GET  /api/trades');
    console.log('='.repeat(70));
});

module.exports = app;