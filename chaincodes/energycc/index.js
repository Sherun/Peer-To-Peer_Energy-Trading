'use strict';

const { Contract } = require('fabric-contract-api');

// --- CONFIGURATION ---
const INITIAL_BALANCE = 5000.00; // Rs. 5000.00 initial balance
const SLST_OFFSET = 5.5;         // Sri Lanka Time = UTC+5:30
const MINIMUM_PRICE_LKR = 20.00; // Rs. 20.00 minimum trade price

class EnergyTradingContract extends Contract {
  constructor() {
    super('EnergyTrading');
  }

  // --- UTILITY FUNCTIONS ---
  async _put(ctx, key, obj) {
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(obj)));
  }

  async _get(ctx, key) {
    const data = await ctx.stub.getState(key);
    return data && data.length > 0 ? JSON.parse(data.toString()) : null;
  }

  _getTimestamp(ctx) {
    return new Date(ctx.stub.getTxTimestamp().seconds * 1000).toISOString();
  }

  _getSLSTHour(ctx) {
    const txTime = ctx.stub.getTxTimestamp();
    const utcMs = txTime.seconds * 1000;
    const slstMs = utcMs + (SLST_OFFSET * 60 * 60 * 1000);
    const slstDate = new Date(slstMs);
    return slstDate.getUTCHours() + (slstDate.getUTCMinutes() / 60);
  }

  _validatePositive(value, name) {
    const num = +value;
    if (isNaN(num) || num < 0) {
      throw new Error(`${name} must be a positive number, got: ${value}`);
    }
    return num;
  }

  _validateSoC(socLevel) {
    const soc = +socLevel;
    if (isNaN(soc) || soc < 0 || soc > 1) {
      throw new Error(`SoC must be between 0 and 1, got: ${socLevel}`);
    }
    return soc;
  }

  // =================================================================
  // 1. USER MANAGEMENT
  // =================================================================
  
  async RegisterUser(ctx, userId, name, role) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'RegulatorMSP') {
      throw new Error(`Caller (${callerMSPID}) is not authorized to register users. Must be Regulator.`);
    }

    const userKey = `user-${userId}`;
    if (await this._get(ctx, userKey)) {
      throw new Error(`User ${userId} already exists`);
    }

    if (!['PROSUMER', 'CONSUMER', 'REGULATOR'].includes(role)) {
      throw new Error(`Invalid role: ${role}. Must be PROSUMER, CONSUMER, or REGULATOR.`);
    }

    const user = {
      type: 'USER',
      userId: userId,
      name: name,
      role: role,
      balanceLkr: INITIAL_BALANCE,
      createdAt: this._getTimestamp(ctx)
    };

    await this._put(ctx, userKey, user);
    console.info(`✓ User registered: ${userId} (${role})`);
    return user;
  }

  // =================================================================
  // 2. DEVICE STATUS UPDATES
  // =================================================================

  async SubmitMeterData(ctx, meterId, surplusKwh, bessAvailable, socLevel, stationType, stationSpeedKw, stationSlotsAvailable, offeredPriceLkr, bessCapacityKwh) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'ProsumersMSP') {
      throw new Error(`Caller (${callerMSPID}) not authorized for meter data.`);
    }

    const id = `meter-${meterId}`;
    const rec = {
      type: 'METER',
      meterId,
      surplusKwh: this._validatePositive(surplusKwh, 'surplusKwh'),
      bessAvailable: this._validatePositive(bessAvailable, 'bessAvailable'),
      socLevel: this._validateSoC(socLevel),
      stationType,
      stationSpeedKw: this._validatePositive(stationSpeedKw, 'stationSpeedKw'),
      stationSlotsAvailable: +stationSlotsAvailable,
      offeredPriceLkr: this._validatePositive(offeredPriceLkr, 'offeredPriceLkr'),
      bessCapacityKwh: this._validatePositive(bessCapacityKwh, 'bessCapacityKwh'),
      lastUpdated: this._getTimestamp(ctx)
    };

    await this._put(ctx, id, rec);
    console.info(`✓ Meter: ${meterId} - Surplus=${rec.surplusKwh}kWh, BESS=${rec.bessAvailable}kWh`);
    return rec;
  }

  // FIXED: 6 Parameters (deployed version - compatible)
  async SubmitEVStatus(ctx, evId, demandKwh, socLevel, location, estimatedRangeKm, batteryCapacityKwh) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'EVOwnersMSP') {
      throw new Error(`Caller (${callerMSPID}) not authorized for EV data.`);
    }

    const id = `ev-${evId}`;
    const rec = {
      type: 'EV',
      evId,
      demandKwh: this._validatePositive(demandKwh, 'demandKwh'),
      socLevel: this._validateSoC(socLevel),
      location,
      estimatedRangeKm: +estimatedRangeKm,
      batteryCapacityKwh: this._validatePositive(batteryCapacityKwh, 'batteryCapacityKwh'),
      efficiencyWhPerKm: 180, // Default hardcoded value
      lastUpdated: this._getTimestamp(ctx)
    };

    await this._put(ctx, id, rec);
    console.info(`✓ EV: ${evId} - SoC=${(rec.socLevel*100).toFixed(1)}%, Demand=${rec.demandKwh}kWh`);
    return rec;
  }

  // =================================================================
  // 3. CONSUMER REQUEST CREATION
  // =================================================================

  async CreateRequest(ctx, reqId, consumerId, evId, amountKwh, maxPricePerKwh) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'EVOwnersMSP') {
      throw new Error(`Caller (${callerMSPID}) not authorized to create requests.`);
    }

    const amount = this._validatePositive(amountKwh, 'amountKwh');
    const maxPrice = this._validatePositive(maxPricePerKwh, 'maxPricePerKwh');

    if (maxPrice < MINIMUM_PRICE_LKR) {
      throw new Error(`Max price (Rs.${maxPrice.toFixed(2)}) < minimum (Rs.${MINIMUM_PRICE_LKR.toFixed(2)}).`);
    }

    const consumerUser = await this._get(ctx, `user-${consumerId}`);
    if (!consumerUser) throw new Error(`Consumer ${consumerId} not registered`);

    if (consumerUser.balanceLkr < (amount * maxPrice)) {
      throw new Error(`Insufficient balance. Required: Rs.${(amount * maxPrice).toFixed(2)}, Available: Rs.${consumerUser.balanceLkr.toFixed(2)}`);
    }

    if (await this._get(ctx, reqId)) throw new Error(`Request ${reqId} already exists`);

    const ev = await this._get(ctx, `ev-${evId}`);
    if (!ev) throw new Error(`EV ${evId} has not submitted status`);

    const req = {
      type: 'REQUEST',
      requestId: reqId,
      consumerId,
      evId: `ev-${evId}`,
      amountKwh: amount,
      maxPricePerKwh: maxPrice,
      status: 'PENDING',
      createdAt: this._getTimestamp(ctx)
    };

    await this._put(ctx, reqId, req);
    console.info(`✓ Request: ${reqId} - ${amount}kWh @ max Rs.${maxPrice}/kWh`);
    return req;
  }

  // =================================================================
  // 4. DYNAMIC PRICING
  // =================================================================

  _calculateDynamicPrice(basePriceLKR, meter, ev) {
    let p = +basePriceLKR;
    const slstHour = this._getSLSTHour({ stub: { getTxTimestamp: () => ({ seconds: Date.now() / 1000 }) } });

    // Supply/demand factors
    if (meter.surplusKwh < ev.demandKwh) p *= 1.02;
    if (meter.socLevel < 0.3) p *= 1.05;
    if (meter.stationSlotsAvailable === 0) p *= 1.02;
    if (meter.surplusKwh > 15) p *= 0.98;

    // Time adjustments (SLST Peak: 6:30 PM to 10:30 PM)
    if (slstHour >= 18.5 && slstHour <= 22.5) p *= 1.10;
    else if (slstHour >= 22.5 || slstHour <= 5.5) p *= 0.95;

    p = Math.max(MINIMUM_PRICE_LKR, p);
    const finalEstPrice = Math.min(p, meter.offeredPriceLkr);

    return Math.round(finalEstPrice * 100) / 100;
  }

  // =================================================================
  // 5. TRADE EXECUTION
  // =================================================================

  async _executeTrade(ctx, req, meter, finalPriceLkr, mode) {
    if (finalPriceLkr < MINIMUM_PRICE_LKR) {
      throw new Error(`Final price (Rs.${finalPriceLkr.toFixed(2)}) < minimum (Rs.${MINIMUM_PRICE_LKR.toFixed(2)}).`);
    }

    const totalPriceLkr = req.amountKwh * finalPriceLkr;

    // Fetch states
    const consumerUserKey = `user-${req.consumerId}`;
    const prosumerUserKey = `user-${meter.meterId}`;
    const evKey = req.evId;
    const meterKey = `meter-${meter.meterId}`;

    const consumerUser = await this._get(ctx, consumerUserKey);
    const prosumerUser = await this._get(ctx, prosumerUserKey);
    const ev = await this._get(ctx, evKey);
    const currentMeterState = await this._get(ctx, meterKey);

    if (!consumerUser || !prosumerUser) throw new Error(`Users not found`);
    if (!ev) throw new Error(`EV state not found`);
    if (!currentMeterState) throw new Error(`Meter state missing`);

    // Balance Transfer
    if (consumerUser.balanceLkr < totalPriceLkr) {
      throw new Error(`Consumer insufficient balance: Rs.${consumerUser.balanceLkr.toFixed(2)} < Rs.${totalPriceLkr.toFixed(2)}`);
    }
    consumerUser.balanceLkr -= totalPriceLkr;
    prosumerUser.balanceLkr += totalPriceLkr;

    // Update Meter
    const energyTraded = req.amountKwh;
    let energyFromBess = Math.min(energyTraded, currentMeterState.bessAvailable);
    currentMeterState.bessAvailable -= energyFromBess;
    let energyFromSurplus = energyTraded - energyFromBess;
    currentMeterState.surplusKwh = Math.max(0, currentMeterState.surplusKwh - energyFromSurplus);

    const bessCapacity = currentMeterState.bessCapacityKwh;
    if (bessCapacity && bessCapacity > 0) {
      currentMeterState.socLevel = currentMeterState.bessAvailable / bessCapacity;
    } else {
      currentMeterState.socLevel = 0;
    }
    currentMeterState.stationSlotsAvailable = Math.max(0, currentMeterState.stationSlotsAvailable - 1);
    currentMeterState.lastUpdated = this._getTimestamp(ctx);

    // Update EV
    if (ev.batteryCapacityKwh && ev.batteryCapacityKwh > 0) {
      const socIncrease = energyTraded / ev.batteryCapacityKwh;
      ev.socLevel = Math.min(1.0, ev.socLevel + socIncrease);
      ev.demandKwh = Math.max(0, (0.8 - ev.socLevel) * ev.batteryCapacityKwh);
      const efficiency = ev.efficiencyWhPerKm || 180;
      if (efficiency > 0) {
        ev.estimatedRangeKm = Math.floor(ev.socLevel * ev.batteryCapacityKwh * 1000 / efficiency);
      }
    }
    ev.lastUpdated = this._getTimestamp(ctx);

    // Create Trade Record
    const trade = {
      type: 'TRADE',
      tradeId: `trade-${req.requestId}`,
      requestId: req.requestId,
      prosumerId: meter.meterId,
      consumerId: req.consumerId,
      evId: req.evId,
      energyKwh: req.amountKwh,
      pricePerKwh: finalPriceLkr,
      totalPrice: totalPriceLkr,
      mode: mode,
      status: 'COMPLETED',
      completedAt: this._getTimestamp(ctx)
    };

    // Update Request
    req.status = 'FULFILLED';
    req.finalPrice = finalPriceLkr;
    req.tradeId = trade.tradeId;

    // Commit All Changes
    await this._put(ctx, req.requestId, req);
    await this._put(ctx, trade.tradeId, trade);
    await this._put(ctx, consumerUserKey, consumerUser);
    await this._put(ctx, prosumerUserKey, prosumerUser);
    await this._put(ctx, meterKey, currentMeterState);
    await this._put(ctx, evKey, ev);

    console.info(`✅ ${mode} Trade: ${trade.tradeId} - ${energyTraded}kWh @ Rs.${finalPriceLkr}/kWh`);
    return trade;
  }

  async AutoMatchTrade(ctx, reqId, meterId, basePriceLKR) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'ProsumersMSP') throw new Error(`Caller (${callerMSPID}) not authorized.`);

    const req = await this._get(ctx, reqId);
    if (!req || req.status !== 'PENDING') throw new Error(`Request ${reqId} not PENDING`);

    const meter = await this._get(ctx, `meter-${meterId}`);
    if (!meter) throw new Error(`Meter ${meterId} missing`);

    const ev = await this._get(ctx, req.evId);
    if (!ev) throw new Error(`EV ${req.evId} missing`);

    if (req.amountKwh > (meter.surplusKwh + meter.bessAvailable)) 
      throw new Error(`Meter insufficient energy`);
    if (meter.socLevel < 0.2) throw new Error(`Meter SoC < 20%`);
    if (meter.stationSlotsAvailable < 1) throw new Error(`Meter no slots`);

    const dynamicPrice = this._calculateDynamicPrice(basePriceLKR, meter, ev);
    const priceToUse = Math.min(dynamicPrice, meter.offeredPriceLkr);

    if (priceToUse > req.maxPricePerKwh) 
      throw new Error(`Best price (Rs.${priceToUse.toFixed(2)}) > max (Rs.${req.maxPricePerKwh.toFixed(2)})`);
    if (priceToUse < MINIMUM_PRICE_LKR) 
      throw new Error(`Best price (Rs.${priceToUse.toFixed(2)}) < minimum (Rs.${MINIMUM_PRICE_LKR.toFixed(2)})`);

    return this._executeTrade(ctx, req, meter, priceToUse, 'AUTO');
  }

  async AcceptRequest(ctx, reqId, prosumerId, priceLkr) {
    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (callerMSPID !== 'ProsumersMSP') throw new Error(`Caller (${callerMSPID}) not authorized.`);

    const req = await this._get(ctx, reqId);
    if (!req || req.status !== 'PENDING') throw new Error(`Request ${reqId} not PENDING`);

    const meter = await this._get(ctx, `meter-${prosumerId}`);
    if (!meter) throw new Error(`Meter ${prosumerId} missing`);

    const finalPrice = +priceLkr;
    if (finalPrice > req.maxPricePerKwh) 
      throw new Error(`Your price (Rs.${finalPrice.toFixed(2)}) > max (Rs.${req.maxPricePerKwh.toFixed(2)})`);
    if (finalPrice < MINIMUM_PRICE_LKR) 
      throw new Error(`Your price (Rs.${finalPrice.toFixed(2)}) < minimum (Rs.${MINIMUM_PRICE_LKR.toFixed(2)})`);
    if (req.amountKwh > (meter.surplusKwh + meter.bessAvailable)) 
      throw new Error(`Meter insufficient energy`);
    if (meter.socLevel < 0.3) throw new Error(`Meter SoC < 30%`);
    if (meter.stationSlotsAvailable < 1) throw new Error(`Meter no slots`);

    return this._executeTrade(ctx, req, meter, finalPrice, 'MANUAL');
  }

  async RejectRequest(ctx, reqId, reason = "Rejected") {
    const req = await this._get(ctx, reqId);
    if (!req) throw new Error(`Request ${reqId} does not exist`);
    if (req.status !== 'PENDING') throw new Error(`Request ${reqId} is not PENDING.`);

    const callerMSPID = ctx.clientIdentity.getMSPID();
    if (!['EVOwnersMSP', 'ProsumersMSP', 'RegulatorMSP'].includes(callerMSPID)) {
      throw new Error(`Caller (${callerMSPID}) is not authorized to reject.`);
    }

    req.status = 'REJECTED';
    req.rejectReason = reason;
    req.rejectedAt = this._getTimestamp(ctx);
    await this._put(ctx, reqId, req);
    console.info(`✗ Request rejected: ${reqId} - ${reason}`);
    return req;
  }

  // =================================================================
  // 6. QUERIES
  // =================================================================

  async _getQuery(ctx, queryString) {
    const iterator = await ctx.stub.getQueryResult(queryString);
    const all = [];
    let result = await iterator.next();
    while (!result.done) {
      const strValue = Buffer.from(result.value.value.toString()).toString('utf8');
      try {
        all.push(JSON.parse(strValue));
      } catch (err) {
        console.error("Bad JSON data on ledger:", result.value.key, strValue);
      }
      result = await iterator.next();
    }
    await iterator.close();
    return all;
  }

  async QueryByType(ctx, type) {
    return this._getQuery(ctx, JSON.stringify({ selector: { type: type.toUpperCase() } }));
  }

  async QueryTradesForProsumer(ctx, prosumerId) {
    return this._getQuery(ctx, JSON.stringify({ selector: { type: 'TRADE', prosumerId: prosumerId } }));
  }

  async QueryTradesForConsumer(ctx, consumerId) {
    return this._getQuery(ctx, JSON.stringify({ selector: { type: 'TRADE', consumerId: consumerId } }));
  }

  async QueryPendingRequests(ctx) {
    return this._getQuery(ctx, JSON.stringify({ selector: { type: 'REQUEST', status: 'PENDING' } }));
  }

  async QueryBalance(ctx, userId) {
    const u = await this._get(ctx, `user-${userId}`);
    if (!u) throw new Error(`User ${userId} missing`);
    return { userId: u.userId, balanceLkr: u.balanceLkr };
  }
}

module.exports.contracts = [EnergyTradingContract];