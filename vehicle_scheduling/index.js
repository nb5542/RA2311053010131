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
  const selected = [];
    let w = capacity;
    for (let i = n; i >= 1; i--) {
      if (dp[i][w] !== dp[i - 1][w]) {
        selected.push(vehicles[i - 1]);
        w -= vehicles[i - 1].Duration;
      }
    }
  
    return {
      totalImpact: dp[n][capacity],
      totalDuration: selected.reduce((s, v) => s + v.Duration, 0),
      selectedTasks: selected
    };
  }
  
  async function main() {
    logMiddleware('START', { message: 'Vehicle Scheduling Microservice started' });
  
    const [depots, vehicles] = await Promise.all([
      fetchDepots(), 
      fetchVehicles()
    ]);
  
    logMiddleware('DATA_LOADED', {
      depotCount: depots.length,
      vehicleCount: vehicles.length
    });
  
    const results = [];
  
    for (const depot of depots) {
      logMiddleware('PROCESSING_DEPOT', { 
        depotID: depot.ID, 
        mechanicHours: depot.MechanicHours 
      });
  
      const result = knapsack(vehicles, depot.MechanicHours);
  
      const depotResult = {
        depotID: depot.ID,
        mechanicHoursBudget: depot.MechanicHours,
        totalImpact: result.totalImpact,
        totalDurationUsed: result.totalDuration,
        selectedTaskCount: result.selectedTasks.length,
        selectedTasks: result.selectedTasks.map(v => ({
          TaskID: v.TaskID,
          Duration: v.Duration,
          Impact: v.Impact
        }))
      };
  
      logMiddleware('DEPOT_RESULT', depotResult);
      results.push(depotResult);
    }
  
    logMiddleware('FINAL_RESULTS', results);
  
    console.log('\n========== VEHICLE SCHEDULING RESULTS ==========');
    for (const r of results) {
      console.log(`\nDepot ${r.depotID} | Budget: ${r.mechanicHoursBudget}h | Used: ${r.totalDurationUsed}h | Total Impact: ${r.totalImpact}`);
      console.log(`Selected ${r.selectedTaskCount} tasks:`);
      r.selectedTasks.forEach(t => {
        console.log(`  - ${t.TaskID} | Duration: ${t.Duration}h | Impact: ${t.Impact}`);
      });
    }
  }
  
  main().catch(err => {
    logMiddleware('ERROR', { message: err.message, stack: err.stack });
    process.exit(1);
  });
  
