import React, { useState, createContext, useContext } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { Layout, Menu, Button, Card, Typography, Space, Avatar } from 'antd';
import { 
  ThunderboltOutlined, 
  UserOutlined, 
  LogoutOutlined,
  DashboardOutlined 
} from '@ant-design/icons';
import 'antd/dist/reset.css';

// Import dashboard components
import ConsumerDashboard from './components/ConsumerDashboard';
import ProsumerDashboard from './components/ProsumerDashboard';
import RegulatorDashboard from './components/RegulatorDashboard';

const { Header, Content, Footer } = Layout;
const { Title, Text } = Typography;

// Mock users - IDs must match users registered on ledger
const MOCK_USERS = {
  consumer: {
    id: 'consumer-001',
    name: 'Jane Doe (EV Owner)',
    email: 'jane@example.com',
    role: 'CONSUMER',
    evId: 'ev-001',
    avatar: '🚗'
  },
  prosumer: {
    id: 'prosumer-001',
    name: 'Acme Solar Farm',
    email: 'acme@example.com',
    role: 'PROSUMER',
    meterId: 'prosumer-001',
    avatar: '☀️'
  },
  regulator: {
    id: 'regulator-001',
    name: 'John Smith (Regulator)',
    email: 'john@regulator.gov',
    role: 'REGULATOR',
    avatar: '🏛️'
  }
};

// User Context
const UserContext = createContext(null);
export const useUser = () => {
  const context = useContext(UserContext);
  if (!context) {
    throw new Error('useUser must be used within UserProvider');
  }
  return context;
};

export default function App() {
  const [user, setUser] = useState(null);

  const handleLogin = (selectedUser) => {
    setUser(selectedUser);
    localStorage.setItem('currentUser', JSON.stringify(selectedUser));
  };

  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('currentUser');
  };

  // Load user from localStorage on mount
  React.useEffect(() => {
    const savedUser = localStorage.getItem('currentUser');
    if (savedUser) {
      try {
        setUser(JSON.parse(savedUser));
      } catch (error) {
        console.error('Failed to parse saved user:', error);
        localStorage.removeItem('currentUser');
      }
    }
  }, []);

  if (!user) {
    return <LoginPage onLogin={handleLogin} />;
  }

  return (
    <UserContext.Provider value={user}>
      <BrowserRouter>
        <Layout style={{ minHeight: '100vh' }}>
          <Header style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            padding: '0 24px', 
            alignItems: 'center',
            background: '#001529'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <ThunderboltOutlined style={{ fontSize: '28px', color: '#1890ff' }} />
              <Title level={4} style={{ color: 'white', margin: 0 }}>
                P2P Energy Trading (LKR)
              </Title>
            </div>

            <Menu 
              theme="dark" 
              mode="horizontal" 
              style={{ 
                flex: 1, 
                marginLeft: '24px',
                borderBottom: 'none',
                lineHeight: '64px',
                background: 'transparent'
              }} 
              selectedKeys={['dashboard']}
            >
              <Menu.Item key="dashboard" icon={<DashboardOutlined />}>
                <Link to="/">
                  {user.role === 'REGULATOR' ? 'Market Audit' : 'My Dashboard'}
                </Link>
              </Menu.Item>
            </Menu>

            <Space>
              <Avatar style={{ background: '#1890ff' }}>
                {user.avatar}
              </Avatar>
              <Text style={{ color: 'white' }}>{user.name}</Text>
              <Button 
                type="primary" 
                icon={<LogoutOutlined />}
                onClick={handleLogout}
              >
                Logout
              </Button>
            </Space>
          </Header>

          <Content style={{ padding: '24px 50px', background: '#f0f2f5' }}>
            <Routes>
              <Route path="/" element={
                user.role === 'CONSUMER' ? <ConsumerDashboard /> :
                user.role === 'PROSUMER' ? <ProsumerDashboard /> :
                <RegulatorDashboard />
              } />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </Content>

          <Footer style={{ textAlign: 'center', background: '#f0f2f5' }}>
            <Text type="secondary">
              P2P Energy Trading Platform ©{new Date().getFullYear()} | 
              Powered by Hyperledger Fabric
            </Text>
          </Footer>
        </Layout>
      </BrowserRouter>
    </UserContext.Provider>
  );
}

// Login Page Component
const LoginPage = ({ onLogin }) => {
  const [hoveredRole, setHoveredRole] = useState(null);

  const roleDescriptions = {
    consumer: {
      title: 'Consumer (EV Owner)',
      description: 'Buy energy for your electric vehicle',
      features: ['Create energy requests', 'View trade history', 'Track your balance']
    },
    prosumer: {
      title: 'Prosumer (Energy Seller)',
      description: 'Sell excess solar energy',
      features: ['Accept energy requests', 'Monitor your station', 'View earnings']
    },
    regulator: {
      title: 'Regulator (Market Overseer)',
      description: 'Monitor the energy trading market',
      features: ['Audit all trades', 'View market statistics', 'Register new users']
    }
  };

  return (
    <Layout style={{ 
      minHeight: '100vh', 
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#f0f2f5'
    }}>
      <div style={{ textAlign: 'center', maxWidth: '500px', width: '100%', padding: '24px' }}>
        <div style={{ marginBottom: '32px' }}>
          <ThunderboltOutlined style={{ fontSize: '64px', color: '#1890ff' }} />
          <Title level={2} style={{ marginTop: '16px' }}>
            P2P Energy Trading
          </Title>
          <Text type="secondary">
            Blockchain-powered peer-to-peer energy marketplace
          </Text>
        </div>

        <Card 
          title="Select Your Role" 
          style={{ 
            width: '100%',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {Object.entries(MOCK_USERS).map(([key, user]) => (
              <Button
                key={key}
                size="large"
                type={hoveredRole === key ? 'primary' : 'default'}
                block
                style={{ 
                  height: 'auto',
                  padding: '16px',
                  textAlign: 'left'
                }}
                onMouseEnter={() => setHoveredRole(key)}
                onMouseLeave={() => setHoveredRole(null)}
                onClick={() => onLogin(user)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Avatar size="large" style={{ background: '#1890ff' }}>
                    {user.avatar}
                  </Avatar>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 'bold', fontSize: '16px' }}>
                      {roleDescriptions[key].title}
                    </div>
                    <div style={{ fontSize: '12px', opacity: 0.8, marginTop: '4px' }}>
                      {roleDescriptions[key].description}
                    </div>
                  </div>
                </div>
              </Button>
            ))}
          </div>

          {hoveredRole && (
            <Card 
              size="small" 
              style={{ 
                marginTop: '16px',
                background: '#fafafa'
              }}
            >
              <Text strong>Features:</Text>
              <ul style={{ margin: '8px 0 0 0', paddingLeft: '20px' }}>
                {roleDescriptions[hoveredRole].features.map((feature, index) => (
                  <li key={index}>
                    <Text type="secondary">{feature}</Text>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </Card>

        <div style={{ marginTop: '24px' }}>
          <Text type="secondary" style={{ fontSize: '12px' }}>
            Demo Mode • All transactions are simulated
          </Text>
        </div>
      </div>
    </Layout>
  );
};