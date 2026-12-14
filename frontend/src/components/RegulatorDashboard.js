import React, { useState, useEffect } from 'react';
import { Card, Table, message, Tabs, Tag, Spin, Row, Col, Form, Input, Select, Button, Typography } from 'antd';
import { UserAddOutlined, AuditOutlined } from '@ant-design/icons';
import * as api from '../api';

const { TabPane } = Tabs;
const { Option } = Select;
const { Title } = Typography;
const formatLKR = (value) => value != null ? `Rs. ${Number(value).toFixed(2)}` : 'N/A';
const INITIAL_BALANCE = 5000.00;

const RegulatorDashboard = () => {
  const [data, setData] = useState({ trades: [], requests: [], meters: [], evs: [], users: [] });
  const [loadingData, setLoadingData] = useState(true);
  const [loadingRegister, setLoadingRegister] = useState(false);
  const [registerForm] = Form.useForm();

  const fetchData = async () => {
    try {
      const [trades, requests, meters, evs, users] = await Promise.all([
        api.getAssetsByType('TRADE'),
        api.getAssetsByType('REQUEST'),
        api.getAssetsByType('METER'),
        api.getAssetsByType('EV'),
        api.getAssetsByType('USER'),
      ]);
      setData({ trades, requests, meters, evs, users });
    } catch (error) {
       console.error("Regulator fetch error:", error);
    }
    if (loadingData) setLoadingData(false);
  };

  useEffect(() => {
      setLoadingData(true);
      fetchData();
      const interval = setInterval(fetchData, 7000);
      return () => clearInterval(interval);
  }, []);

  const handleRegisterUser = async (values) => {
    setLoadingRegister(true);
    try {
      await api.registerUser(values.userId, values.name, values.role);
      message.success(`User ${values.userId} registered! Bal: ${formatLKR(INITIAL_BALANCE)}`);
      registerForm.resetFields();
      fetchData();
    } catch (error) { 
      message.error(`Register FAIL: ${error.message}`); 
    }
    setLoadingRegister(false);
  };

  const tradeCols = [
    { title: 'ID', dataIndex: 'tradeId', key: 'id', render:(id)=>id.slice(-6), sorter:(a,b)=>a.tradeId.localeCompare(b.tradeId) },
    { title: 'Mode', dataIndex: 'mode', key: 'mode', render: (m)=><Tag color={m==='AUTO'?'blue':'green'}>{m}</Tag>, filters:[{text:'AUTO',value:'AUTO'},{text:'MANUAL',value:'MANUAL'}], onFilter:(v,r)=>r.mode===v },
    { title: 'Pros', dataIndex: 'prosumerId', key: 'pros' },
    { title: 'Cons', dataIndex: 'consumerId', key: 'cons' },
    { title: 'kWh', dataIndex: 'energyKwh', key: 'kwh', sorter:(a,b)=>a.energyKwh-b.energyKwh },
    { title: 'Cost (LKR)', dataIndex: 'totalPrice', key: 'cost', render: formatLKR, sorter:(a,b)=>a.totalPrice-b.totalPrice },
    { title: 'Time', dataIndex: 'completedAt', key: 'time', render: (ts) => new Date(ts).toLocaleString(), sorter:(a,b)=>new Date(a.completedAt)-new Date(b.completedAt) }
  ];

  const reqCols = [
    { title: 'ID', dataIndex: 'requestId', key: 'id', render:(id)=>id.slice(-6) },
    { title: 'Cons', dataIndex: 'consumerId', key: 'cons' },
    { title: 'kWh', dataIndex: 'amountKwh', key: 'kwh' },
    { title: 'Max Price (LKR)', dataIndex: 'maxPricePerKwh', key: 'price', render: formatLKR },
    { title: 'Status', dataIndex: 'status', key: 'stat', render: (s) => (<Tag color={s==='PENDING'?'processing':s==='FULFILLED'?'success':s==='REJECTED'?'error':'default'}>{s}</Tag>), filters:[{text:'PENDING',value:'PENDING'},{text:'FULFILLED',value:'FULFILLED'}, {text:'REJECTED', value:'REJECTED'}], onFilter:(v,r)=>r.status===v },
    { title: 'TradeID', dataIndex: 'tradeId', key: 'tid', render: (id) => id?id.slice(-6):'-' }
  ];

  const meterCols = [
    { title: 'ID', dataIndex: 'meterId', key: 'id' },
    { title: 'Surplus', dataIndex: 'surplusKwh', key: 'surp', render:(v)=>`${v.toFixed(1)}kWh` },
    { title: 'BESS', dataIndex: 'bessAvailable', key: 'bess', render:(v)=>`${v.toFixed(1)}kWh` },
    { title: 'SoC', dataIndex: 'socLevel', key: 'soc', render: (v) => v!=null?`${(v*100).toFixed(0)}%`:'-' },
    { title: 'Type', dataIndex: 'stationType', key: 'type' },
    { title: 'Speed', dataIndex: 'stationSpeedKw', key: 'spd', render: (v)=>v!=null?`${v}kW`:'-'},
    { title: 'Slots', dataIndex: 'stationSlotsAvailable', key: 'slots' },
    { title: 'Price (LKR)', dataIndex: 'offeredPriceLkr', key: 'oprice', render: formatLKR },
    { title: 'Updated', dataIndex: 'lastUpdated', key: 'upd', render: (ts) => new Date(ts).toLocaleString(), sorter:(a,b)=>new Date(a.lastUpdated)-new Date(b.lastUpdated) }
  ];

  const evCols = [
    { title: 'ID', dataIndex: 'evId', key: 'id' },
    { title: 'Demand', dataIndex: 'demandKwh', key: 'dem', render:(v)=>`${v.toFixed(1)}kWh` },
    { title: 'SoC', dataIndex: 'socLevel', key: 'soc', render: (v) => v!=null?`${(v*100).toFixed(0)}%`:'-' },
    { title: 'Range', dataIndex: 'estimatedRangeKm', key: 'range', render: (v)=>v!=null?`${v}km`:'-'},
    { title: 'Loc', dataIndex: 'location', key: 'loc' },
    { title: 'Updated', dataIndex: 'lastUpdated', key: 'upd', render: (ts) => new Date(ts).toLocaleString(), sorter:(a,b)=>new Date(a.lastUpdated)-new Date(b.lastUpdated) }
  ];

  const userCols = [
    { title: 'ID', dataIndex: 'userId', key: 'id', sorter:(a,b)=>a.userId.localeCompare(b.userId)},
    { title: 'Name', dataIndex: 'name', key: 'name'},
    { title: 'Role', dataIndex: 'role', key: 'role', filters:[{text:'CONSUMER',value:'CONSUMER'},{text:'PROSUMER',value:'PROSUMER'}, {text:'REGULATOR', value:'REGULATOR'}], onFilter:(v,r)=>r.role===v, render: (r)=><Tag color={r==='CONSUMER'?'blue':r==='PROSUMER'?'green':'gold'}>{r}</Tag> },
    { title: 'Balance (LKR)', dataIndex: 'balanceLkr', key: 'bal', render: formatLKR, sorter:(a,b)=>a.balanceLkr-b.balanceLkr },
    { title: 'Created', dataIndex: 'createdAt', key: 'crt', render: (ts) => new Date(ts).toLocaleString() }
  ];

  return (
    <Row gutter={[24, 24]}>
        <Col span={24}>
          <Card size="small" title={<><UserAddOutlined/> Register New User</>}>
            <Form form={registerForm} layout="inline" onFinish={handleRegisterUser} initialValues={{ role: 'CONSUMER' }}>
                <Form.Item name="userId" label="User ID" rules={[{ required: true, message:'Required' }]}>
                  <Input placeholder="e.g., consumer-002"/>
                </Form.Item>
                <Form.Item name="name" label="Full Name" rules={[{ required: true, message:'Required' }]}>
                  <Input placeholder="e.g., John Doe"/>
                </Form.Item>
                <Form.Item name="role" label="Role" rules={[{ required: true, message:'Required' }]}>
                  <Select style={{width:120}}>
                    <Option value="CONSUMER">Consumer</Option>
                    <Option value="PROSUMER">Prosumer</Option>
                  </Select>
                </Form.Item>
                <Form.Item>
                  <Button type="primary" htmlType="submit" loading={loadingRegister}>
                    Register User
                  </Button>
                </Form.Item>
            </Form>
          </Card>
        </Col>

        <Col span={24}>
          <Card size="small" title={<><AuditOutlined/> Market Audit (Live)</>}>
            <Spin spinning={loadingData}>
              <Tabs defaultActiveKey="users" type="card" size="small">
                <TabPane tab={`Users (${data.users.length})`} key="users">
                  <Table dataSource={data.users} columns={userCols} rowKey="userId" size="small"/>
                </TabPane>
                <TabPane tab={`Trades (${data.trades.length})`} key="trades">
                  <Table dataSource={data.trades} columns={tradeCols} rowKey="tradeId" size="small"/>
                </TabPane>
                <TabPane tab={`Requests (${data.requests.length})`} key="requests">
                  <Table dataSource={data.requests} columns={reqCols} rowKey="requestId" size="small"/>
                </TabPane>
                <TabPane tab={`Meters (${data.meters.length})`} key="meters">
                  <Table dataSource={data.meters} columns={meterCols} rowKey="meterId" size="small"/>
                </TabPane>
                <TabPane tab={`EVs (${data.evs.length})`} key="evs">
                  <Table dataSource={data.evs} columns={evCols} rowKey="evId" size="small"/>
                </TabPane>
              </Tabs>
            </Spin>
          </Card>
        </Col>
    </Row>
  );
};

export default RegulatorDashboard;