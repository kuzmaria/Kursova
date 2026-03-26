export type ApiUser = {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
};

export type ForecastRow = {
  category: string;
  planned_amount: number;
  weekly_cap: number;
  priority: string;
  rationale: string;
};

export type Forecast = {
  id: number;
  planning_period: string;
  horizon_days: number;
  remaining_balance: string;
  payday: string | null;
  summary: string;
  forecast_table: ForecastRow[];
  metrics: Record<string, number>;
  created_at: string;
};

export type Transaction = {
  id: number;
  source: string;
  booked_at: string;
  amount: string;
  merchant: string;
  category: string;
};

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000/api";

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Token ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  if (response.status === 204) {
    return null as T;
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.detail ?? "Request failed.");
  }

  return payload as T;
}

export const api = {
  register: (body: Record<string, string>) =>
    request<{ token: string; user: ApiUser }>("/auth/register/", {
      method: "POST",
      body: JSON.stringify(body)
    }),
  login: (body: Record<string, string>) =>
    request<{ token: string; user: ApiUser }>("/auth/login/", {
      method: "POST",
      body: JSON.stringify(body)
    }),
  logout: (token: string) =>
    request<void>("/auth/logout/", {
      method: "POST"
    }, token),
  profile: (token: string) =>
    request<{ user: ApiUser; transaction_count: number; latest_forecast: Forecast | null }>("/profile/", {}, token),
  transactions: (token: string) => request<Transaction[]>("/transactions/", {}, token),
  uploadTransactions: (file: File, token: string) => {
    const formData = new FormData();
    formData.append("file", file);
    return request<{ imported: number }>("/transactions/upload/", {
      method: "POST",
      body: formData
    }, token);
  },
  syncBank: (body: Record<string, string>, token: string) =>
    request<{ imported: number; bank: string }>("/transactions/sync-bank/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token),
  createForecast: (body: Record<string, string>, token: string) =>
    request<Forecast>("/forecast/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token),
  askAdvisor: (body: Record<string, string | number>, token: string) =>
    request<{ forecast_id: number; answer: string; summary: string }>("/advisor/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token)
};
