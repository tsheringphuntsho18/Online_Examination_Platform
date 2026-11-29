import { notFound } from '@exam/common';

/** upcoming | open | closed — always computed from the server clock. */
export function stateOf(r, now = Date.now()) {
  if (now < Date.parse(r.start_at)) return 'upcoming';
  if (now > Date.parse(r.end_at)) return 'closed';
  return 'open';
}

export const toSchedule = (r, now = Date.now()) => ({
  id: r.id,
  examId: r.exam_id,
  courseId: r.course_id,
  examTitle: r.exam_title,
  durationMinutes: r.duration_minutes,
  startAt: r.start_at,
  endAt: r.end_at,
  createdBy: r.created_by,
  createdAt: r.created_at,
  state: stateOf(r, now),
});

export async function loadSchedule(db, id) {
  const { rows } = await db.query('SELECT * FROM schedules WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Schedule not found');
  return rows[0];
}
