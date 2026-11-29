import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth, homeFor } from './auth.jsx';
import { Shell } from './components/Shell.jsx';
import { Login, Register } from './pages/Auth.jsx';
import StudentDashboard from './pages/student/Dashboard.jsx';
import ExamPage from './pages/student/ExamPage.jsx';
import ResultPage from './pages/student/ResultPage.jsx';
import TeacherDashboard from './pages/teacher/Dashboard.jsx';
import Courses from './pages/teacher/Courses.jsx';
import CourseDetail from './pages/teacher/CourseDetail.jsx';
import Questions from './pages/teacher/Questions.jsx';
import Exams from './pages/teacher/Exams.jsx';
import ExamBuilder from './pages/teacher/ExamBuilder.jsx';
import ExamDetail from './pages/teacher/ExamDetail.jsx';
import Grading from './pages/teacher/Grading.jsx';
import Users from './pages/admin/Users.jsx';
import Analytics from './pages/admin/Analytics.jsx';
import Audit from './pages/admin/Audit.jsx';
import Notifications from './pages/Notifications.jsx';

function Guard({ roles, children }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(user.role) && user.role !== 'admin') return <Navigate to={homeFor(user.role)} replace />;
  return children;
}

const page = (roles, el) => (
  <Guard roles={roles}>
    <Shell>{el}</Shell>
  </Guard>
);

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={homeFor(user.role)} /> : <Login />} />
      <Route path="/register" element={user ? <Navigate to={homeFor(user.role)} /> : <Register />} />

      <Route path="/student" element={page(['student'], <StudentDashboard />)} />
      {/* The exam page is full-screen (no navigation) to keep students focused. */}
      <Route
        path="/exam/:scheduleId"
        element={
          <Guard roles={['student']}>
            <ExamPage />
          </Guard>
        }
      />
      <Route path="/results/:attemptId" element={page(['student'], <ResultPage />)} />
      <Route path="/notifications" element={page(null, <Notifications />)} />

      <Route path="/teacher" element={page(['teacher'], <TeacherDashboard />)} />
      <Route path="/teacher/courses" element={page(['teacher'], <Courses />)} />
      <Route path="/teacher/courses/:id" element={page(['teacher'], <CourseDetail />)} />
      <Route path="/teacher/questions" element={page(['teacher'], <Questions />)} />
      <Route path="/teacher/exams" element={page(['teacher'], <Exams />)} />
      <Route path="/teacher/exams/new" element={page(['teacher'], <ExamBuilder />)} />
      <Route path="/teacher/exams/:id" element={page(['teacher'], <ExamDetail />)} />
      <Route path="/teacher/grading" element={page(['teacher'], <Grading />)} />

      <Route path="/admin" element={page(['admin'], <Users />)} />
      <Route path="/admin/analytics" element={page(['admin'], <Analytics />)} />
      <Route path="/admin/audit" element={page(['admin'], <Audit />)} />

      <Route path="*" element={<Navigate to={user ? homeFor(user.role) : '/login'} replace />} />
    </Routes>
  );
}
