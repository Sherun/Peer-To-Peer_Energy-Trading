'use strict';

const { Gateway, Wallets } = require('fabric-network');
const path = require('path');
const fs = require('fs');
const fetch = require('node-fetch');

// --- CONFIGURATION ---
const config = {
    CHANNEL_NAME: process.env.CHANNEL_NAME || 'energychannel',
    CHAINCODE_NAME: process.env.CHAINCODE_NAME || 'energycc',
    WALLET_PATH: path.resolve(__dirname,  'wallet'),
    FABLO_TARGET_DIR: path.resolve(__dirname, '..', '..', 'fablo-target'),
    
    PROSUMER_SIMULATORS: (process.env.PROSUMER_SIMULATORS || 'http://localhost:8000').split(','),
    EV_SIMULATORS: (process.env.EV_SIMULATORS || 'http://localhost:8001').split(','),
    
    POLL_INTERVAL_MS: parseInt(process.env.POLL_INTERVAL_MS) || 60000,
    REQUEST_TIMEOUT_SECONDS: parseInt(process.env.REQUEST_TIMEOUT_SECONDS) || 120,
    BASE_PRICE_LKR: parseFloat(process.env.BASE_PRICE_LKR) || 25.00,
};

// --- FABRIC HELPERS ---
function getOrgConfig(org) {
    const profileDir = path.join(config.FABLO_TARGET_DIR, 'fabric-config', 'connection-profiles');
    const profileMap = {
        'prosumer': 'connection-profile-prosumers.json',
        'consumer': 'connection-profile-evowners.json',
        'regulator': 'connection-profile-regulator.json'
    };
    const profileName = profileMap[org];
    if (!profileName) throw new Error(`Unknown organization: ${org}`);
    return { profilePath: path.join(profileDir, profileName) };
}

async function executeTransaction(org, userName, func, isQuery = false, ...args) {
    let gateway;
    try {
        const { profilePath } = getOrgConfig(org);
        if (!fs.existsSync(profilePath)) throw new Error(`Profile missing: ${profilePath}`);
        
        const ccp = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
        const wallet = await Wallets.newFileSystemWallet(config.WALLET_PATH);
        const identityLabel = `${org}-${userName}`;
        const identity = await wallet.get(identityLabel);
        if (!identity) throw new Error(`Identity missing: ${identityLabel}`);
        
        gateway = new Gateway();
        await gateway.connect(ccp, { 
            wallet, 
            identity: identityLabel, 
            discovery: { enabled: true, asLocalhost: true } 
        });
        
        const network = await gateway.getNetwork(config.CHANNEL_NAME);
        const contract = network.getContract(config.CHAINCODE_NAME);

        console.log(`[Scheduler] ${isQuery ? 'Query' : 'Tx'} ${func}() as ${identityLabel}`);

        const resultBuffer = isQuery 
            ? await contract.evaluateTransaction(func, ...args) 
            : await contract.submitTransaction(func, ...args);

        const resultString = resultBuffer.toString();
        if (!resultString) return isQuery ? [] : {};
        
        try { return JSON.parse(resultString); } 
        catch (e) { return resultString; }
        
    } catch (error) {
        const message = error.message.includes('message=') 
            ? error.message.split('message=')[1].split(',')[0].trim() 
            : error.message;
        console.error(`[Scheduler] FAIL ${func}:`, message);
        throw new Error(message);
    } finally {
        if (gateway) gateway.disconnect();
    }
}

// --- SIMULATOR NOTIFICATION ---
async function notifySimulator(url, method = 'POST', body = null) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);

        const options = { 
            method, 
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' }
        };
        
        if (body) {
            options.body = JSON.stringify(body);
        }

        console.log(`[Scheduler] Notifying: ${method} ${url}`);
        const response = await fetch(url, options);
        clearTimeout(timeoutId);

        if (!response.ok) {
            console.warn(`[Scheduler] Notification failed: ${response.status}`);
        } else {
            console.log(`[Scheduler] Notification OK`);
        }
    } catch (error) {
        if (error.name === 'AbortError') {
            console.warn(`[Scheduler] Notification timeout`);
        } else {
            console.warn(`[Scheduler] Notification error:`, error.message);
        }
    }
}

// --- DEVICE POLLING ---
async function pollDevices() {
    console.log(`\n[${new Date().toLocaleTimeString()}] === Polling Devices ===`);
    
    // Poll Prosumer Meters
    for (const simUrl of config.PROSUMER_SIMULATORS) {
        try {
            const response = await fetch(`${simUrl}/get-reading`, { timeout: 5000 });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            
            const meter = await response.json();
            
            await executeTransaction('prosumer', 'user1', 'SubmitMeterData', false,
                meter.id,
                String(meter.surplusKwh),
                String(meter.bessAvailable),
                String(meter.socLevel),
                meter.stationType,
                String(meter.stationSpeedKw),
                String(meter.stationSlotsAvailable),
                String(meter.offeredPriceLkr),
                String(meter.bessCapacityKwh)
            );
            
            console.log(`✓ Prosumer ${meter.id}: Surplus=${meter.surplusKwh}kWh, BESS=${meter.bessAvailable}kWh, SoC=${(meter.socLevel*100).toFixed(1)}%`);
        } catch (error) {
            console.error(`✗ Prosumer ${simUrl}:`, error.message);
        }
    }
    
    // Poll EV Status - FIXED: Only 6 parameters
    for (const simUrl of config.EV_SIMULATORS) {
        try {
            const response = await fetch(`${simUrl}/get-status`, { timeout: 5000 });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            
            const ev = await response.json();
            
            // FIXED: Removed 7th parameter (efficiencyWhPerKm)
            await executeTransaction('consumer', 'user1', 'SubmitEVStatus', false,
                ev.id,                              // 1. evId
                String(ev.demandKwh),              // 2. demandKwh
                String(ev.socLevel),               // 3. socLevel
                ev.location,                        // 4. location
                String(ev.estimatedRangeKm),       // 5. estimatedRangeKm
                String(ev.batteryCapacityKwh)      // 6. batteryCapacityKwh
                // 7. efficiencyWhPerKm - REMOVED (deployed chaincode doesn't support it)
            );
            
            console.log(`✓ EV ${ev.id}: SoC=${(ev.socLevel*100).toFixed(1)}%, Demand=${ev.demandKwh}kWh, Range=${ev.estimatedRangeKm}km @ ${ev.location}`);
        } catch (error) {
            console.error(`✗ EV ${simUrl}:`, error.message);
        }
    }
}

// --- MATCHING ENGINE ---
async function runMatchingEngine() {
    console.log(`\n[${new Date().toLocaleTimeString()}] === Running Matcher ===`);
    
    let requests = [];
    try { 
        requests = await executeTransaction('consumer', 'user1', 'QueryPendingRequests', true); 
    } catch (error) { 
        console.error(`Matcher: Failed to fetch requests:`, error.message); 
        return; 
    }
    
    if (!requests || requests.length === 0) { 
        console.log(`Matcher: No pending requests`); 
        return; 
    }
    
    console.log(`Matcher: Found ${requests.length} pending request(s)`);

    let meters = [];
    try { 
        meters = await executeTransaction('prosumer', 'user1', 'QueryByType', true, 'METER'); 
    } catch (error) { 
        console.error(`Matcher: Failed to fetch meters:`, error.message); 
        return; 
    }
    
    if (!meters || meters.length === 0) { 
        console.log(`Matcher: No meters available`); 
        return; 
    }

    const now = Date.now();
    let matchedCount = 0;
    let rejectedCount = 0;

    for (const req of requests) {
        try {
            // Check request age
            const createdAtMs = new Date(req.createdAt).getTime();
            if (isNaN(createdAtMs)) {
                console.warn(`Invalid date for ${req.requestId}`);
                continue;
            }
            
            const ageSeconds = (now - createdAtMs) / 1000;
            
            // Auto-reject stale requests
            if (ageSeconds > config.REQUEST_TIMEOUT_SECONDS) {
                console.warn(`Request ${req.requestId} stale (${ageSeconds.toFixed(0)}s). Auto-rejecting...`);
                try {
                    await executeTransaction('prosumer', 'user1', 'RejectRequest', false, 
                        req.requestId, `Auto-rejected: Timeout (${ageSeconds.toFixed(0)}s)`);
                    rejectedCount++;
                    console.log(`✓ Auto-rejected ${req.requestId}`);
                } catch (rejectError) { 
                    console.error(`✗ Auto-reject failed:`, rejectError.message); 
                }
                continue;
            }

            // Find suitable meter
            const suitableMeter = meters.find(m => 
                m.stationSlotsAvailable > 0 && 
                (m.surplusKwh + m.bessAvailable) >= req.amountKwh && 
                m.socLevel >= 0.2
            );
            
            if (suitableMeter) {
                console.log(`Matcher: Matching ${req.requestId} → ${suitableMeter.meterId} (${req.amountKwh}kWh)`);
                
                try {
                    const tradeResult = await executeTransaction('prosumer', 'user1', 'AutoMatchTrade', false,
                        req.requestId, 
                        suitableMeter.meterId, 
                        String(config.BASE_PRICE_LKR)
                    );
                    
                    matchedCount++;
                    console.log(`✅ Trade Complete: ${tradeResult.tradeId}`);
                    console.log(`   Energy: ${tradeResult.energyKwh}kWh`);
                    console.log(`   Price: Rs.${tradeResult.pricePerKwh}/kWh`);
                    console.log(`   Total: Rs.${tradeResult.totalPrice.toFixed(2)}`);
                    console.log(`   Prosumer: ${tradeResult.prosumerId} → Consumer: ${tradeResult.consumerId}`);

                    // Notify simulators
                    if (tradeResult && tradeResult.energyKwh > 0) {
                        // Notify EV to receive charge
                        const evSimUrl = config.EV_SIMULATORS[0];
                        await notifySimulator(`${evSimUrl}/receive_charge`, 'POST', {
                            amount_kwh: tradeResult.energyKwh,
                            trade_id: tradeResult.tradeId,
                            prosumer_id: tradeResult.prosumerId
                        });
                        
                        // Notify Prosumer about trade
                        const prosumerSimUrl = config.PROSUMER_SIMULATORS[0];
                        await notifySimulator(`${prosumerSimUrl}/notify_trade`, 'POST', {
                            amount_kwh: tradeResult.energyKwh,
                            trade_id: tradeResult.tradeId,
                            consumer_id: tradeResult.consumerId
                        });
                    }

                    // Update local cache
                    meters = meters.map(m => 
                        m.meterId === suitableMeter.meterId 
                            ? {...m, stationSlotsAvailable: Math.max(0, m.stationSlotsAvailable-1)} 
                            : m
                    );

                } catch (tradeError) { 
                    console.error(`✗ Auto-match failed:`, tradeError.message); 
                }
            } else { 
                console.log(`Matcher: No suitable meter for ${req.requestId} (needs ${req.amountKwh}kWh)`); 
            }
        } catch (error) {
            console.error(`Error processing ${req.requestId}:`, error.message);
        }
    }
    
    console.log(`Matcher Summary: ${matchedCount} matched, ${rejectedCount} rejected`);
}

// --- MAIN LOOP ---
async function main() {
    console.log('='.repeat(70));
    console.log('  🧠 P2P ENERGY TRADING SCHEDULER');
    console.log('='.repeat(70));
    console.log(`  Poll Interval: ${config.POLL_INTERVAL_MS / 1000}s`);
    console.log(`  Auto-Reject: > ${config.REQUEST_TIMEOUT_SECONDS}s`);
    console.log(`  Base Price: Rs.${config.BASE_PRICE_LKR}/kWh`);
    console.log(`  Prosumer Sims: ${config.PROSUMER_SIMULATORS.join(', ')}`);
    console.log(`  EV Sims: ${config.EV_SIMULATORS.join(', ')}`);
    console.log('='.repeat(70));
    
    // Initial delay
    console.log('\nWaiting 5s for simulators to start...');
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // First run
    try { 
        await pollDevices(); 
        await runMatchingEngine(); 
    } catch (error) { 
        console.error("Initial run failed:", error.message); 
    }
    
    // Start interval
    setInterval(async () => {
        try { 
            await pollDevices(); 
            await runMatchingEngine(); 
        } catch (error) { 
            console.error("Scheduler cycle failed:", error.message); 
        }
    }, config.POLL_INTERVAL_MS);
    
    console.log('\n✅ Scheduler running...\n');
}

process.on('SIGINT', () => { 
    console.log("\n\n[Scheduler] Shutting down gracefully..."); 
    process.exit(0); 
});

main().catch(err => { 
    console.error("Scheduler critical error:", err); 
    process.exit(1); 
});