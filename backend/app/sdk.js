'use strict';

const FabricCAServices = require('fabric-ca-client');
const { Gateway, Wallets } = require('fabric-network');
const path = require('path');
const fs = require('fs');

const CHANNEL_NAME = 'energychannel';
const CHAINCODE_NAME = 'energycc';
const WALLET_PATH = path.resolve(__dirname, 'wallet');

function getOrgConfig(org) {
  const fabloTargetDir = path.resolve(__dirname, '..', '..', 'fablo-target');
  const profileDir = path.join(fabloTargetDir, 'fabric-config', 'connection-profiles');
  
  if (org === 'prosumer') { 
    return { 
      caName: 'ca.prosumer.energy.com', 
      mspId: 'ProsumersMSP', 
      profile: path.join(profileDir, 'connection-profile-prosumers.json') 
    }; 
  }
  if (org === 'consumer') { 
    return { 
      caName: 'ca.ev.energy.com', 
      mspId: 'EVOwnersMSP', 
      profile: path.join(profileDir, 'connection-profile-evowners.json') 
    }; 
  }
  if (org === 'regulator') { 
    return { 
      caName: 'ca.regulator.energy.com', 
      mspId: 'RegulatorMSP', 
      profile: path.join(profileDir, 'connection-profile-regulator.json') 
    }; 
  }
  throw new Error(`Unknown organization ${org}`);
}

async function enrollAdmin(org) {
  try {
    const cfg = getOrgConfig(org);
    if (!fs.existsSync(cfg.profile)) throw new Error(`Profile missing: ${cfg.profile}`);
    
    const ccp = JSON.parse(fs.readFileSync(cfg.profile, 'utf8'));
    const wallet = await Wallets.newFileSystemWallet(WALLET_PATH);
    const label = `${org}-admin`;
    
    if (await wallet.get(label)) { 
      console.log(`✅ Admin ${label} exists.`); 
      return; 
    }
    
    console.log(`Enrolling admin for ${org}...`);
    const caURL = ccp.certificateAuthorities[cfg.caName]?.url;
    if (!caURL) throw new Error(`CA URL missing for ${cfg.caName}`);
    
    const ca = new FabricCAServices(caURL);
    const enrollment = await ca.enroll({ 
      enrollmentID: 'admin', 
      enrollmentSecret: 'adminpw' 
    });
    
    const identity = { 
      credentials: { 
        certificate: enrollment.certificate, 
        privateKey: enrollment.key.toBytes() 
      }, 
      mspId: cfg.mspId, 
      type: 'X.509' 
    };
    
    await wallet.put(label, identity);
    console.log(`✅ Enrolled admin ${label}.`);
  } catch (error) { 
    console.error(`FAIL enroll admin ${org}: ${error}`); 
    process.exit(1); 
  }
}

async function registerUser(org, userName) {
   try {
    const cfg = getOrgConfig(org);
    if (!fs.existsSync(cfg.profile)) throw new Error(`Profile missing: ${cfg.profile}`);
    
    const ccp = JSON.parse(fs.readFileSync(cfg.profile, 'utf8'));
    const caURL = ccp.certificateAuthorities[cfg.caName]?.url;
    if (!caURL) throw new Error(`CA URL missing for ${cfg.caName}`);
    
    const ca = new FabricCAServices(caURL);
    const wallet = await Wallets.newFileSystemWallet(WALLET_PATH);
    const adminLabel = `${org}-admin`;
    const userLabel = `${org}-${userName}`;
    
    if (await wallet.get(userLabel)) { 
      console.log(`✅ User ${userLabel} exists.`); 
      return; 
    }
    
    const adminIdentity = await wallet.get(adminLabel);
    if (!adminIdentity) { 
      console.error(`⚠️ Admin ${adminLabel} missing. Run 'enroll' first.`); 
      return; 
    }
    
    const provider = wallet.getProviderRegistry().getProvider(adminIdentity.type);
    const adminUser = await provider.getUserContext(adminIdentity, adminLabel);
    
    console.log(`Registering ${userLabel}...`);
    const secret = await ca.register({ 
      enrollmentID: userLabel, 
      affiliation: '', 
      role: 'client', 
      maxEnrollments: -1 
    }, adminUser);
    
    console.log(`Enrolling ${userLabel}...`);
    const enrollment = await ca.enroll({ 
      enrollmentID: userLabel, 
      enrollmentSecret: secret 
    });
    
    const identity = { 
      credentials: { 
        certificate: enrollment.certificate, 
        privateKey: enrollment.key.toBytes() 
      }, 
      mspId: cfg.mspId, 
      type: 'X.509' 
    };
    
    await wallet.put(userLabel, identity);
    console.log(`✅ Registered & enrolled ${userLabel}.`);
  } catch (error) { 
    console.error(`FAIL register ${userName} for ${org}: ${error}`); 
    process.exit(1); 
  }
}

async function invoke(org, userName, func, ...args) {
  const cfg = getOrgConfig(org);
  if (!fs.existsSync(cfg.profile)) throw new Error(`Profile missing: ${cfg.profile}`);
  
  const ccp = JSON.parse(fs.readFileSync(cfg.profile, 'utf8'));
  const wallet = await Wallets.newFileSystemWallet(WALLET_PATH);
  const label = `${org}-${userName}`;
  const identity = await wallet.get(label);
  
  if (!identity) { 
    console.error(`⚠️ ID ${label} missing. Run 'register' first.`); 
    return; 
  }
  
  const gateway = new Gateway();
  try {
    console.log(`Connecting as ${label}...`);
    await gateway.connect(ccp, { 
      wallet, 
      identity: label, 
      discovery: { enabled: true, asLocalhost: true } 
    });
    
    const network = await gateway.getNetwork(CHANNEL_NAME);
    const contract = network.getContract(CHAINCODE_NAME);
    
    console.log(`🚀 Invoking ${func}(${args.join(', ')}) as ${label}...`);
    const result = await contract.submitTransaction(func, ...args);
    console.log(`✅ Tx successful.`);
    
    if (result && result.length > 0) {
      try { 
        const json = JSON.parse(result.toString()); 
        console.log("Result:", JSON.stringify(json, null, 2)); 
      } catch { 
        console.log("Result(raw):", result.toString()); 
      }
    } else { 
      console.log("Result: (None)"); 
    }
  } catch (error) {
       let detail = error.message;
       if (error.message.includes('message=')) {
         detail = error.message.split('message=')[1].split(',')[0].trim();
       }
       console.error(`❌ FAIL invoke ${func}: ${detail}`);
  } finally {
      if (gateway?.disconnect) gateway.disconnect();
      console.log(`Disconnected.`);
  }
}

// --- CLI Interface ---
const org = process.argv[2];
const action = process.argv[3];
const userArg = process.argv[4];
const funcOrUserId = process.argv[5];
const args = process.argv.slice(6);

(async () => {
  try {
    if (!org || !action) { 
      throw new Error("Org and Action required."); 
    }

    if (action === 'enroll') {
      await enrollAdmin(org);
    } else if (action === 'register') {
      const userToRegister = userArg;
      if (!userToRegister) throw new Error("Username required for register action.");
      await registerUser(org, userToRegister);
    } else if (action === 'invoke') {
      const invokeUser = userArg || 'user1';
      const func = funcOrUserId;
      if (!func) throw new Error("Function name required for invoke action.");
      await invoke(org, invokeUser, func, ...args);
    } else {
      console.log(`
Usage:
  node sdk.js <org> <action> [user] [func/userId] [args...]

Examples:
  node sdk.js prosumer enroll
  node sdk.js prosumer register user1
  node sdk.js regulator invoke user1 RegisterUser prosumer-001 "Acme Solar" PROSUMER
  node sdk.js consumer invoke user1 CreateRequest req-001 consumer-001 ev-001 10 50.00
`);
       throw new Error(`Unknown action: ${action}`);
    }
  } catch (e) {
    console.error('❌ SDK Error:', e.message);
    process.exit(1);
  }
})();