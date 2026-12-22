import { createContext, useContext, useEffect, useState } from "react";
import { api } from "../services/api";

const AuthContext = createContext(null);
const SESSION_KEY = "pixeltrace.session";

function readSession() {
  const saved = sessionStorage.getItem(SESSION_KEY);
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved);
    return parsed?.user && parsed?.access_token ? parsed : null;
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(readSession);

  useEffect(() => {
    const handleUnauthorized = () => {
      sessionStorage.removeItem(SESSION_KEY);
      setSession(null);
    };
    window.addEventListener("pixeltrace:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("pixeltrace:unauthorized", handleUnauthorized);
  }, []);

  const login = async (username, password) => {
    const { data } = await api.post("/api/auth/login", { username, password });
    const nextSession = { access_token: data.access_token, user: data.user };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
  };

  const logout = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setSession(null);
  };

  return (
    <AuthContext.Provider value={{ user: session?.user || null, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
