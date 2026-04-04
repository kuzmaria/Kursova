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

export type EvaluationMetrics = {
  status: string;
  split_method: string;
  train_ratio: number;
  test_ratio: number;
  percentage_aggregation?: string;
  sample_days: number;
  train_days?: number;
  test_days?: number;
  actual_total?: number;
  predicted_total?: number;
  mae?: number;
  mse?: number;
  rmse?: number;
  mape?: number;
  minimum_days_required?: number;
};

export type ForecastMetrics = {
  remaining_balance: number;
  historical_daily_average: number;
  recommended_daily_cap: number;
  projected_total_from_history: number;
  recommended_total_budget: number;
  budget_gap: number;
  evaluation_metrics?: EvaluationMetrics | null;
  transaction_count: number;
  horizon_days: number;
};

export type Forecast = {
  id: number;
  planning_period: string;
  horizon_days: number;
  remaining_balance: string;
  payday: string | null;
  summary: string;
  forecast_table: ForecastRow[];
  metrics: ForecastMetrics;
  created_at: string;
};

export type Transaction = {
  id: number;
  source: string;
  booked_at: string;
  amount: string;
  merchant: string;
  category: string;
  notes?: string;
};

export type MonobankAccount = {
  id: string;
  label: string;
  type: string;
  currency: string;
  masked_pan: string[];
  iban: string;
};

export type ForecastModelState = {
  planning_period: string;
  status: string;
  algorithm: string;
  trained_at: string | null;
  training_started_at: string | null;
  last_error: string;
  is_ready: boolean;
  is_training: boolean;
};

export type ForecastModelStateMap = Record<string, ForecastModelState>;

export type TransactionListResponse = {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  results: Transaction[];
};

export type OverviewMetricSet = {
  total_spend: number;
  average_transaction: number;
  recommended_daily_cap: number | null;
  evaluation_metrics: EvaluationMetrics | null;
  horizon_days: number | null;
};

export type OverviewChartPoint = {
  name?: string;
  label?: string;
  order?: string;
  total?: number;
  value?: number;
};

export type OverviewResponse = {
  user: ApiUser;
  transaction_count: number;
  latest_forecast: Forecast | null;
  model_state: ForecastModelState;
  model_states: ForecastModelStateMap;
  metrics: OverviewMetricSet;
  top_categories: Array<{ name: string; total: number }>;
  source_breakdown: Array<{ name: string; value: number }>;
  spend_trend: Array<{ order: string; label: string; total: number }>;
  insight_notes: string[];
};

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000/api";

function formatErrorMessage(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }

  if (Array.isArray(payload)) {
    const messages = payload
      .map((item) => formatErrorMessage(item))
      .filter((message) => message && message !== "Request failed.");
    return messages.join(", ");
  }

  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;

    if (typeof record.detail === "string" && record.detail.trim()) {
      return record.detail;
    }

    const messages = Object.entries(record)
      .flatMap(([field, value]) => {
        const message = formatErrorMessage(value);
        if (!message) {
          return [];
        }

        if (field === "non_field_errors") {
          return [message];
        }

        return [`${field}: ${message}`];
      })
      .filter(Boolean);

    if (messages.length > 0) {
      return messages.join(" ");
    }
  }

  return "Request failed.";
}

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Token ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers
    });
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : "Network request failed.";
    throw new Error(message);
  }

  if (response.status === 204) {
    return null as T;
  }

  const rawText = await response.text();
  let payload: unknown = {};
  if (rawText.trim()) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = rawText.trim();
    }
  }

  if (!response.ok) {
    const message = formatErrorMessage(payload);
    throw new Error(message !== "Request failed." ? message : `Request failed with status ${response.status}.`);
  }

  return payload as T;
}

function withQuery(path: string, params?: Record<string, string | number | undefined>) {
  if (!params) {
    return path;
  }

  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === "") {
      return;
    }
    searchParams.set(key, String(value));
  });

  const queryString = searchParams.toString();
  return queryString ? `${path}?${queryString}` : path;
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
  overview: (token: string) => request<OverviewResponse>("/overview/", {}, token),
  profile: (token: string) =>
    request<{ user: ApiUser; transaction_count: number; latest_forecast: Forecast | null }>("/profile/", {}, token),
  transactions: (
    token: string,
    params?: Record<string, string | number | undefined>
  ) => request<TransactionListResponse>(withQuery("/transactions/", params), {}, token),
  deleteTransactions: (
    token: string,
    params: Record<string, string | number | undefined>
  ) =>
    request<{ deleted: number }>(withQuery("/transactions/", params), {
      method: "DELETE"
    }, token),
  uploadTransactions: (file: File, token: string) => {
    const formData = new FormData();
    formData.append("file", file);
    return request<{ imported: number }>("/transactions/upload/", {
      method: "POST",
      body: formData
    }, token);
  },
  monobankAccounts: (body: Record<string, string>, token: string) =>
    request<{ accounts: MonobankAccount[] }>("/transactions/monobank/accounts/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token),
  syncBank: (body: Record<string, string>, token: string) =>
    request<{ imported: number; bank: string }>("/transactions/sync-bank/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token),
  createForecast: (body: Record<string, string>, token: string) =>
    request<Forecast>("/forecast/", {
      method: "POST",
      body: JSON.stringify(body)
    }, token)
};
