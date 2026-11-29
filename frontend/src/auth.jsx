import { createContext, useContext, useEffect, useState } from 'react';
import { api, session } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => session.get()?.user ?? null);

  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener('auth:logout', onLogout);
    return () => window.removeEventListener('auth:logout', onLogout);
  }, []);

  const store = (data) => {
    session.set({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken });
    setUser(data.user);
    return data.user;
  };

  const value = {
    user,
    login: async (email, password) => store(await api('POST', '/api/auth/login', { email, password })),
    register: async (body) => store(await api('POST', '/api/auth/register', body)),
    logout: async () => {
      const s = session.get();
      try {
        if (s?.refreshToken) await api('POST', '/api/auth/logout', { refreshToken: s.refreshToken }, { retry: false });
      } catch {
        /* token may already be expired */
      }
      session.clear();
      setUser(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export const homeFor = (role) => ({ student: '/student', teacher: '/teacher', admin: '/admin' })[role] || '/login';
