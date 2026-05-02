# Stage 1

## REST API Design & Contract

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/notifications | Get all notifications for logged-in student |
| GET | /api/notifications/:id | Get single notification |
| PATCH | /api/notifications/:id/read | Mark one as read |
| PATCH | /api/notifications/read-all | Mark all as read |
| DELETE | /api/notifications/:id | Delete a notification |
| GET | /api/notifications?type=Placement | Filter by type |
| GET | /api/notifications?unread=true | Fetch only unread |
| POST | /api/notifications | (Admin) Create notification |

### Headers
```
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
```

### GET /api/notifications — Response 200
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "type": "Placement | Result | Event",
      "message": "string",
      "isRead": false,
      "timestamp": "2026-04-22T17:51:30Z"
    }
  ],
  "total": 100,
  "unreadCount": 12
}
```

### POST /api/notifications — Request Body
```json
{
  "type": "Placement",
  "message": "Google hiring drive on May 10",
  "targetStudentIds": ["all"]
}
```

### Real-Time Mechanism
Using **WebSockets (Socket.IO)**:
- On login: `socket.join(studentId)`
- Server emits `new_notification` event on creation
- Client listens and updates inbox live
- Supports read receipts
- Scales with Redis adapter

---

# Stage 2

## Persistent Storage

### Recommended DB: PostgreSQL

**Reasoning:**
- Structured schema with type enum and foreign keys
- Complex queries (filter, unread count, joins)
- ACID compliance for reliable read/unread state
- Easy composite indexing

### Schema

```sql
CREATE TYPE notification_type AS ENUM ('Placement', 'Result', 'Event');

CREATE TABLE students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES students(id) ON DELETE CASCADE,
  type notification_type NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_notifications_student ON notifications(student_id);
CREATE INDEX idx_notifications_unread ON notifications(student_id, is_read);
CREATE INDEX idx_notifications_created ON notifications(created_at DESC);
```

### Problems at Scale & Solutions

| Problem | Cause | Solution |
|---------|-------|----------|
| Slow reads | Full table scan | Composite index on (student_id, is_read, created_at) |
| Write bottleneck | Bulk inserts for 50k students | Async queue (BullMQ/Kafka) |
| Table bloat | Millions of old rows | Archival / monthly partitioning |
| Connection exhaustion | Too many concurrent connections | PgBouncer connection pooler |

### Queries

```sql
-- Fetch unread notifications for a student
SELECT * FROM notifications
WHERE student_id = $1 AND is_read = FALSE
ORDER BY created_at DESC;

-- Filter by type
SELECT * FROM notifications
WHERE student_id = $1 AND type = $2
ORDER BY created_at DESC
LIMIT 50;
```

---

# Stage 3

## Query Analysis

### Original Query
```sql
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;
```

### Is it accurate?
Logically correct but slow at scale (50k students, 5M notifications).

### Why is it slow?
- No index on (studentID, isRead) → full table scan on 5M rows
- SELECT * fetches unnecessary columns
- No LIMIT → could return thousands of rows

### Fixed Query
```sql
SELECT id, type, message, created_at
FROM notifications
WHERE student_id = 1042 AND is_read = FALSE
ORDER BY created_at DESC
LIMIT 50 OFFSET 0;
```

### Supporting Index
```sql
CREATE INDEX idx_unread_by_student
ON notifications(student_id, is_read, created_at DESC);
```

### Computation Cost
- Without index: O(N) = 5,000,000 rows scanned per request
- With composite index: O(log N + k) where k = matching rows

### "Index every column" — Is this good advice?
**No.** Over-indexing is harmful:
- Every index slows down INSERT/UPDATE/DELETE
- Wastes disk space and memory
- Query planner may pick wrong index
- Only index columns used in WHERE, ORDER BY, JOIN

### Find students with Placement notification in last 7 days
```sql
SELECT DISTINCT student_id
FROM notifications
WHERE type = 'Placement'
  AND created_at >= NOW() - INTERVAL '7 days';
```

```sql
CREATE INDEX idx_placement_recent ON notifications(type, created_at DESC);
```

---

# Stage 4

## Performance Improvement

### Problem
DB hit on every page load for every student = overload at scale.

### Solution 1: Redis Cache (Recommended)
- Key: `notifs:studentId`, Value: JSON array, TTL: 60s
- On new notification: invalidate cache key
- On mark-read: invalidate or update cache

**Tradeoffs:**
- ✅ Reduces DB load by ~90%
- ✅ Sub-millisecond reads
- ❌ Stale data within TTL window
- ❌ Cache invalidation complexity on writes

### Solution 2: Pagination + Lazy Loading
- Load top 20, fetch more on scroll
- **Tradeoffs:** ✅ Simple, no infra cost. ❌ Still hits DB each request.

### Solution 3: DB Read Replicas
- Route reads to replica, writes to primary
- **Tradeoffs:** ✅ Scales reads. ❌ Replication lag possible.

### Recommended Combined Approach
1. Redis cache (primary read path)
2. Pagination (limit result size)
3. Composite DB index (cache miss fallback)
4. WebSocket push (eliminate polling for new notifications)

---

# Stage 5

## Reliable Bulk Notification

### Problems with Original Implementation
```
function notify_all(student_ids, message):
  for student_id in student_ids:
    send_email(student_id, message)
    save_to_db(student_id, message)
    push_to_app(student_id, message)
```

1. **Sequential loop** — 50,000 × 3 ops = extremely slow
2. **No error handling** — one failure stops everything
3. **Tight coupling** — email + DB + push in one block
4. **Not atomic** — email can fail after DB save leaving inconsistent state

### Should DB save and email happen together?
**No.** Email is an external side effect — it cannot be rolled back.
Save to DB first (record always exists), then email asynchronously.
This is the **Outbox Pattern**.

### Redesigned Pseudocode
```
function notify_all(student_ids, message):
  // Step 1: Bulk insert all to DB immediately
  batch_save_to_db(student_ids, message)

  // Step 2: Enqueue each student for async processing
  for student_id in student_ids:
    enqueue("notification_queue", { student_id, message })

  // Step 3: Workers consume queue in parallel
  function process_job(job):
    try:
      send_email(job.student_id, job.message)
      push_to_app(job.student_id, job.message)
      mark_job_done(job.id)
    catch error:
      retry(job, max_attempts=3, backoff="exponential")
      if all_retries_failed:
        log_to_dead_letter_queue(job)
        alert_ops_team()
```

### When email failed for 200 students midway:
- Dead-letter queue captured the 200 failed jobs
- Retry only those 200 — not all 50,000
- DB already has correct records for all 50,000

### Benefits
- ✅ Parallel workers — ~10× faster
- ✅ Failures isolated per student
- ✅ Retryable without re-running full batch
- ✅ DB and email fully decoupled

---

# Stage 6

## Priority Inbox

### Approach
Priority score = (Type Weight × 0.7) + (Recency Score × 0.3)

Type weights: Placement = 3, Result = 2, Event = 1

Recency: decays linearly over 24 hours (0 to 1)

### Maintaining Top N as New Notifications Arrive
Use a **Redis Sorted Set**:

```bash
# Add new notification with priority score
ZADD priority_inbox:studentId <score> <notifId>

# Keep only top N (remove lowest scoring)
ZREMRANGEBYRANK priority_inbox:studentId 0 -(N+1)

# Fetch top N
ZREVRANGE priority_inbox:studentId 0 N-1 WITHSCORES
```

- O(log N) per insert
- O(N) per read
- Automatically maintains top N without re-sorting all notifications

### Code
See `priority_inbox.js`