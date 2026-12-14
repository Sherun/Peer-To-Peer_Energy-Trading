#!/usr/bin/env bash

generateArtifacts() {
  printHeadline "Generating basic configs" "U1F913"

  printItalics "Generating crypto material for Orderer" "U1F512"
  certsGenerate "$FABLO_NETWORK_ROOT/fabric-config" "crypto-config-orderer.yaml" "peerOrganizations/orderer.energy.com" "$FABLO_NETWORK_ROOT/fabric-config/crypto-config/"

  printItalics "Generating crypto material for Prosumers" "U1F512"
  certsGenerate "$FABLO_NETWORK_ROOT/fabric-config" "crypto-config-prosumers.yaml" "peerOrganizations/prosumer.energy.com" "$FABLO_NETWORK_ROOT/fabric-config/crypto-config/"

  printItalics "Generating crypto material for EVOwners" "U1F512"
  certsGenerate "$FABLO_NETWORK_ROOT/fabric-config" "crypto-config-evowners.yaml" "peerOrganizations/ev.energy.com" "$FABLO_NETWORK_ROOT/fabric-config/crypto-config/"

  printItalics "Generating crypto material for Regulator" "U1F512"
  certsGenerate "$FABLO_NETWORK_ROOT/fabric-config" "crypto-config-regulator.yaml" "peerOrganizations/regulator.energy.com" "$FABLO_NETWORK_ROOT/fabric-config/crypto-config/"

  printItalics "Generating genesis block for group group1" "U1F3E0"
  genesisBlockCreate "$FABLO_NETWORK_ROOT/fabric-config" "$FABLO_NETWORK_ROOT/fabric-config/config" "Group1Genesis"

  # Create directories to avoid permission errors on linux
  mkdir -p "$FABLO_NETWORK_ROOT/fabric-config/chaincode-packages"
  mkdir -p "$FABLO_NETWORK_ROOT/fabric-config/config"
}

startNetwork() {
  printHeadline "Starting network" "U1F680"
  (cd "$FABLO_NETWORK_ROOT"/fabric-docker && docker compose up -d)
  sleep 4
}

generateChannelsArtifacts() {
  printHeadline "Generating config for 'energychannel'" "U1F913"
  createChannelTx "energychannel" "$FABLO_NETWORK_ROOT/fabric-config" "Energychannel" "$FABLO_NETWORK_ROOT/fabric-config/config"
}

installChannels() {
  printHeadline "Creating 'energychannel' on Prosumers/peer0" "U1F63B"
  docker exec -i cli.prosumer.energy.com bash -c "source scripts/channel_fns.sh; createChannelAndJoin 'energychannel' 'ProsumersMSP' 'peer0.prosumer.energy.com:7041' 'crypto/users/Admin@prosumer.energy.com/msp' 'orderer0.group1.orderer.energy.com:7030';"

  printItalics "Joining 'energychannel' on EVOwners/peer0" "U1F638"
  docker exec -i cli.ev.energy.com bash -c "source scripts/channel_fns.sh; fetchChannelAndJoin 'energychannel' 'EVOwnersMSP' 'peer0.ev.energy.com:7061' 'crypto/users/Admin@ev.energy.com/msp' 'orderer0.group1.orderer.energy.com:7030';"
  printItalics "Joining 'energychannel' on Regulator/peer0" "U1F638"
  docker exec -i cli.regulator.energy.com bash -c "source scripts/channel_fns.sh; fetchChannelAndJoin 'energychannel' 'RegulatorMSP' 'peer0.regulator.energy.com:7081' 'crypto/users/Admin@regulator.energy.com/msp' 'orderer0.group1.orderer.energy.com:7030';"
}

installChaincodes() {
  if [ -n "$(ls "$CHAINCODES_BASE_DIR/./chaincodes/energycc")" ]; then
    local version="1.0"
    printHeadline "Packaging chaincode 'energycc'" "U1F60E"
    chaincodeBuild "energycc" "node" "$CHAINCODES_BASE_DIR/./chaincodes/energycc" "16"
    chaincodePackage "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" "node" printHeadline "Installing 'energycc' for Prosumers" "U1F60E"
    chaincodeInstall "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" ""
    chaincodeApprove "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
    printHeadline "Installing 'energycc' for EVOwners" "U1F60E"
    chaincodeInstall "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energycc" "$version" ""
    chaincodeApprove "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
    printHeadline "Installing 'energycc' for Regulator" "U1F60E"
    chaincodeInstall "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energycc" "$version" ""
    chaincodeApprove "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
    printItalics "Committing chaincode 'energycc' on channel 'energychannel' as 'Prosumers'" "U1F618"
    chaincodeCommit "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "peer0.prosumer.energy.com:7041,peer0.ev.energy.com:7061,peer0.regulator.energy.com:7081" "" ""
  else
    echo "Warning! Skipping chaincode 'energycc' installation. Chaincode directory is empty."
    echo "Looked in dir: '$CHAINCODES_BASE_DIR/./chaincodes/energycc'"
  fi

}

installChaincode() {
  local chaincodeName="$1"
  if [ -z "$chaincodeName" ]; then
    echo "Error: chaincode name is not provided"
    exit 1
  fi

  local version="$2"
  if [ -z "$version" ]; then
    echo "Error: chaincode version is not provided"
    exit 1
  fi

  if [ "$chaincodeName" = "energycc" ]; then
    if [ -n "$(ls "$CHAINCODES_BASE_DIR/./chaincodes/energycc")" ]; then
      printHeadline "Packaging chaincode 'energycc'" "U1F60E"
      chaincodeBuild "energycc" "node" "$CHAINCODES_BASE_DIR/./chaincodes/energycc" "16"
      chaincodePackage "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" "node" printHeadline "Installing 'energycc' for Prosumers" "U1F60E"
      chaincodeInstall "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" ""
      chaincodeApprove "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printHeadline "Installing 'energycc' for EVOwners" "U1F60E"
      chaincodeInstall "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energycc" "$version" ""
      chaincodeApprove "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printHeadline "Installing 'energycc' for Regulator" "U1F60E"
      chaincodeInstall "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energycc" "$version" ""
      chaincodeApprove "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printItalics "Committing chaincode 'energycc' on channel 'energychannel' as 'Prosumers'" "U1F618"
      chaincodeCommit "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "peer0.prosumer.energy.com:7041,peer0.ev.energy.com:7061,peer0.regulator.energy.com:7081" "" ""

    else
      echo "Warning! Skipping chaincode 'energycc' install. Chaincode directory is empty."
      echo "Looked in dir: '$CHAINCODES_BASE_DIR/./chaincodes/energycc'"
    fi
  fi
}

runDevModeChaincode() {
  local chaincodeName=$1
  if [ -z "$chaincodeName" ]; then
    echo "Error: chaincode name is not provided"
    exit 1
  fi

  if [ "$chaincodeName" = "energycc" ]; then
    local version="1.0"
    printHeadline "Approving 'energycc' for Prosumers (dev mode)" "U1F60E"
    chaincodeApprove "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "1.0" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "" ""
    printHeadline "Approving 'energycc' for EVOwners (dev mode)" "U1F60E"
    chaincodeApprove "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energychannel" "energycc" "1.0" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "" ""
    printHeadline "Approving 'energycc' for Regulator (dev mode)" "U1F60E"
    chaincodeApprove "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energychannel" "energycc" "1.0" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "" ""
    printItalics "Committing chaincode 'energycc' on channel 'energychannel' as 'Prosumers' (dev mode)" "U1F618"
    chaincodeCommit "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "1.0" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "peer0.prosumer.energy.com:7041,peer0.ev.energy.com:7061,peer0.regulator.energy.com:7081" "" ""

  fi
}

upgradeChaincode() {
  local chaincodeName="$1"
  if [ -z "$chaincodeName" ]; then
    echo "Error: chaincode name is not provided"
    exit 1
  fi

  local version="$2"
  if [ -z "$version" ]; then
    echo "Error: chaincode version is not provided"
    exit 1
  fi

  if [ "$chaincodeName" = "energycc" ]; then
    if [ -n "$(ls "$CHAINCODES_BASE_DIR/./chaincodes/energycc")" ]; then
      printHeadline "Packaging chaincode 'energycc'" "U1F60E"
      chaincodeBuild "energycc" "node" "$CHAINCODES_BASE_DIR/./chaincodes/energycc" "16"
      chaincodePackage "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" "node" printHeadline "Installing 'energycc' for Prosumers" "U1F60E"
      chaincodeInstall "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energycc" "$version" ""
      chaincodeApprove "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printHeadline "Installing 'energycc' for EVOwners" "U1F60E"
      chaincodeInstall "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energycc" "$version" ""
      chaincodeApprove "cli.ev.energy.com" "peer0.ev.energy.com:7061" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printHeadline "Installing 'energycc' for Regulator" "U1F60E"
      chaincodeInstall "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energycc" "$version" ""
      chaincodeApprove "cli.regulator.energy.com" "peer0.regulator.energy.com:7081" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "" "node" ""
      printItalics "Committing chaincode 'energycc' on channel 'energychannel' as 'Prosumers'" "U1F618"
      chaincodeCommit "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041" "energychannel" "energycc" "$version" "orderer0.group1.orderer.energy.com:7030" "" "false" "" "peer0.prosumer.energy.com:7041,peer0.ev.energy.com:7061,peer0.regulator.energy.com:7081" "" ""

    else
      echo "Warning! Skipping chaincode 'energycc' upgrade. Chaincode directory is empty."
      echo "Looked in dir: '$CHAINCODES_BASE_DIR/./chaincodes/energycc'"
    fi
  fi
}

notifyOrgsAboutChannels() {

  printHeadline "Creating new channel config blocks" "U1F537"
  createNewChannelUpdateTx "energychannel" "ProsumersMSP" "Energychannel" "$FABLO_NETWORK_ROOT/fabric-config" "$FABLO_NETWORK_ROOT/fabric-config/config"
  createNewChannelUpdateTx "energychannel" "EVOwnersMSP" "Energychannel" "$FABLO_NETWORK_ROOT/fabric-config" "$FABLO_NETWORK_ROOT/fabric-config/config"
  createNewChannelUpdateTx "energychannel" "RegulatorMSP" "Energychannel" "$FABLO_NETWORK_ROOT/fabric-config" "$FABLO_NETWORK_ROOT/fabric-config/config"

  printHeadline "Notyfing orgs about channels" "U1F4E2"
  notifyOrgAboutNewChannel "energychannel" "ProsumersMSP" "cli.prosumer.energy.com" "peer0.prosumer.energy.com" "orderer0.group1.orderer.energy.com:7030"
  notifyOrgAboutNewChannel "energychannel" "EVOwnersMSP" "cli.ev.energy.com" "peer0.ev.energy.com" "orderer0.group1.orderer.energy.com:7030"
  notifyOrgAboutNewChannel "energychannel" "RegulatorMSP" "cli.regulator.energy.com" "peer0.regulator.energy.com" "orderer0.group1.orderer.energy.com:7030"

  printHeadline "Deleting new channel config blocks" "U1F52A"
  deleteNewChannelUpdateTx "energychannel" "ProsumersMSP" "cli.prosumer.energy.com"
  deleteNewChannelUpdateTx "energychannel" "EVOwnersMSP" "cli.ev.energy.com"
  deleteNewChannelUpdateTx "energychannel" "RegulatorMSP" "cli.regulator.energy.com"

}

printStartSuccessInfo() {
  printHeadline "Done! Enjoy your fresh network" "U1F984"
}

stopNetwork() {
  printHeadline "Stopping network" "U1F68F"
  (cd "$FABLO_NETWORK_ROOT"/fabric-docker && docker compose stop)
  sleep 4
}

networkDown() {
  printf "Removing chaincode containers & images... \U1F5D1 \n"
  for container in $(docker ps -a | grep "peer0.prosumer.energy.com-energycc" | awk '{print $1}'); do
    echo "Removing container $container..."
    docker rm -f "$container" || echo "docker rm of $container failed. Check if all fabric dockers properly was deleted"
  done
  for image in $(docker images "peer0.prosumer.energy.com-energycc*" -q); do
    echo "Removing image $image..."
    docker rmi "$image" || echo "docker rmi of $image failed. Check if all fabric dockers properly was deleted"
  done
  for container in $(docker ps -a | grep "peer0.ev.energy.com-energycc" | awk '{print $1}'); do
    echo "Removing container $container..."
    docker rm -f "$container" || echo "docker rm of $container failed. Check if all fabric dockers properly was deleted"
  done
  for image in $(docker images "peer0.ev.energy.com-energycc*" -q); do
    echo "Removing image $image..."
    docker rmi "$image" || echo "docker rmi of $image failed. Check if all fabric dockers properly was deleted"
  done
  for container in $(docker ps -a | grep "peer0.regulator.energy.com-energycc" | awk '{print $1}'); do
    echo "Removing container $container..."
    docker rm -f "$container" || echo "docker rm of $container failed. Check if all fabric dockers properly was deleted"
  done
  for image in $(docker images "peer0.regulator.energy.com-energycc*" -q); do
    echo "Removing image $image..."
    docker rmi "$image" || echo "docker rmi of $image failed. Check if all fabric dockers properly was deleted"
  done

  printHeadline "Destroying network" "U1F916"
  (cd "$FABLO_NETWORK_ROOT"/fabric-docker && docker compose down)

  printf "Removing generated configs... \U1F5D1 \n"
  rm -rf "$FABLO_NETWORK_ROOT/fabric-config/config"
  rm -rf "$FABLO_NETWORK_ROOT/fabric-config/crypto-config"
  rm -rf "$FABLO_NETWORK_ROOT/fabric-config/chaincode-packages"

  printHeadline "Done! Network was purged" "U1F5D1"
}
