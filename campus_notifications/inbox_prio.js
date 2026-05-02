const axios = require('axios');
const { logMiddleware } = require('../logging-middleware/index');

const ACCESS_CODE = 'QkbpxH';
const NOTIF_URL = 'http://20.207.122.201/evaluation-service/notifications';

const TYPE_WEIGHT = { Placement: 3, Result: 2, Event: 1 };

async function fetchNotifications() {
  logMiddleware('FETCH_NOTIFICATIONS', { url: NOTIF_URL });
  const res = await axios.get(NOTIF_URL, {
    headers: { 'x-access-code': ACCESS_CODE }
  });
  logMiddleware('NOTIFICATIONS_FETCHED', { count: res.data.notifications.length });
  return res.data.notifications;
}

function computePriorityScore(notification) {
  const typeScore = TYPE_WEIGHT[notification.Type] || 1;
  const timestamp = new Date(notification.Timestamp).getTime();
  const now = Date.now();
  const ageMs = now - timestamp;
  // Recency decays over 24 hours
  const recencyScore = Math.max(0, 1 - ageMs / (24 * 60 * 60 * 1000));
  // 70% type weight, 30% recency
  return typeScore * 0.7 + recencyScore * 0.3;
}

// Min-Heap to maintain top N efficiently
class MinHeap {
  constructor(n) {
    this.n = n;
    this.heap = [];
  }

  push(item) {
    this.heap.push(item);
    this.heap.sort((a, b) => a.score - b.score);
    if (this.heap.length > this.n) {
      this.heap.shift(); // remove lowest score
    }
  }

  getTop() {
    return [...this.heap].sort((a, b) => b.score - a.score);
  }
}

async function getTopNNotifications(n = 10) {
  logMiddleware('PRIORITY_INBOX_START', { topN: n });

  const notifications = await fetchNotifications();
  const heap = new MinHeap(n);

  for (const notif of notifications) {
    const score = computePriorityScore(notif);
    heap.push({ ...notif, score });
  }

  const top = heap.getTop();
  logMiddleware('PRIORITY_INBOX_RESULT', { 
    topN: n, 
    results: top 
  });
  return top;
}

// Main
(async () => {
  const topNotifications = await getTopNNotifications(10);

  console.log('\n====== TOP 10 PRIORITY NOTIFICATIONS ======');
  topNotifications.forEach((n, i) => {
    console.log(
      `${i + 1}. [${n.Type}] "${n.Message}" | Score: ${n.score.toFixed(4)} | ${n.Timestamp}`
    );
  });
})();