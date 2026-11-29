import { AlertTriangle, Award, Bell, CalendarClock, CheckCircle2, PenLine } from 'lucide-react';

/** Notification type → [icon, tone] */
export function notificationIcon(type) {
  return (
    {
      'exam.scheduled': [CalendarClock, 'info'],
      'result.published': [Award, 'success'],
      'result.compiled': [CheckCircle2, 'violet'],
      'grading.manual_required': [PenLine, 'warning'],
      'proctoring.flagged': [AlertTriangle, 'danger'],
    }[type] || [Bell, '']
  );
}
