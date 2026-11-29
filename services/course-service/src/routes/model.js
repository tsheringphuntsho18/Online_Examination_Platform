import { notFound, forbidden } from '@exam/common';

export const toCourse = (r) => ({
  id: r.id,
  code: r.code,
  title: r.title,
  description: r.description,
  teacherId: r.teacher_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.enrolment_count !== undefined ? { enrolmentCount: r.enrolment_count } : {}),
});

export const toModule = (r) => ({ id: r.id, title: r.title, position: r.position, createdAt: r.created_at });

export async function loadCourse(db, id) {
  const { rows } = await db.query('SELECT * FROM courses WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Course not found');
  return rows[0];
}

/** Owner teacher or admin. */
export function assertCourseOwner(req, course) {
  if (req.user.role === 'admin') return;
  if (req.user.role !== 'teacher' || course.teacher_id !== req.user.id) throw forbidden('You do not teach this course');
}

export async function isEnrolled(db, courseId, studentId) {
  const { rowCount } = await db.query('SELECT 1 FROM enrolments WHERE course_id = $1 AND student_id = $2', [
    courseId,
    studentId,
  ]);
  return rowCount > 0;
}
