import axios from 'axios';

const apiClient = axios.create({ 
  baseURL: process.env.REACT_APP_API_URL || 'http://localhost:5000/api',
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request interceptor
apiClient.interceptors.request.use(
  (config) => {
    if (process.env.NODE_ENV === 'development') {
      console.log(`[API] ${config.method.toUpperCase()} ${config.url}`, config.data || config.params);
    }
    return config;
  },
  (error) => {
    console.error('[API] Request error:', error);
    return Promise.reject(error);
  }
);

// Response interceptor
apiClient.interceptors.response.use(
  (response) => {
    if (process.env.NODE_ENV === 'development') {
      console.log(`[API] Response:`, response.data);
    }
    return response;
  },
  (error) => {
    console.error('[API] Response error:', error.response?.data || error.message);
    return Promise.reject(error);
  }
);

// Response handlers
const handleResponse = (res) => {
  if (res.data?.success) return res.data.data;
  throw new Error(res.data?.error || 'API error');
};

const handleError = (err) => {
  console.error('API Error:', err.response?.data || err.message);
  throw new Error(err.response?.data?.error || 'Network or API error');
};

// --- User Management ---
export const registerUser = (userId, name, role) => 
  apiClient.post('/register', { userId, name, role })
    .then(handleResponse)
    .catch(handleError);

export const getBalance = (userId) => 
  apiClient.get(`/balance/${userId}`)
    .then(handleResponse)
    .catch(handleError);

// --- Device Status Submission ---
export const submitMeterData = (data) => 
  apiClient.post('/submit-meter-data', data)
    .then(handleResponse)
    .catch(handleError);

export const submitEVStatus = (data) => 
  apiClient.post('/submit-ev-status', data)
    .then(handleResponse)
    .catch(handleError);

// --- Consumer/Request Functions ---
export const createRequest = (consumerId, evId, amount, maxPrice) => 
  apiClient.post('/request', { consumerId, evId, amount, maxPrice })
    .then(handleResponse)
    .catch(handleError);

// --- Prosumer Functions ---
export const acceptRequest = (reqId, prosumerId, price) => 
  apiClient.post('/accept-request', { reqId, prosumerId, price })
    .then(handleResponse)
    .catch(handleError);

// --- Dashboard Query Functions ---
export const getAssetsByType = (type) => 
  apiClient.get(`/assets/${type}`)
    .then(handleResponse)
    .catch(handleError);

export const getProsumerTrades = (prosumerId) => 
  apiClient.get(`/trades/prosumer/${prosumerId}`)
    .then(handleResponse)
    .catch(handleError);

export const getConsumerTrades = (consumerId) => 
  apiClient.get(`/trades/consumer/${consumerId}`)
    .then(handleResponse)
    .catch(handleError);

export const getPendingRequests = () => 
  apiClient.get('/requests/pending')
    .then(handleResponse)
    .catch(handleError);

export default {
  registerUser,
  getBalance,
  submitMeterData,
  submitEVStatus,
  createRequest,
  acceptRequest,
  getAssetsByType,
  getProsumerTrades,
  getConsumerTrades,
  getPendingRequests
};