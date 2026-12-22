import axios from "axios";

export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

export const api = axios.create({
  baseURL: API_URL,
  timeout: 120000,
});

api.interceptors.request.use(config => {
  const saved = sessionStorage.getItem("pixeltrace.session");
  if (saved) {
    try {
      const { access_token: accessToken } = JSON.parse(saved);
      if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
    } catch {
      sessionStorage.removeItem("pixeltrace.session");
    }
  }
  return config;
});

api.interceptors.response.use(
  response => response,
  error => {
    if (error.response?.status === 401 && !error.config?.url?.endsWith("/api/auth/login")) {
      sessionStorage.removeItem("pixeltrace.session");
      window.dispatchEvent(new Event("pixeltrace:unauthorized"));
    }
    return Promise.reject(error);
  },
);
