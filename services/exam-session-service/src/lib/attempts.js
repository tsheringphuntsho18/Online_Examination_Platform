// Live attempts in Redis (no in-memory state → any number of replicas).
//   session:attempt:<id>                         JSON attempt (questions without answers)
//   session:student:<studentId>:schedule:<id>    → attemptId (one attempt per student per window)
//   session:active                               ZSET attemptId → deadline (ms); drives exam_active_sessions
//   session:lock:start:<studentId>:<scheduleId>  short lock so a double-click can't create two attempts
export const keys = {
  attempt: (id) => `session:attempt:${id}`,
  byStudent: (studentId, scheduleId) => `session:student:${studentId}:schedule:${scheduleId}`,
  active: 'session:active',
  startLock: (studentId, scheduleId) => `session:lock:start:${studentId}:${scheduleId}`,
};

export function createAttemptStore({ redis, retentionSeconds }) {
  return {
    async get(id) {
      const raw = await redis.get(keys.attempt(id));
      return raw ? JSON.parse(raw) : null;
    },

    async findForStudent(studentId, scheduleId) {
      const id = await redis.get(keys.byStudent(studentId, scheduleId));
      return id ? this.get(id) : null;
    },

    /** Persist a new attempt and mark it active (single MULTI). */
    async create(attempt) {
      const ttl = Math.ceil((Date.parse(attempt.deadline) - Date.now()) / 1000) + retentionSeconds;
      await redis
        .multi()
        .set(keys.attempt(attempt.id), JSON.stringify(attempt), 'EX', ttl)
        .set(keys.byStudent(attempt.studentId, attempt.scheduleId), attempt.id, 'EX', ttl)
        .zadd(keys.active, Date.parse(attempt.deadline), attempt.id)
        .exec();
    },

    /** Mark submitted (idempotent) and remove from the active set. */
    async complete(id, reason) {
      const attempt = await this.get(id);
      if (!attempt) return null;
      if (attempt.status !== 'submitted') {
        attempt.status = 'submitted';
        attempt.submittedAt = new Date().toISOString();
        attempt.submitReason = reason;
        await redis.multi().set(keys.attempt(id), JSON.stringify(attempt), 'KEEPTTL').zrem(keys.active, id).exec();
      } else {
        await redis.zrem(keys.active, id);
      }
      return attempt;
    },

    acquireStartLock: (studentId, scheduleId) => redis.set(keys.startLock(studentId, scheduleId), '1', 'EX', 30, 'NX'),
    releaseStartLock: (studentId, scheduleId) => redis.del(keys.startLock(studentId, scheduleId)),

    /** Attempts still running (deadline in the future, not submitted). Same value on every replica. */
    countActive: () => redis.zcount(keys.active, Date.now(), '+inf'),

    /** Drop finished/expired members (bounded set size). */
    pruneActive: (olderThanMs) => redis.zremrangebyscore(keys.active, '-inf', Date.now() - olderThanMs),
  };
}

/** Public view of an attempt, with server-computed remaining time. */
export function view(attempt, now = Date.now()) {
  const remainingMs = Math.max(0, Date.parse(attempt.deadline) - now);
  const status = attempt.status === 'active' && remainingMs === 0 ? 'expired' : attempt.status;
  return {
    attempt: {
      id: attempt.id,
      examId: attempt.examId,
      scheduleId: attempt.scheduleId,
      courseId: attempt.courseId,
      title: attempt.title,
      durationMinutes: attempt.durationMinutes,
      totalMarks: attempt.totalMarks,
      startedAt: attempt.startedAt,
      deadline: attempt.deadline,
      submittedAt: attempt.submittedAt ?? null,
      status,
      serverNow: new Date(now).toISOString(),
      remainingSeconds: Math.floor(remainingMs / 1000),
    },
    questions: attempt.questions,
  };
}
