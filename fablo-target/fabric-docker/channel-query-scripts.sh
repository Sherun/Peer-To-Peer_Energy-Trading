#!/usr/bin/env bash

source "$FABLO_NETWORK_ROOT/fabric-docker/scripts/channel-query-functions.sh"

set -eu

channelQuery() {
  if [ "$#" -eq 1 ]; then
    printChannelsHelp

  elif [ "$1" = "list" ] && [ "$2" = "prosumers" ] && [ "$3" = "peer0" ]; then

    peerChannelList "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041"

  elif
    [ "$1" = "list" ] && [ "$2" = "evowners" ] && [ "$3" = "peer0" ]
  then

    peerChannelList "cli.ev.energy.com" "peer0.ev.energy.com:7061"

  elif
    [ "$1" = "list" ] && [ "$2" = "regulator" ] && [ "$3" = "peer0" ]
  then

    peerChannelList "cli.regulator.energy.com" "peer0.regulator.energy.com:7081"

  elif

    [ "$1" = "getinfo" ] && [ "$2" = "energychannel" ] && [ "$3" = "prosumers" ] && [ "$4" = "peer0" ]
  then

    peerChannelGetInfo "energychannel" "cli.prosumer.energy.com" "peer0.prosumer.energy.com:7041"

  elif [ "$1" = "fetch" ] && [ "$2" = "config" ] && [ "$3" = "energychannel" ] && [ "$4" = "prosumers" ] && [ "$5" = "peer0" ]; then
    TARGET_FILE=${6:-"$channel-config.json"}

    peerChannelFetchConfig "energychannel" "cli.prosumer.energy.com" "$TARGET_FILE" "peer0.prosumer.energy.com:7041"

  elif [ "$1" = "fetch" ] && [ "$3" = "energychannel" ] && [ "$4" = "prosumers" ] && [ "$5" = "peer0" ]; then
    BLOCK_NAME=$2
    TARGET_FILE=${6:-"$BLOCK_NAME.block"}

    peerChannelFetchBlock "energychannel" "cli.prosumer.energy.com" "${BLOCK_NAME}" "peer0.prosumer.energy.com:7041" "$TARGET_FILE"

  elif
    [ "$1" = "getinfo" ] && [ "$2" = "energychannel" ] && [ "$3" = "evowners" ] && [ "$4" = "peer0" ]
  then

    peerChannelGetInfo "energychannel" "cli.ev.energy.com" "peer0.ev.energy.com:7061"

  elif [ "$1" = "fetch" ] && [ "$2" = "config" ] && [ "$3" = "energychannel" ] && [ "$4" = "evowners" ] && [ "$5" = "peer0" ]; then
    TARGET_FILE=${6:-"$channel-config.json"}

    peerChannelFetchConfig "energychannel" "cli.ev.energy.com" "$TARGET_FILE" "peer0.ev.energy.com:7061"

  elif [ "$1" = "fetch" ] && [ "$3" = "energychannel" ] && [ "$4" = "evowners" ] && [ "$5" = "peer0" ]; then
    BLOCK_NAME=$2
    TARGET_FILE=${6:-"$BLOCK_NAME.block"}

    peerChannelFetchBlock "energychannel" "cli.ev.energy.com" "${BLOCK_NAME}" "peer0.ev.energy.com:7061" "$TARGET_FILE"

  elif
    [ "$1" = "getinfo" ] && [ "$2" = "energychannel" ] && [ "$3" = "regulator" ] && [ "$4" = "peer0" ]
  then

    peerChannelGetInfo "energychannel" "cli.regulator.energy.com" "peer0.regulator.energy.com:7081"

  elif [ "$1" = "fetch" ] && [ "$2" = "config" ] && [ "$3" = "energychannel" ] && [ "$4" = "regulator" ] && [ "$5" = "peer0" ]; then
    TARGET_FILE=${6:-"$channel-config.json"}

    peerChannelFetchConfig "energychannel" "cli.regulator.energy.com" "$TARGET_FILE" "peer0.regulator.energy.com:7081"

  elif [ "$1" = "fetch" ] && [ "$3" = "energychannel" ] && [ "$4" = "regulator" ] && [ "$5" = "peer0" ]; then
    BLOCK_NAME=$2
    TARGET_FILE=${6:-"$BLOCK_NAME.block"}

    peerChannelFetchBlock "energychannel" "cli.regulator.energy.com" "${BLOCK_NAME}" "peer0.regulator.energy.com:7081" "$TARGET_FILE"

  else

    echo "$@"
    echo "$1, $2, $3, $4, $5, $6, $7, $#"
    printChannelsHelp
  fi

}

printChannelsHelp() {
  echo "Channel management commands:"
  echo ""

  echo "fablo channel list prosumers peer0"
  echo -e "\t List channels on 'peer0' of 'Prosumers'".
  echo ""

  echo "fablo channel list evowners peer0"
  echo -e "\t List channels on 'peer0' of 'EVOwners'".
  echo ""

  echo "fablo channel list regulator peer0"
  echo -e "\t List channels on 'peer0' of 'Regulator'".
  echo ""

  echo "fablo channel getinfo energychannel prosumers peer0"
  echo -e "\t Get channel info on 'peer0' of 'Prosumers'".
  echo ""
  echo "fablo channel fetch config energychannel prosumers peer0 [file-name.json]"
  echo -e "\t Download latest config block and save it. Uses first peer 'peer0' of 'Prosumers'".
  echo ""
  echo "fablo channel fetch <newest|oldest|block-number> energychannel prosumers peer0 [file name]"
  echo -e "\t Fetch a block with given number and save it. Uses first peer 'peer0' of 'Prosumers'".
  echo ""

  echo "fablo channel getinfo energychannel evowners peer0"
  echo -e "\t Get channel info on 'peer0' of 'EVOwners'".
  echo ""
  echo "fablo channel fetch config energychannel evowners peer0 [file-name.json]"
  echo -e "\t Download latest config block and save it. Uses first peer 'peer0' of 'EVOwners'".
  echo ""
  echo "fablo channel fetch <newest|oldest|block-number> energychannel evowners peer0 [file name]"
  echo -e "\t Fetch a block with given number and save it. Uses first peer 'peer0' of 'EVOwners'".
  echo ""

  echo "fablo channel getinfo energychannel regulator peer0"
  echo -e "\t Get channel info on 'peer0' of 'Regulator'".
  echo ""
  echo "fablo channel fetch config energychannel regulator peer0 [file-name.json]"
  echo -e "\t Download latest config block and save it. Uses first peer 'peer0' of 'Regulator'".
  echo ""
  echo "fablo channel fetch <newest|oldest|block-number> energychannel regulator peer0 [file name]"
  echo -e "\t Fetch a block with given number and save it. Uses first peer 'peer0' of 'Regulator'".
  echo ""

}
