import React, { useState, useEffect } from 'react';
import { Card, Form, InputNumber, Button, Statistic, Row, Col, message, Table, Tag, List, Typography, Spin, Tooltip } from 'antd';
import { CarOutlined, WalletOutlined, ThunderboltOutlined, EnvironmentOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { useUser } from '../App';
import * as api from '../api';

const { Title, Text } = Typography;
const formatLKR = (value) => value != null ? `Rs. ${Number(value).toFixed(2)}` : 'N/A';
const MINIMUM_PRICE_LKR = 20.00;
const BASE_PRICE_PER_KWH_LKR = 25.00;

const estimateDynamicPrice = (basePriceLKR, meter, evDemand = 10) => {
    let p = +basePriceLKR;
    const now = new Date();
    const slstOffset = 5.5;
    const utcHours = now.getUTCHours();
    const slstHour = (utcHours + slstOffset) % 24;
    
    if (!meter) return basePriceLKR;
    
    if (meter.surplusKwh < evDemand) p *= 1.02;
    if (meter.socLevel < 0.3) p *= 1.05;
    if (meter.stationSlotsAvailable === 0) p *= 1.02;
    if (meter.surplusKwh > 15) p *= 0.98;
    
    if (slstHour >= 18.5 && slstHour <= 22.5) p *= 1.10;
    else if (slstHour >= 22.5 || slstHour <= 5.5) p *= 0.95;
    
    const finalEstPrice = Math.max(MINIMUM_PRICE_LKR, Math.min(p, meter.offeredPriceLkr));
    return Math.round(finalEstPrice * 100) / 100;
};

const ConsumerDashboard = () => {
  const user = useUser();
  const [form] = Form.useForm();
  const [loadingRequest, setLoadingRequest] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [balance, setBalance] = useState(null);
  const [evStatus, setEvStatus] = useState(null);
  const [availableStations, setAvailableStations] = useState([]);
  const [myTrades, setMyTrades] = useState([]);

  const fetchData = () => {
    Promise.all([
      api.getPendingRequests(),
      api.getBalance(user.id),
      api.getAssetsByType('EV'),
      api.getAssetsByType('METER'),
      api.getConsumerTrades(user.id)
    ]).then(([pending, balanceData, allEvs, allMeters, tradeData]) => {
      setPendingRequests(pending);
      setBalance(balanceData.balanceLkr);
      setEvStatus(allEvs.find(ev => ev.evId === user.evId));
      setAvailableStations(allMeters.filter(m => m.stationSlotsAvailable > 0));
      setMyTrades(tradeData);
    }).catch(err => {
      console.error("Consumer Dashboard fetch error:", err);
    }).finally(() => {
        if(loadingData) setLoadingData(false);
    });
  };

  useEffect(() => {
    if (user && user.id && user.evId) {
        setLoadingData(true);
        fetchData();
        const interval = setInterval(fetchData, 7000);
        return () => clearInterval(interval);
    } else {
        console.warn("User ID or EV ID missing");
        setLoadingData(false);
    }
  }, [user.id, user.evId]);

  const onFinish = async (values) => {
    if (!user?.id || !user?.evId) { 
      message.error("User info missing."); 
      return; 
    }
    setLoadingRequest(true);
    try {
      await api.createRequest(user.id, user.evId, values.amount, values.maxPrice);
      message.success('Request submitted!');
      form.resetFields();
      fetchData();
    } catch (error) { 
      message.error(`Request Failed: ${error.message}`); 
    }
    setLoadingRequest(false);
  };

  const pendingColumns = [
    { title: 'ID', dataIndex: 'requestId', key: 'id', render: (id) => id.slice(-6) },
    { title: 'kWh', dataIndex: 'amountKwh', key: 'kwh' },
    { title: 'Max Price', dataIndex: 'maxPricePerKwh', key: 'price', render: formatLKR },
    { title: 'Status', dataIndex: 'status', key: 'stat', render: (s) => <Tag color="blue">{s}</Tag> },
    { title: 'Created', dataIndex: 'createdAt', key: 'created', render: (ts) => new Date(ts).toLocaleTimeString() }
  ];

  const tradeColumns = [
    { title: 'ID', dataIndex: 'tradeId', key: 'id', render: (id) => id.slice(-6) },
    { title: 'From', dataIndex: 'prosumerId', key: 'pros' },
    { title: 'Mode', dataIndex: 'mode', key: 'mode', render: (m) => <Tag color={m === 'AUTO' ? 'blue' : 'green'}>{m}</Tag> },
    { title: 'kWh', dataIndex: 'energyKwh', key: 'kwh' },
    { title: 'Cost (LKR)', dataIndex: 'totalPrice', key: 'cost', render: formatLKR },
    { title: 'Completed', dataIndex: 'completedAt', key: 'completed', render: (ts) => new Date(ts).toLocaleString() }
  ];

  return (
    <Spin spinning={loadingData && balance === null}>
      <Row gutter={[24, 24]}>
        <Col xs={24} lg={8}>
          <Card size="small" title={<><WalletOutlined/> Wallet</>} style={{ marginBottom: 24 }}>
            <Statistic title="Balance" value={balance} precision={2} prefix="Rs. " loading={balance === null} />
          </Card>
          <Card size="small" title={<><CarOutlined/> EV Status (Live)</>}>
            {evStatus ? (
              <>
                <Statistic title="SoC" value={evStatus.socLevel * 100} precision={0} suffix="%"/>
                <Statistic title="Est. Range" value={evStatus.estimatedRangeKm} precision={0} suffix=" km"/>
                <Text type="secondary">Location: {evStatus.location}</Text><br/>
                <Text type="secondary">Updated: {new Date(evStatus.lastUpdated).toLocaleTimeString()}</Text>
              </>
            ) : <Text type="secondary">Waiting...</Text>}
          </Card>
        </Col>

        <Col xs={24} lg={8}>
          <Card size="small" title="Create Energy Request" style={{ marginBottom: 24 }}>
            <Text type="secondary" style={{ display: 'block', marginBottom: 10 }}>
              Minimum price is {formatLKR(MINIMUM_PRICE_LKR)}.
            </Text>
            <Form form={form} layout="vertical" onFinish={onFinish} initialValues={{ amount: 10, maxPrice: 45.00 }}>
              <Form.Item name="amount" label="Amount Needed (kWh)" rules={[{ required: true }]}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="maxPrice" label="Max Price/kWh (LKR)" rules={[{ required: true }]}>
                <InputNumber 
                  min={MINIMUM_PRICE_LKR} 
                  step={0.50} 
                  style={{ width: '100%' }} 
                  formatter={(v) => `Rs. ${v}`} 
                  parser={(v) => v.replace('Rs. ', '')}
                />
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" loading={loadingRequest} block>
                  Submit Request
                </Button>
              </Form.Item>
            </Form>
          </Card>

          <Card size="small" title={<><ThunderboltOutlined/> Available Stations (Live)</>} bodyStyle={{ padding: 0 }}>
            <List 
              itemLayout="horizontal" 
              dataSource={availableStations} 
              loading={loadingData && availableStations.length === 0}
              renderItem={station => {
                const estimatedPrice = estimateDynamicPrice(BASE_PRICE_PER_KWH_LKR, station, evStatus?.demandKwh);
                return (
                  <List.Item style={{padding: '8px 16px'}}>
                    <List.Item.Meta 
                      avatar={<ThunderboltOutlined style={{color: '#1890ff', fontSize: '18px'}}/>}
                      title={<>{station.meterId} <Tag>{station.stationType}-{station.stationSpeedKw}kW</Tag></>}
                      description={
                        <>
                          <Text strong style={{ fontSize: '1.1em', color: '#1890ff' }}>
                            {formatLKR(estimatedPrice)}/kWh
                          </Text>
                          <Tooltip title={`Prosumer asking: ${formatLKR(station.offeredPriceLkr)}`}>
                            <InfoCircleOutlined style={{ marginLeft: 5, color: 'rgba(0,0,0,.45)' }} />
                          </Tooltip>
                          <br/>
                          <Text type="secondary">
                            Slots: {station.stationSlotsAvailable} | 
                            Surplus: {station.surplusKwh.toFixed(1)}kWh | 
                            BESS: {station.bessAvailable.toFixed(1)}kWh
                          </Text>
                        </>
                      }
                    />
                  </List.Item>
                );
              }}
              locale={{ emptyText: 'No stations available' }}
            />
            <div style={{ padding: '8px 16px', borderTop: '1px solid #f0f0f0', background: '#fafafa' }}>
              <Title level={5} style={{marginBottom: '5px'}}>
                <EnvironmentOutlined/> Locations
              </Title>
              {availableStations.length > 0 ? (
                <ul>
                  {availableStations.map(s => (
                    <li key={s.meterId}>
                      <Text type="secondary">{s.meterId} - Colombo 07</Text>
                    </li>
                  ))}
                </ul>
              ) : <Text type="secondary">None</Text>}
            </div>
          </Card>
        </Col>

        <Col xs={24} lg={8}>
          <Card size="small" title="Your Pending Requests" style={{ marginBottom: 24 }}>
            <Table 
              dataSource={pendingRequests.filter(r => r.consumerId === user.id)} 
              columns={pendingColumns} 
              rowKey="requestId" 
              pagination={false} 
              size="small" 
              locale={{ emptyText: 'None' }} 
              loading={loadingData && pendingRequests.filter(r => r.consumerId === user.id).length === 0}
            />
          </Card>

          <Card size="small" title="Your Charging History">
            <Table 
              dataSource={myTrades} 
              columns={tradeColumns} 
              rowKey="tradeId" 
              pagination={{ pageSize: 5 }} 
              size="small" 
              locale={{ emptyText: 'None' }} 
              loading={loadingData && myTrades.length === 0}
            />
          </Card>
        </Col>
      </Row>
    </Spin>
  );
};

export default ConsumerDashboard;