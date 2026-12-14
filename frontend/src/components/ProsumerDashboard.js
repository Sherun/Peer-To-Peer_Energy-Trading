import React, { useState, useEffect } from 'react';
import { Card, Statistic, Row, Col, message, Table, Tag, Button, Spin } from 'antd';
import { WalletOutlined, ThunderboltOutlined, HistoryOutlined, InteractionOutlined } from '@ant-design/icons';
import { useUser } from '../App';
import * as api from '../api';

const formatLKR = (value) => value != null ? `Rs. ${Number(value).toFixed(2)}` : 'N/A';
const TOTAL_SLOTS = 2;

const ProsumerDashboard = () => {
  const user = useUser();
  const [trades, setTrades] = useState([]);
  const [meter, setMeter] = useState(null);
  const [pending, setPending] = useState([]);
  const [balance, setBalance] = useState(null);
  const [loadingData, setLoadingData] = useState(true);
  const [loadingAction, setLoadingAction] = useState(null);

  const fetchData = () => {
    Promise.all([
      api.getProsumerTrades(user.id),
      api.getAssetsByType('METER'),
      api.getPendingRequests(),
      api.getBalance(user.id)
    ]).then(([tradeData, allMeters, pendingData, balanceData]) => {
      setTrades(tradeData);
      setMeter(allMeters.find(m => m.meterId === user.id));
      setPending(pendingData);
      setBalance(balanceData.balanceLkr);
    }).catch(err => {
      console.error("Prosumer Dashboard fetch error:", err);
    }).finally(() => {
        if(loadingData) setLoadingData(false);
    });
  };

  useEffect(() => {
     if (user && user.id) {
        setLoadingData(true);
        fetchData();
        const interval = setInterval(fetchData, 7000);
        return () => clearInterval(interval);
     } else {
         console.warn("User ID missing");
         setLoadingData(false);
     }
  }, [user.id]);

  const handleAccept = async (req) => {
    const priceToAccept = req.maxPricePerKwh;
    setLoadingAction(req.requestId);
    try {
      await api.acceptRequest(req.requestId, user.id, priceToAccept);
      message.success(`Accepted ${req.requestId.slice(-6)}`);
      fetchData();
    } catch (error) {
      message.error(`Accept Failed: ${error.message}`);
      setLoadingAction(null);
    }
  };

  const totalEarned = trades.reduce((acc, trade) => acc + (trade.totalPrice || 0), 0);

  const salesColumns = [
    { title: 'ID', dataIndex: 'tradeId', key: 'id', render:(id)=>id.slice(-6) },
    { title: 'Cons', dataIndex: 'consumerId', key: 'cons' },
    { title: 'Mode', dataIndex: 'mode', key: 'mode', render: (m) => <Tag color={m === 'AUTO' ? 'processing' : 'success'}>{m}</Tag> },
    { title: 'kWh', dataIndex: 'energyKwh', key: 'kwh' },
    { title: 'Earned (LKR)', dataIndex: 'totalPrice', key: 'cost', render: formatLKR },
    { title: 'Time', dataIndex: 'completedAt', key: 'time', render: (ts) => new Date(ts).toLocaleString() }
  ];

  const pendingColumns = [
    { title: 'ID', dataIndex: 'requestId', key: 'id', render:(id)=>id.slice(-6) },
    { title: 'Cons', dataIndex: 'consumerId', key: 'cons' },
    { title: 'kWh', dataIndex: 'amountKwh', key: 'kwh' },
    { title: 'Max Price (LKR)', dataIndex: 'maxPricePerKwh', key: 'price', render: formatLKR },
    { 
      title: 'Action', 
      key: 'action', 
      render: (_, rec) => {
        const canFulfill = meter && 
          meter.stationSlotsAvailable > 0 && 
          (meter.surplusKwh + meter.bessAvailable) >= rec.amountKwh && 
          meter.socLevel >= 0.3;
        const alreadyProc = loadingAction === rec.requestId;
        
        return (
          <Button 
            type="primary" 
            size="small" 
            loading={alreadyProc} 
            onClick={() => handleAccept(rec)} 
            disabled={!canFulfill || alreadyProc}
            title={!canFulfill ? "Cannot fulfill" : ""}
          >
            Accept
          </Button>
        );
      }
    }
  ];

  return (
    <Spin spinning={loadingData && balance === null}>
      <Row gutter={[24, 24]}>
        <Col xs={24} md={12} lg={6}>
          <Card size="small" title={<><WalletOutlined/> Wallet</>}>
            <Statistic title="Balance" value={balance} precision={2} prefix="Rs. " loading={balance === null} />
          </Card>
        </Col>

        <Col xs={24} md={12} lg={6}>
          <Card size="small" title={<><HistoryOutlined/> Sales</>}>
            <Statistic title="Total Sales" value={trades.length}/>
            <Statistic title="Total Earned" value={totalEarned} precision={2} prefix="Rs. "/>
          </Card>
        </Col>

        <Col xs={24} md={12} lg={12}>
          <Card size="small" title={<><ThunderboltOutlined/> Station Status (Live)</>}>
            {meter ? (
              <Row gutter={16}>
                <Col span={8}>
                  <Statistic title="Surplus" value={meter.surplusKwh} precision={1} suffix="kWh"/>
                  <Statistic title="BESS" value={meter.bessAvailable} precision={1} suffix="kWh"/>
                  <Statistic title="SoC" value={meter.socLevel*100} precision={0} suffix="%"/>
                </Col>
                <Col span={8}>
                  <Statistic title="Type" value={meter.stationType}/>
                  <Statistic title="Speed" value={meter.stationSpeedKw} suffix="kW"/>
                  <Statistic title="Slots" value={`${meter.stationSlotsAvailable}/${TOTAL_SLOTS}`}/>
                </Col>
                <Col span={8}>
                  <Statistic title="Offering" value={meter.offeredPriceLkr} precision={2} prefix="Rs." suffix="/kWh"/>
                  <div style={{marginTop:'5px',fontSize:'11px',color:'#888'}}>
                    Updated: {new Date(meter.lastUpdated).toLocaleTimeString()}
                  </div>
                </Col>
              </Row>
            ) : <p>Waiting for meter data...</p>}
          </Card>
        </Col>

        <Col span={24}>
          <Card size="small" title={<><InteractionOutlined/> Pending Market Requests (Manual Accept)</>}>
            <Table 
              dataSource={pending} 
              columns={pendingColumns} 
              rowKey="requestId" 
              pagination={{pageSize:5}} 
              size="small" 
              loading={loadingData && pending.length===0 && balance!==null} 
              locale={{emptyText:'None'}}
            />
          </Card>
        </Col>

        <Col span={24}>
          <Card size="small" title="My Sales History (Manual & Auto)">
            <Table 
              dataSource={trades} 
              columns={salesColumns} 
              rowKey="tradeId" 
              size="small" 
              locale={{emptyText:'None'}} 
              loading={loadingData && trades.length===0 && balance!==null}
            />
          </Card>
        </Col>
      </Row>
    </Spin>
  );
};

export default ProsumerDashboard;