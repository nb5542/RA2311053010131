const axios = require('axios');
const { logMiddleware } = require('../logging-middleware/index');

const ACCESS_CODE = 'QkbpxH';
const BASE_URL = 'http://20.207.122.201/evaluation-service';

async function fetchDepots() {
  logMiddleware('FETCH_DEPOTS', { url: `${BASE_URL}/depots` });
  const res = await axios.get(`${BASE_URL}/depots`, {
    headers: { 'x-access-code': ACCESS_CODE }
  });
  logMiddleware('DEPOTS_RESPONSE', res.data);
  return res.data.depots;
}

async function fetchVehicles() {
  logMiddleware('FETCH_VEHICLES', { url: `${BASE_URL}/vehicles` });
  const res = await axios.get(`${BASE_URL}/vehicles`, {
    headers: { 'x-access-code': ACCESS_CODE }
  });
  logMiddleware('VEHICLES_RESPONSE', res.data);
  return res.data.vehicles;
}
function knapsack(vehicles, capacity) {
  const n = vehicles.length;
  const dp = Array.from({ length: n + 1 }, () => 
    new Array(capacity + 1).fill(0)
  );

  for (let i = 1; i <= n; i++) {
    const { Duration, Impact } = vehicles[i - 1];
    for (let w = 0; w <= capacity; w++) {
      dp[i][w] = dp[i - 1][w];
      if (Duration <= w) {
        dp[i][w] = Math.max(
          dp[i][w], 
          dp[i - 1][w - Duration] + Impact
        );
      }
    }
  }
