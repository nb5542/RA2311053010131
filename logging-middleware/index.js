const fs = require('fs');
const path = require('path');

function logMiddleware(label, data) {
  const logEntry = {
    timestamp: new Date().toISOString(),
    label,
    data
  };
  console.log(JSON.stringify(logEntry, null, 2));
  
  
  const logPath = path.join(__dirname, 'logs.txt');
  fs.appendFileSync(logPath, JSON.stringify(logEntry) + '\n');
}

module.exports = { logMiddleware };