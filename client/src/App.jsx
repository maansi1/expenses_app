import { Routes, Route, Navigate, Link, useNavigate } from 'react-router-dom';
import Login from './pages/Login';
import Groups from './pages/Groups';
import GroupDetail from './pages/GroupDetail';
import { getCurrentUser, clearToken } from './api';

function PrivateRoute({ children }) {
  const token = localStorage.getItem('token');
  return token ? children : <Navigate to="/login" />;
}

export default function App() {
  const me = getCurrentUser();
  const navigate = useNavigate();

  function logout() {
    clearToken();
    localStorage.removeItem('user');
    navigate('/login');
  }

  return (
    <div>
      <nav className="container" style={{ paddingBottom: 0 }}>
        <Link to="/groups">Groups</Link>
        {me && (
          <span style={{ float: 'right' }}>
            {me.name} — <a href="#" onClick={logout}>Log out</a>
          </span>
        )}
      </nav>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/groups"
          element={
            <PrivateRoute>
              <Groups />
            </PrivateRoute>
          }
        />
        <Route
          path="/groups/:id"
          element={
            <PrivateRoute>
              <GroupDetail />
            </PrivateRoute>
          }
        />
        <Route path="/" element={<Navigate to="/groups" />} />
      </Routes>
    </div>
  );
}
