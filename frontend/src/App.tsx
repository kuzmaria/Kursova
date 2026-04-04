import { FormEvent, useEffect, useRef, useState, type SetStateAction } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  BrainCircuit,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  DatabaseZap,
  Filter,
  Gauge,
  LayoutDashboard,
  LogOut,
  Radar,
  ReceiptText,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  UserRoundPlus,
  WalletCards
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis
} from "recharts";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { ApiUser, EvaluationMetrics, Forecast, MonobankAccount, OverviewResponse, Transaction, api } from "./api";

type DashboardSection = "overview" | "data-sources" | "forecast" | "insights" | "activity";

const DEFAULT_PAGE_SIZE = 20;
const MODEL_TRAINING_ESTIMATE_SECONDS = 30;

const emptyRegister = {
  username: "",
  email: "",
  first_name: "",
  last_name: "",
  password: ""
};

const emptyLogin = {
  username: "",
  password: ""
};

const defaultBankForm = {
  bank: "monobank",
  token: "",
  from_date: "",
  to_date: "",
  account_id: ""
};

const defaultForecastForm = {
  remaining_balance: "",
  planning_period: "week"
};

const defaultActivityFilters = {
  search: "",
  source: "",
  category: "",
  date_from: "",
  date_to: "",
  page: 1
};

const defaultInsightFilters = {
  source: "all",
  range: "all"
};

function getInitialActivityFilters() {
  if (typeof window === "undefined") {
    return defaultActivityFilters;
  }

  return window.location.pathname === "/activity"
    ? parseActivityFilters(new URLSearchParams(window.location.search))
    : defaultActivityFilters;
}

function parseActivityFilters(searchParams: URLSearchParams) {
  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);

  return {
    search: searchParams.get("search") ?? "",
    source: searchParams.get("source") ?? "",
    category: searchParams.get("category") ?? "",
    date_from: searchParams.get("date_from") ?? "",
    date_to: searchParams.get("date_to") ?? "",
    page: Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1
  };
}

function buildActivitySearchParams(filters: typeof defaultActivityFilters) {
  const params = new URLSearchParams();
  if (filters.search) {
    params.set("search", filters.search);
  }
  if (filters.source) {
    params.set("source", filters.source);
  }
  if (filters.category) {
    params.set("category", filters.category);
  }
  if (filters.date_from) {
    params.set("date_from", filters.date_from);
  }
  if (filters.date_to) {
    params.set("date_to", filters.date_to);
  }
  if (filters.page > 1) {
    params.set("page", String(filters.page));
  }
  return params;
}

function sameActivityFilters(left: typeof defaultActivityFilters, right: typeof defaultActivityFilters) {
  return (
    left.search === right.search &&
    left.source === right.source &&
    left.category === right.category &&
    left.date_from === right.date_from &&
    left.date_to === right.date_to &&
    left.page === right.page
  );
}

function buildActivityRequestParams(
  filters: typeof defaultActivityFilters,
  pageSize: number = DEFAULT_PAGE_SIZE
) {
  return {
    page: filters.page,
    page_size: pageSize,
    search: filters.search,
    source: filters.source,
    category: filters.category,
    date_from: filters.date_from,
    date_to: filters.date_to
  };
}

const NAV_ITEMS: Array<{
  id: DashboardSection;
  label: string;
  path: string;
  icon: typeof LayoutDashboard;
  description: string;
}> = [
  {
    id: "overview",
    label: "Pulse",
    path: "/overview",
    icon: LayoutDashboard,
    description: "Workspace overview and current budget posture."
  },
  {
    id: "data-sources",
    label: "Data Sources",
    path: "/data-sources",
    icon: DatabaseZap,
    description: "Upload history or sync a bank feed."
  },
  {
    id: "forecast",
    label: "Forecast",
    path: "/forecast",
    icon: Sparkles,
    description: "Generate category plans and daily caps."
  },
  {
    id: "insights",
    label: "Insights Lab",
    path: "/insights",
    icon: Radar,
    description: "Server-computed trends and spend patterns."
  },
  {
    id: "activity",
    label: "Activity",
    path: "/activity",
    icon: ReceiptText,
    description: "Latest imported transactions."
  }
];

const chartPalette = ["#ff7a18", "#1e9174", "#0f5d73", "#e95f6b", "#f0b429", "#7b5cff"];
const DEFAULT_SECTION: DashboardSection = "overview";

function getSectionFromPath(pathname: string): DashboardSection {
  const match = NAV_ITEMS.find((item) => item.path === pathname);
  return match?.id ?? DEFAULT_SECTION;
}

function formatCurrency(value: number | string | null | undefined) {
  const numericValue =
    typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : null;

  if (numericValue === null || Number.isNaN(numericValue)) {
    return "n/a";
  }

  const absoluteValue = Math.abs(numericValue);
  const formattedValue = new Intl.NumberFormat("uk-UA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(absoluteValue);

  return `${numericValue < 0 ? "-" : ""}₴${formattedValue}`;
}

function formatLabel(value: string) {
  return value
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatChartValue(value: number | string | readonly (number | string)[] | undefined) {
  if (Array.isArray(value)) {
    return value.map((entry) => formatCurrency(entry)).join(" - ");
  }

  return typeof value === "number" || typeof value === "string" ? formatCurrency(value) : "n/a";
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return "n/a";
  }

  return `${value.toFixed(1)}%`;
}

function formatNumber(value: number | null | undefined, digits: number = 2) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return "n/a";
  }

  return value.toFixed(digits);
}

function formatDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function getEvaluationHint(evaluationMetrics: EvaluationMetrics | null | undefined) {
  if (!evaluationMetrics) {
    return "Model metrics will appear after training finishes.";
  }

  if (evaluationMetrics.status !== "ok") {
    return `Need at least ${evaluationMetrics.minimum_days_required ?? 0} daily observations for an 80/20 holdout evaluation.`;
  }

  return "Root mean squared error on the test split.";
}

function getPercentageAggregationLabel(evaluationMetrics: EvaluationMetrics | null | undefined) {
  if (evaluationMetrics?.percentage_aggregation === "iso_week_sum") {
    return "weekly";
  }

  if (evaluationMetrics?.percentage_aggregation === "calendar_month_sum") {
    return "monthly";
  }

  return "aggregated";
}

function getModelStatusHint(forecastModelState: OverviewResponse["model_state"] | null) {
  if (!forecastModelState) {
    return "";
  }
  const periodLabel = forecastModelState.planning_period === "month" ? "month" : "week";

  if (forecastModelState.is_training) {
    return `Personal ${periodLabel} ML model is retraining in the background after new data import. Forecast stays locked until training finishes.`;
  }

  if (forecastModelState.status === "ready") {
    return `Personal ${periodLabel} ML model is ready (${forecastModelState.algorithm}).`;
  }

  if (forecastModelState.status === "pending") {
    return `Personal ${periodLabel} ML model is queued for retraining and will rebuild on the next forecast request.`;
  }

  return `Your personal ${periodLabel} ML model will initialize and train on the first forecast request.`;
}

function getModelEtaHint(
  forecastModelState: OverviewResponse["model_state"] | null,
  currentTimeMs: number
) {
  if (!forecastModelState || (!forecastModelState.is_training && forecastModelState.status !== "pending")) {
    return "";
  }

  if (!forecastModelState.training_started_at) {
    return `Approximate training time: about ${formatDuration(MODEL_TRAINING_ESTIMATE_SECONDS)}.`;
  }

  const startedAtMs = new Date(forecastModelState.training_started_at).getTime();
  if (Number.isNaN(startedAtMs)) {
    return `Approximate training time: about ${formatDuration(MODEL_TRAINING_ESTIMATE_SECONDS)}.`;
  }

  const elapsedSeconds = Math.floor((currentTimeMs - startedAtMs) / 1000);
  const remainingSeconds = Math.max(0, MODEL_TRAINING_ESTIMATE_SECONDS - elapsedSeconds);
  return `Approximate time remaining: ${formatDuration(remainingSeconds)}.`;
}

function getWorkspaceForecastStatus(
  forecastModelState: OverviewResponse["model_state"] | null,
  forecast: Forecast | null
) {
  if (forecastModelState?.is_training) {
    return "Training";
  }

  if (forecastModelState?.status === "pending") {
    return "Pending";
  }

  if (forecastModelState?.status === "ready") {
    return forecast ? "Ready" : "Model Ready";
  }

  return forecast ? "Ready" : "Not Started";
}

function getRawAmount(transaction: Transaction) {
  const numericAmount = Number.parseFloat(transaction.amount);
  return Number.isFinite(numericAmount) ? numericAmount : 0;
}

function getAmount(transaction: Transaction) {
  return Math.abs(Math.min(getRawAmount(transaction), 0));
}

function buildCategorySpend(transactions: Transaction[]) {
  const totals = new Map<string, number>();

  transactions.forEach((transaction) => {
    const key = transaction.category?.trim() || "Uncategorized";
    totals.set(key, (totals.get(key) ?? 0) + getAmount(transaction));
  });

  return [...totals.entries()]
    .map(([name, total]) => ({ name, total: Number(total.toFixed(2)) }))
    .sort((left, right) => right.total - left.total)
    .slice(0, 8);
}

function buildSourceBreakdown(transactions: Transaction[]) {
  const totals = new Map<string, number>();

  transactions.forEach((transaction) => {
    const key = formatLabel(transaction.source);
    totals.set(key, (totals.get(key) ?? 0) + getAmount(transaction));
  });

  return [...totals.entries()]
    .map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
    .sort((left, right) => right.value - left.value);
}

function buildSpendTrend(transactions: Transaction[]) {
  const totals = new Map<string, { total: number; label: string; order: string }>();

  [...transactions]
    .sort((left, right) => left.booked_at.localeCompare(right.booked_at))
    .forEach((transaction) => {
      const order = transaction.booked_at;
      const parsedDate = new Date(order);
      const label = Number.isNaN(parsedDate.getTime())
        ? order
        : parsedDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const current = totals.get(order) ?? { total: 0, label, order };
      current.total += getAmount(transaction);
      totals.set(order, current);
    });

  return [...totals.values()]
    .sort((left, right) => left.order.localeCompare(right.order))
    .slice(-14)
    .map((entry) => ({ ...entry, total: Number(entry.total.toFixed(2)) }));
}

function filterTransactionsForInsights(
  transactions: Transaction[],
  filters: typeof defaultInsightFilters
) {
  const now = new Date();
  const rangeDays =
    filters.range === "7" ? 7 : filters.range === "30" ? 30 : filters.range === "90" ? 90 : null;

  return transactions.filter((transaction) => {
    if (filters.source !== "all" && transaction.source !== filters.source) {
      return false;
    }

    if (rangeDays === null) {
      return true;
    }

    const transactionDate = new Date(transaction.booked_at);
    if (Number.isNaN(transactionDate.getTime())) {
      return false;
    }

    const diffMs = now.getTime() - transactionDate.getTime();
    return diffMs <= rangeDays * 24 * 60 * 60 * 1000;
  });
}

function SectionHeader({
  title,
  caption,
  badge
}: {
  title: string;
  caption: string;
  badge?: string;
}) {
  return (
    <div className="section-header">
      <div>
        {badge ? <div className="section-badge">{badge}</div> : null}
        <h2>{title}</h2>
        {caption ? <p>{caption}</p> : null}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default"
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof Gauge;
  tone?: "default" | "accent" | "warm";
}) {
  return (
    <motion.article
      className={`stat-card stat-card--${tone}`}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45 }}
    >
      <div className="stat-card__icon">
        <Icon size={18} />
      </div>
      <span>{label}</span>
      <strong>{value}</strong>
      <p>{hint}</p>
    </motion.article>
  );
}

function validateUploadFile(file: File | null) {
  if (!file) {
    return "Select a CSV or JSON file first.";
  }

  const lowerName = file.name.toLowerCase();
  if (!(lowerName.endsWith(".csv") || lowerName.endsWith(".json"))) {
    return "Unsupported file type. Upload CSV or JSON only.";
  }

  if (file.size === 0) {
    return "The selected file is empty.";
  }

  if (file.size > 5 * 1024 * 1024) {
    return "File is too large. Maximum upload size is 5 MB.";
  }

  return "";
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("budget-token"));
  const [bootstrapping, setBootstrapping] = useState<boolean>(() => !!localStorage.getItem("budget-token"));
  const [registerForm, setRegisterForm] = useState(emptyRegister);
  const [loginForm, setLoginForm] = useState(emptyLogin);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [transactionCount, setTransactionCount] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [insightTransactions, setInsightTransactions] = useState<Transaction[]>([]);
  const [activityFilters, setActivityFilters] = useState(getInitialActivityFilters);
  const [activityDraft, setActivityDraft] = useState(getInitialActivityFilters);
  const activitySyncSourceRef = useRef<"url" | "ui" | null>(null);
  const [transactionMeta, setTransactionMeta] = useState({
    count: 0,
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    totalPages: 1
  });
  const [insightFilters, setInsightFilters] = useState(defaultInsightFilters);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [bankForm, setBankForm] = useState(defaultBankForm);
  const [monobankAccounts, setMonobankAccounts] = useState<MonobankAccount[]>([]);
  const [loadingMonobankAccounts, setLoadingMonobankAccounts] = useState(false);
  const [forecastForm, setForecastForm] = useState(defaultForecastForm);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("Upload spending history, connect a bank, and generate a forecast.");
  const [error, setError] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [countdownNow, setCountdownNow] = useState(() => Date.now());
  const authMode = location.pathname === "/register" ? "register" : "login";
  const isAuthRoute = location.pathname === "/login" || location.pathname === "/register" || location.pathname === "/";
  const isKnownSectionRoute = NAV_ITEMS.some((item) => item.path === location.pathname);
  const activeSection = getSectionFromPath(location.pathname);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setOverview(null);
      setTransactions([]);
      setInsightTransactions([]);
      setForecast(null);
      setBootstrapping(false);
      return;
    }

    void loadDashboard(token, { activityFilters: location.pathname === "/activity" ? activityFilters : undefined });
  }, [token]);

  function applyOverviewResponse(response: OverviewResponse) {
    setOverview(response);
    setUser(response.user);
    setTransactionCount(response.transaction_count);
    setForecast(response.latest_forecast);
  }

  async function refreshOverview(activeToken: string, options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;

    if (!silent) {
      setLoading(true);
      setError("");
    }

    try {
      const overviewResponse = await api.overview(activeToken);
      applyOverviewResponse(overviewResponse);
    } catch (requestError) {
      if (!silent) {
        setError((requestError as Error).message);
      }
      localStorage.removeItem("budget-token");
      setToken(null);
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }

  function syncActivityPage(filters: typeof defaultActivityFilters, nextPage: number) {
    if (filters.page === nextPage) {
      return;
    }

    activitySyncSourceRef.current = "ui";
    setActivityFilters((current) => (sameActivityFilters(current, filters) ? { ...current, page: nextPage } : current));
    setActivityDraft((current) => (sameActivityFilters(current, filters) ? { ...current, page: nextPage } : current));
  }

  function updateActivityFilters(nextValue: SetStateAction<typeof defaultActivityFilters>) {
    activitySyncSourceRef.current = "ui";
    setActivityFilters(nextValue);
  }

  function applyActivityResponse(
    response: {
      count: number;
      page: number;
      page_size: number;
      total_pages: number;
      results: Transaction[];
    },
    filters?: typeof defaultActivityFilters
  ) {
    setTransactions(response.results);
    setTransactionMeta({
      count: response.count,
      page: response.page,
      pageSize: response.page_size,
      totalPages: response.total_pages
    });

    if (filters) {
      syncActivityPage(filters, response.page);
    }
  }

  useEffect(() => {
    if (!bootstrapping && token && user && isAuthRoute) {
      navigate("/overview", { replace: true });
    }
  }, [bootstrapping, isAuthRoute, navigate, token, user]);

  useEffect(() => {
    if (!bootstrapping && !token && !isAuthRoute) {
      navigate("/login", { replace: true });
    }
  }, [bootstrapping, isAuthRoute, navigate, token]);

  useEffect(() => {
    if (!bootstrapping && token && user && !isAuthRoute && !isKnownSectionRoute) {
      navigate("/overview", { replace: true });
    }
  }, [bootstrapping, isAuthRoute, isKnownSectionRoute, navigate, token, user]);

  useEffect(() => {
    if (location.pathname !== "/activity") {
      return;
    }

    if (activitySyncSourceRef.current === "ui") {
      return;
    }

    const nextFilters = parseActivityFilters(searchParams);
    setActivityFilters((current) => {
      if (sameActivityFilters(current, nextFilters)) {
        return current;
      }

      activitySyncSourceRef.current = "url";
      return nextFilters;
    });
    setActivityDraft((current) => (sameActivityFilters(current, nextFilters) ? current : nextFilters));
  }, [location.pathname, searchParams]);

  useEffect(() => {
    if (location.pathname !== "/activity") {
      return;
    }

    if (activitySyncSourceRef.current === "url") {
      activitySyncSourceRef.current = null;
      return;
    }

    const nextParams = buildActivitySearchParams(activityFilters);
    const currentQuery = searchParams.toString();
    const nextQuery = nextParams.toString();
    if (currentQuery !== nextQuery) {
      setSearchParams(nextParams, { replace: true });
      return;
    }

    if (activitySyncSourceRef.current === "ui") {
      activitySyncSourceRef.current = null;
    }
  }, [activityFilters, location.pathname, searchParams, setSearchParams]);

  useEffect(() => {
    if (!token) {
      return;
    }
    void loadTransactions(token, activityFilters);
  }, [activityFilters, token]);

  async function loadTransactions(
    activeToken: string,
    filters: typeof defaultActivityFilters,
    options?: { silent?: boolean; pageSize?: number; target?: "activity" | "insights" }
  ) {
    if (!options?.silent) {
      setLoading(true);
    }

    try {
      const response = await api.transactions(
        activeToken,
        buildActivityRequestParams(filters, options?.pageSize ?? DEFAULT_PAGE_SIZE)
      );

      if (options?.target === "insights") {
        setInsightTransactions(response.results);
      } else {
        applyActivityResponse(response, filters);
      }
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      if (!options?.silent) {
        setLoading(false);
      }
    }
  }

  async function loadDashboard(
    activeToken: string,
    options?: { activityFilters?: typeof defaultActivityFilters; bootstrap?: boolean; silent?: boolean }
  ) {
    const shouldBootstrap = options?.bootstrap ?? true;
    const silent = options?.silent ?? false;

    if (!silent) {
      setLoading(true);
    }
    if (shouldBootstrap && !silent) {
      setBootstrapping(true);
    }
    if (!silent) {
      setError("");
    }
    try {
      const dashboardFilters =
        options?.activityFilters ?? (location.pathname === "/activity" ? activityFilters : defaultActivityFilters);
      const [overviewResponse, txns, insightTxns] = await Promise.all([
        api.overview(activeToken),
        api.transactions(activeToken, buildActivityRequestParams(dashboardFilters)),
        api.transactions(activeToken, buildActivityRequestParams(defaultActivityFilters, 100))
      ]);

      applyOverviewResponse(overviewResponse);
      applyActivityResponse(txns, options?.activityFilters);
      setInsightTransactions(insightTxns.results);
    } catch (requestError) {
      if (!silent) {
        setError((requestError as Error).message);
      }
      localStorage.removeItem("budget-token");
      setToken(null);
    } finally {
      if (!silent) {
        setLoading(false);
      }
      if (shouldBootstrap && !silent) {
        setBootstrapping(false);
      }
    }
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response =
        authMode === "register" ? await api.register(registerForm) : await api.login(loginForm);
      localStorage.setItem("budget-token", response.token);
      setToken(response.token);
      setUser(response.user);
      setBootstrapping(false);
      setMessage("Authentication complete. Connect data sources and build a spending plan.");
      navigate("/overview");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    if (!token) {
      return;
    }
    try {
      await api.logout(token);
    } finally {
      localStorage.removeItem("budget-token");
      setToken(null);
      setMessage("Session closed.");
      navigate("/login");
    }
  }

  function handleUploadSelection(file: File | null) {
    const validationMessage = validateUploadFile(file);
    if (validationMessage) {
      setUploadFile(null);
      setError(validationMessage);
      return;
    }

    setError("");
    setUploadFile(file);
    setMessage(`${file?.name} is ready for import.`);
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationMessage = validateUploadFile(uploadFile);
    if (!token || validationMessage) {
      setError(validationMessage || "Select a CSV or JSON file first.");
      return;
    }
    const selectedFile = uploadFile;
    if (!selectedFile) {
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await api.uploadTransactions(selectedFile, token);
      setMessage(`Imported ${result.imported} transactions from file.`);
      setUploadFile(null);
      await loadDashboard(token, { bootstrap: false });
      navigate("/activity");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleBankSync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      return;
    }
    if (!bankForm.account_id) {
      setError("Load your Monobank cards and select the card you want to import.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload: Record<string, string> = {
        token: bankForm.token,
        from_date: bankForm.from_date,
        to_date: bankForm.to_date
      };
      if (bankForm.account_id) {
        payload.account_id = bankForm.account_id;
      }
      const result = await api.syncBank(payload, token);
      setMessage(`Imported ${result.imported} transactions from Monobank.`);
      await loadDashboard(token, { bootstrap: false });
      navigate("/activity");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLoadMonobankAccounts() {
    if (!token) {
      return;
    }
    if (!bankForm.token.trim()) {
      setError("Enter your Monobank access token first.");
      return;
    }

    setLoadingMonobankAccounts(true);
    setError("");
    try {
      const result = await api.monobankAccounts({ token: bankForm.token.trim() }, token);
      setMonobankAccounts(result.accounts);
      setBankForm((current) => {
        const hasCurrentAccount = result.accounts.some((account) => account.id === current.account_id);
        const nextAccountId =
          hasCurrentAccount ? current.account_id : result.accounts.length === 1 ? result.accounts[0].id : "";
        return { ...current, account_id: nextAccountId };
      });
      setMessage(
        result.accounts.length > 0
          ? `Loaded ${result.accounts.length} Monobank card${result.accounts.length === 1 ? "" : "s"}.`
          : "No Monobank cards were returned for this token."
      );
    } catch (requestError) {
      setMonobankAccounts([]);
      setBankForm((current) => ({ ...current, account_id: "" }));
      setError((requestError as Error).message);
    } finally {
      setLoadingMonobankAccounts(false);
    }
  }

  async function handleForecast(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      return;
    }
    if (forecastModelState?.is_training || forecastModelState?.status === "pending") {
      setError("Personal ML model is still updating. Generate forecast will unlock when training finishes.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload: Record<string, string> = {
        remaining_balance: forecastForm.remaining_balance,
        planning_period: forecastForm.planning_period
      };
      const result = await api.createForecast(payload, token);
      setForecast(result);
      setMessage("Forecast generated from your historical spending habits.");
      navigate("/forecast");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteTransactions() {
    if (!token) {
      return;
    }

    const nextFilters = defaultActivityFilters;
    setLoading(true);
    setError("");
    try {
      const result = await api.deleteTransactions(token, activityFilters);
      setMessage(`Deleted ${result.deleted} imported transactions.`);
      setShowDeleteConfirm(false);
      setActivityDraft(nextFilters);
      updateActivityFilters(nextFilters);
      navigate("/activity", { replace: true });
      await loadDashboard(token, { activityFilters: nextFilters, bootstrap: false });
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const totalSpend = overview?.metrics.total_spend ?? transactions.reduce((sum, transaction) => sum + getAmount(transaction), 0);
  const averageTransaction = overview?.metrics.average_transaction ?? (transactions.length > 0 ? totalSpend / transactions.length : 0);
  const categorySpend = overview?.top_categories ?? [];
  const sourceBreakdown = overview?.source_breakdown ?? [];
  const spendTrend = overview?.spend_trend ?? [];
  const insightNotes = overview?.insight_notes ?? ["Import transaction history to unlock spend patterns and planning diagnostics."];
  const activePlanningPeriod = forecastForm.planning_period || forecast?.planning_period || "week";
  const forecastModelStates = overview?.model_states ?? {};
  const forecastModelState = forecastModelStates[activePlanningPeriod] ?? overview?.model_state ?? null;
  const forecastEvaluationMetrics = forecast?.metrics.evaluation_metrics ?? undefined;
  const activeNavItem = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];
  const overviewEvaluationMetrics = overview?.metrics.evaluation_metrics ?? forecastEvaluationMetrics ?? null;
  const activeSources = sourceBreakdown.length;
  const topCategory = categorySpend[0]?.name ?? "n/a";
  const filteredInsightTransactions = filterTransactionsForInsights(insightTransactions, insightFilters);
  const filteredInsightCategorySpend = buildCategorySpend(filteredInsightTransactions);
  const filteredInsightSourceBreakdown = buildSourceBreakdown(filteredInsightTransactions);
  const filteredInsightTrend = buildSpendTrend(filteredInsightTransactions);
  const availableSources = [...new Set(insightTransactions.map((transaction) => transaction.source))].sort();
  const availableCategories = [...new Set(insightTransactions.map((transaction) => transaction.category).filter(Boolean))].sort();
  const isModelUpdating = Boolean(forecastModelState?.is_training || forecastModelState?.status === "pending");

  useEffect(() => {
    if (!token || !isModelUpdating) {
      return;
    }

    const intervalId = window.setInterval(() => {
      void refreshOverview(token, { silent: true });
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [token, isModelUpdating]);

  useEffect(() => {
    if (!isModelUpdating) {
      return;
    }

    setCountdownNow(Date.now());
    const intervalId = window.setInterval(() => {
      setCountdownNow(Date.now());
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isModelUpdating]);

  function renderSection() {
    if (activeSection === "overview") {
      return (
        <div className="content-stack">
          <div className="stats-grid">
            <StatCard
              label="Tracked expenses"
              value={String(transactionCount)}
              hint="Imported transactions available to the planner."
              icon={WalletCards}
            />
            <StatCard
              label="Visible spend"
              value={formatCurrency(totalSpend)}
              hint="Aggregated from the current transaction feed."
              icon={TrendingUp}
              tone="warm"
            />
            <StatCard
              label="Daily cap"
              value={formatCurrency(forecast?.metrics.recommended_daily_cap)}
              hint="Latest forecast recommendation."
              icon={Gauge}
              tone="accent"
            />
            <StatCard
              label="Avg transaction"
              value={formatCurrency(averageTransaction)}
              hint="Average visible spend per imported row."
              icon={CalendarDays}
            />
            <StatCard
              label="Model MAPE"
              value={
                overviewEvaluationMetrics?.status === "ok"
                  ? typeof overviewEvaluationMetrics.mape === "number"
                    ? formatPercent(overviewEvaluationMetrics.mape * 100)
                    : "n/a"
                  : "n/a"
              }
              hint={`${getPercentageAggregationLabel(overviewEvaluationMetrics)} MAPE on holdout totals.`}
              icon={ShieldCheck}
            />
            <StatCard
              label="Active sources"
              value={String(activeSources)}
              hint={`Top category: ${topCategory}`}
              icon={DatabaseZap}
              tone="warm"
            />
          </div>

          <div className="overview-compact-grid">
            <section className="glass-panel chart-panel">
              <SectionHeader title="Spend Trend" caption="" />
              <div className="chart-shell chart-shell--compact">
                {spendTrend.length > 0 ? (
                  <ResponsiveContainer width="100%" height={220}>
                    <AreaChart data={spendTrend}>
                      <defs>
                        <linearGradient id="overviewTrendFill" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="5%" stopColor="#ff7a18" stopOpacity={0.45} />
                          <stop offset="95%" stopColor="#ff7a18" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(22, 34, 53, 0.08)" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} />
                      <YAxis tickLine={false} axisLine={false} />
                      <RechartsTooltip formatter={formatChartValue} />
                      <Area
                        type="monotone"
                        dataKey="total"
                        stroke="#ff7a18"
                        strokeWidth={2.5}
                        fill="url(#overviewTrendFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="overview-empty">No spend data yet.</div>
                )}
              </div>
            </section>

            <section className="glass-panel">
              <SectionHeader title="Top Categories" caption="" />
              {categorySpend.length > 0 ? (
                <div className="overview-category-list">
                  {categorySpend.slice(0, 5).map((item) => (
                    <div className="overview-category-row" key={item.name}>
                      <span>{item.name}</span>
                      <strong>{formatCurrency(item.total)}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overview-empty">No category data yet.</div>
              )}
            </section>
          </div>
        </div>
      );
    }

    if (activeSection === "data-sources") {
      return (
        <div className="endpoint-grid">
          <section className="glass-panel">
              <SectionHeader
                title="File intake"
                caption="Drop in CSV or JSON history and let the API normalize it."
              />
            <form className="stack" onSubmit={handleUpload}>
              <label>
                <span>File import</span>
                <input
                  accept=".csv,.json"
                  onChange={(event) => handleUploadSelection(event.target.files?.[0] ?? null)}
                  type="file"
                />
              </label>
              <div className="validation-list">
                <span>Accepted formats: `.csv`, `.json`</span>
                <span>Maximum size: 5 MB</span>
                <span>{uploadFile ? `Selected: ${uploadFile.name}` : "No file selected yet"}</span>
              </div>
              <button className="button button--primary" disabled={loading} type="submit">
                <Upload size={16} />
                Upload transactions
              </button>
            </form>
          </section>

          <section className="glass-panel">
              <SectionHeader
                title="Bank sync"
                caption="Pull fresh transactions from Monobank."
              />
            <form className="form-grid bank-sync-form" onSubmit={handleBankSync}>
              <label className="bank-sync-form__token">
                <span>Access token</span>
                <div className="bank-token-field">
                  <input
                    value={bankForm.token}
                    onChange={(event) => {
                      const nextToken = event.target.value;
                      setBankForm({ ...bankForm, token: nextToken, account_id: "" });
                      setMonobankAccounts([]);
                    }}
                    required
                  />
                  <button
                    className="button button--ghost bank-token-field__button"
                    disabled={loading || loadingMonobankAccounts || !bankForm.token.trim()}
                    onClick={() => void handleLoadMonobankAccounts()}
                    type="button"
                  >
                    <WalletCards size={16} />
                    {loadingMonobankAccounts ? "Loading..." : "Load cards"}
                  </button>
                </div>
                <div className="bank-token-note">
                  <div className="bank-token-note__head">
                    <strong>How to get token?</strong>
                    <a href="https://api.monobank.ua/index.html" rel="noreferrer" target="_blank">
                      api.monobank.ua
                    </a>
                  </div>
                </div>
              </label>
              <label className="bank-sync-form__bank">
                <span>Bank</span>
                <select
                  value={bankForm.bank}
                  onChange={(event) => setBankForm({ ...bankForm, bank: event.target.value })}
                >
                  <option value="monobank">Monobank</option>
                </select>
              </label>
              <label>
                <span>From</span>
                <input
                  type="date"
                  value={bankForm.from_date}
                  onChange={(event) => setBankForm({ ...bankForm, from_date: event.target.value })}
                />
              </label>
              <label className="bank-sync-form__account">
                <span>Card</span>
                <select
                  disabled={loadingMonobankAccounts || monobankAccounts.length === 0}
                  value={bankForm.account_id}
                  onChange={(event) => setBankForm({ ...bankForm, account_id: event.target.value })}
                >
                  <option value="">
                    {loadingMonobankAccounts
                      ? "Loading cards..."
                      : monobankAccounts.length > 0
                        ? "Select a card"
                        : "Load cards from token first"}
                  </option>
                  {monobankAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>To</span>
                <input
                  type="date"
                  value={bankForm.to_date}
                  onChange={(event) => setBankForm({ ...bankForm, to_date: event.target.value })}
                />
              </label>
              <div className="panel-actions">
                <button className="button button--secondary" disabled={loading} type="submit">
                  <CreditCard size={16} />
                  Sync Monobank data
                </button>
              </div>
            </form>
          </section>
        </div>
      );
    }

    if (activeSection === "forecast") {
      return (
        <div className="content-stack">
          <section className="glass-panel">
              <SectionHeader
                title="Forecast studio"
                caption="Turn historical spend into a category-level spending plan."
              />
            {forecastModelState ? (
              <div className="validation-list">
                <span>
                  {getModelStatusHint(forecastModelState)}
                </span>
              </div>
            ) : null}
            <form className="form-grid" onSubmit={handleForecast}>
              <label>
                <span>Remaining balance</span>
                <input
                  inputMode="decimal"
                  placeholder="1500"
                  required
                  value={forecastForm.remaining_balance}
                  onChange={(event) => setForecastForm({ ...forecastForm, remaining_balance: event.target.value })}
                />
              </label>
              <label>
                <span>Period</span>
                <select
                  value={forecastForm.planning_period}
                  onChange={(event) => setForecastForm({ ...forecastForm, planning_period: event.target.value })}
                >
                  <option value="week">Until week end</option>
                  <option value="month">Until month end</option>
                </select>
              </label>
              <div className="panel-actions">
                <button className="button button--primary" disabled={loading || isModelUpdating} type="submit">
                  <Sparkles size={16} />
                  {isModelUpdating ? "Training..." : "Generate forecast"}
                </button>
              </div>
            </form>
          </section>

          {forecast ? (
            <>
              <div className="stats-grid">
                <StatCard
                  label="Recommended daily cap"
                  value={formatCurrency(forecast.metrics.recommended_daily_cap)}
                  hint="Suggested pace until the horizon closes."
                  icon={Gauge}
                  tone="accent"
                />
                <StatCard
                  label="Holdout RMSE"
                  value={
                    forecastEvaluationMetrics?.status === "ok"
                      ? formatCurrency(forecastEvaluationMetrics.rmse)
                      : "n/a"
                  }
                  hint={getEvaluationHint(forecastEvaluationMetrics)}
                  icon={ShieldCheck}
                />
                <StatCard
                  label="Holdout MAE"
                  value={
                    forecastEvaluationMetrics?.status === "ok"
                      ? formatCurrency(forecastEvaluationMetrics.mae)
                      : "n/a"
                  }
                  hint="Average absolute error on the test split."
                  icon={TrendingUp}
                />
                <StatCard
                  label="Holdout MAPE"
                  value={
                    forecastEvaluationMetrics?.status === "ok"
                      ? typeof forecastEvaluationMetrics.mape === "number"
                        ? formatPercent(forecastEvaluationMetrics.mape * 100)
                        : "n/a"
                      : "n/a"
                  }
                  hint={`${getPercentageAggregationLabel(forecastEvaluationMetrics)} MAPE on holdout totals.`}
                  icon={ShieldCheck}
                  tone="warm"
                />
                <StatCard
                  label="Train/Test Split"
                  value={
                    forecastEvaluationMetrics?.status === "ok"
                      ? `${forecastEvaluationMetrics.train_days ?? 0}/${forecastEvaluationMetrics.test_days ?? 0} days`
                      : "n/a"
                  }
                  hint="Chronological 80/20 holdout evaluation."
                  icon={Radar}
                />
                <StatCard
                  label="Projected history total"
                  value={formatCurrency(forecast.metrics.projected_total_from_history)}
                  hint="Expected spend if recent behavior holds."
                  icon={CalendarDays}
                  tone="warm"
                />
              </div>

              <section className="glass-panel">
                <SectionHeader
                  title="Allocation table"
                  caption={forecast.summary}
                />
                {forecastEvaluationMetrics ? (
                  <div className="validation-list">
                    {forecastEvaluationMetrics.status === "ok" ? (
                      <span>
                        Holdout MAE {formatCurrency(forecastEvaluationMetrics.mae)}, RMSE{" "}
                        {formatCurrency(forecastEvaluationMetrics.rmse)}, {getPercentageAggregationLabel(forecastEvaluationMetrics)} MAPE{" "}
                        {typeof forecastEvaluationMetrics.mape === "number"
                          ? formatPercent(forecastEvaluationMetrics.mape * 100)
                          : "n/a"}
                        .
                      </span>
                    ) : null}
                    {forecastEvaluationMetrics.status === "ok" ? (
                      <span>
                        Holdout MSE {formatNumber(forecastEvaluationMetrics.mse)} with sample size{" "}
                        {forecastEvaluationMetrics.sample_days ?? 0} days.
                      </span>
                    ) : null}
                    {forecastEvaluationMetrics.status === "ok" ? (
                      <span>
                        Predicted total {formatCurrency(forecastEvaluationMetrics.predicted_total)} against actual{" "}
                        {formatCurrency(forecastEvaluationMetrics.actual_total)} on the test split.
                      </span>
                    ) : null}
                    {forecastEvaluationMetrics.status !== "ok" ? (
                      <span>{getEvaluationHint(forecastEvaluationMetrics)}</span>
                    ) : null}
                  </div>
                ) : null}
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th>Planned amount</th>
                        <th>Weekly pace</th>
                        <th>Priority</th>
                        <th>Rationale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {forecast.forecast_table.map((row) => (
                        <tr key={row.category}>
                          <td>{row.category}</td>
                          <td>{formatCurrency(row.planned_amount)}</td>
                          <td>{formatCurrency(row.weekly_cap)}</td>
                          <td>{row.priority}</td>
                          <td>{row.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <section className="glass-panel empty-panel">
              <Sparkles size={22} />
              <p>Generate a forecast to unlock the allocation table and metric cards.</p>
            </section>
          )}
        </div>
      );
    }

    if (activeSection === "insights") {
      return (
        <div className="content-stack">
          <div className="filter-bar">
            <label>
              <span>Source</span>
              <select
                value={insightFilters.source}
                onChange={(event) => setInsightFilters({ ...insightFilters, source: event.target.value })}
              >
                <option value="all">All sources</option>
                {availableSources.map((source) => (
                  <option key={source} value={source}>
                    {formatLabel(source)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Window</span>
              <select
                value={insightFilters.range}
                onChange={(event) => setInsightFilters({ ...insightFilters, range: event.target.value })}
              >
                <option value="all">All visible history</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </select>
            </label>
          </div>

          <div className="insights-grid">
            <section className="glass-panel chart-panel">
              <SectionHeader
                title="Recent spend velocity"
                caption="A seven-point view of how daily outflow is moving."
              />
              <div className="chart-shell">
                {filteredInsightTrend.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={filteredInsightTrend}>
                      <defs>
                        <linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="5%" stopColor="#ff7a18" stopOpacity={0.55} />
                          <stop offset="95%" stopColor="#ff7a18" stopOpacity={0.04} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.08)" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} />
                      <YAxis tickLine={false} axisLine={false} />
                      <RechartsTooltip formatter={formatChartValue} />
                      <Area
                        type="monotone"
                        dataKey="total"
                        stroke="#ff7a18"
                        strokeWidth={3}
                        fill="url(#trendFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="overview-empty">No transactions match the current insight filters.</div>
                )}
              </div>
            </section>

            <section className="glass-panel chart-panel">
              <SectionHeader
                title="Source breakdown"
                caption="How the currently visible spend is distributed across imported sources."
              />
              <div className="chart-shell">
                {filteredInsightSourceBreakdown.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie
                        data={filteredInsightSourceBreakdown}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={62}
                        outerRadius={94}
                        paddingAngle={4}
                      >
                        {filteredInsightSourceBreakdown.map((entry, index) => (
                          <Cell fill={chartPalette[index % chartPalette.length]} key={entry.name} />
                        ))}
                      </Pie>
                      <RechartsTooltip formatter={formatChartValue} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="overview-empty">No source data for the current filters.</div>
                )}
              </div>
            </section>
          </div>

          <div className="insights-grid">
            <section className="glass-panel chart-panel">
              <SectionHeader
                title="Highest-spend categories"
                caption="The categories absorbing the most budget right now."
              />
              <div className="chart-shell">
                {filteredInsightCategorySpend.length > 0 ? (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={filteredInsightCategorySpend} layout="vertical" margin={{ left: 14 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.08)" horizontal={false} />
                      <XAxis type="number" tickLine={false} axisLine={false} />
                      <YAxis dataKey="name" type="category" tickLine={false} axisLine={false} width={110} />
                      <RechartsTooltip formatter={formatChartValue} />
                      <Bar dataKey="total" radius={[0, 12, 12, 0]}>
                        {filteredInsightCategorySpend.map((entry, index) => (
                          <Cell fill={chartPalette[index % chartPalette.length]} key={entry.name} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="overview-empty">No category data for the current filters.</div>
                )}
              </div>
            </section>

            <section className="glass-panel">
              <SectionHeader
                title="Insights notes"
                caption="These notes now come from the backend overview feed."
              />
              <div className="insight-note-list">
                {insightNotes.map((note) => (
                  <div className="insight-note" key={note}>
                    <span className="insight-note__dot" />
                    <p>{note}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      );
    }

    return (
      <section className="glass-panel">
        <SectionHeader
          title="Recent activity"
          caption="Latest imported rows from your transaction feed."
        />
        <form
          className="filter-bar"
          onSubmit={(event) => {
            event.preventDefault();
            updateActivityFilters({ ...activityDraft, page: 1 });
          }}
        >
          <label>
            <span>Search</span>
            <input
              placeholder="Merchant, category, notes"
              value={activityDraft.search}
              onChange={(event) => setActivityDraft({ ...activityDraft, search: event.target.value })}
            />
          </label>
          <label>
            <span>Source</span>
            <select
              value={activityDraft.source}
              onChange={(event) => setActivityDraft({ ...activityDraft, source: event.target.value })}
            >
              <option value="">All sources</option>
              {availableSources.map((source) => (
                <option key={source} value={source}>
                  {formatLabel(source)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Category</span>
            <select
              value={activityDraft.category}
              onChange={(event) => setActivityDraft({ ...activityDraft, category: event.target.value })}
            >
              <option value="">All categories</option>
              {availableCategories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>From</span>
            <input
              type="date"
              value={activityDraft.date_from}
              onChange={(event) => setActivityDraft({ ...activityDraft, date_from: event.target.value })}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={activityDraft.date_to}
              onChange={(event) => setActivityDraft({ ...activityDraft, date_to: event.target.value })}
            />
          </label>
          <div className="activity-actions">
            <button className="button button--primary" disabled={loading} type="submit">
              <Search size={16} />
              Apply
            </button>
            <button
              className="button button--ghost"
              disabled={loading}
              onClick={() => {
                setActivityDraft(defaultActivityFilters);
                updateActivityFilters(defaultActivityFilters);
              }}
              type="button"
            >
              <Filter size={16} />
              Reset
            </button>
            <button
              className="button button--danger"
              disabled={loading || transactionMeta.count === 0}
              onClick={() => setShowDeleteConfirm(true)}
              type="button"
            >
              <Trash2 size={16} />
              Delete
            </button>
          </div>
        </form>
        {transactions.length > 0 ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Merchant</th>
                    <th>Category</th>
                    <th>Amount</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((transaction) => (
                    <tr key={transaction.id}>
                      <td>{transaction.booked_at}</td>
                      <td>{transaction.merchant}</td>
                      <td>{transaction.category || "Uncategorized"}</td>
                      <td>{formatCurrency(getRawAmount(transaction))}</td>
                      <td>{formatLabel(transaction.source)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination-bar">
              <span>
                Page {transactionMeta.page} of {transactionMeta.totalPages} • {transactionMeta.count} transactions
              </span>
              <div className="pagination-actions">
                <button
                  className="button button--ghost"
                  disabled={loading || transactionMeta.page <= 1}
                  onClick={() => updateActivityFilters((current) => ({ ...current, page: current.page - 1 }))}
                  type="button"
                >
                  <ChevronLeft size={16} />
                  Previous
                </button>
                <button
                  className="button button--ghost"
                  disabled={loading || transactionMeta.page >= transactionMeta.totalPages}
                  onClick={() => updateActivityFilters((current) => ({ ...current, page: current.page + 1 }))}
                  type="button"
                >
                  Next
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="empty-panel">
            <ReceiptText size={20} />
            <p>No transactions yet. Upload a file or sync a bank account.</p>
          </div>
        )}
        {showDeleteConfirm && (
          <div className="modal-overlay" role="presentation" onClick={() => setShowDeleteConfirm(false)}>
            <div
              aria-modal="true"
              className="confirm-modal"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
            >
              <h3>Delete filtered transactions?</h3>
              <p>
                Are you sure you want to delete all transactions that match the current filters? This action cannot
                be undone.
              </p>
              <div className="confirm-modal__actions">
                <button className="button button--ghost" onClick={() => setShowDeleteConfirm(false)} type="button">
                  Cancel
                </button>
                <button className="button button--danger" onClick={() => void handleDeleteTransactions()} type="button">
                  <Trash2 size={16} />
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }

  if (bootstrapping) {
    return (
      <main className="app-shell app-shell--loading">
        <div className="ambient ambient--one" />
        <div className="ambient ambient--two" />
        <motion.section
          className="loading-card"
          animate={{ opacity: [0.55, 1, 0.55], y: [0, -6, 0] }}
          transition={{ repeat: Number.POSITIVE_INFINITY, duration: 2.4 }}
        >
          <div className="section-badge">Loading workspace</div>
          <h1>Restoring your budget cockpit.</h1>
        </motion.section>
      </main>
    );
  }

  if (!token || !user) {
    return (
      <main className="app-shell auth-shell">
        <div className="ambient ambient--one" />
        <div className="ambient ambient--two" />
        <div className="ambient ambient--three" />

        <div className="auth-layout">
          <motion.aside
            className="auth-sidebar"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5 }}
          >
            <div className="brand-mark">
              <div className="brand-mark__icon">
                <BrainCircuit size={18} />
              </div>
              <div>
                <strong>Budget Orchestrator</strong>
                <span>Planning workspace with route-based navigation</span>
              </div>
            </div>

            <div className="auth-copy">
              <div className="section-badge">Modernized flow</div>
              <h1>Plan spending without fighting the interface.</h1>
              <p>
                Sign in once, import your history, and move straight into forecast and analysis screens built around
                the same planning workflow.
              </p>
            </div>

            <div className="auth-metric-strip">
              <div className="auth-metric">
                <strong>5</strong>
                <span>Dedicated screens</span>
              </div>
              <div className="auth-metric">
                <strong>2</strong>
                <span>Bank connectors</span>
              </div>
              <div className="auth-metric">
                <strong>1</strong>
                <span>Overview feed</span>
              </div>
            </div>

            <div className="auth-highlights">
              <div className="auth-highlight">
                <LayoutDashboard size={18} />
                <div>
                  <strong>Sidebar workspace</strong>
                  <span>Persistent navigation by screen instead of one long page.</span>
                </div>
              </div>
              <div className="auth-highlight">
                <Sparkles size={18} />
                <div>
                  <strong>Animated interface</strong>
                  <span>Motion-powered transitions and layered visual depth.</span>
                </div>
              </div>
              <div className="auth-highlight">
                <Radar size={18} />
                <div>
                  <strong>Insights lab</strong>
                  <span>Server-fed charts and notes from the overview feed.</span>
                </div>
              </div>
            </div>

            <div className="auth-note">
              <strong>{authMode === "register" ? "Start clean" : "Pick up where you left off"}</strong>
              <span>
                {authMode === "register"
                  ? "Create an account to unlock uploads, bank sync, forecast generation, and insights."
                  : "Log in to reopen your latest spend history, forecast context, and planning notes."}
              </span>
            </div>
          </motion.aside>

          <motion.section
            className="auth-panel"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, delay: 0.08 }}
          >
            <div className="auth-panel__head">
              <div>
                <h2>{authMode === "register" ? "Create your workspace" : "Re-enter the dashboard"}</h2>
                <p>Authentication is isolated into its own focused entry flow.</p>
              </div>
              <div className="auth-switch">
                <button
                  className={authMode === "login" ? "active" : ""}
                  onClick={() => navigate("/login")}
                  type="button"
                >
                  <WalletCards size={15} />
                  Login
                </button>
                <button
                  className={authMode === "register" ? "active" : ""}
                  onClick={() => navigate("/register")}
                  type="button"
                >
                  <UserRoundPlus size={15} />
                  Register
                </button>
              </div>
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={authMode}
                className="auth-panel__body"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -18 }}
                transition={{ duration: 0.25 }}
              >
                <motion.form className="auth-form" onSubmit={handleAuthSubmit}>
                  {authMode === "register" ? (
                    <>
                      <label>
                        <span>First name</span>
                        <input
                          value={registerForm.first_name}
                          onChange={(event) => setRegisterForm({ ...registerForm, first_name: event.target.value })}
                        />
                      </label>
                      <label>
                        <span>Last name</span>
                        <input
                          value={registerForm.last_name}
                          onChange={(event) => setRegisterForm({ ...registerForm, last_name: event.target.value })}
                        />
                      </label>
                      <label className="auth-form__full">
                        <span>Email</span>
                        <input
                          type="email"
                          value={registerForm.email}
                          onChange={(event) => setRegisterForm({ ...registerForm, email: event.target.value })}
                          required
                        />
                      </label>
                      <label>
                        <span>Username</span>
                        <input
                          value={registerForm.username}
                          onChange={(event) => setRegisterForm({ ...registerForm, username: event.target.value })}
                          required
                        />
                      </label>
                      <label>
                        <span>Password</span>
                        <input
                          type="password"
                          value={registerForm.password}
                          onChange={(event) => setRegisterForm({ ...registerForm, password: event.target.value })}
                          required
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        <span>Username</span>
                        <input
                          value={loginForm.username}
                          onChange={(event) => setLoginForm({ ...loginForm, username: event.target.value })}
                          required
                        />
                      </label>
                      <label>
                        <span>Password</span>
                        <input
                          type="password"
                          value={loginForm.password}
                          onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })}
                          required
                        />
                      </label>
                    </>
                  )}

                  <button className="button button--primary auth-submit" disabled={loading} type="submit">
                    {authMode === "register" ? <UserRoundPlus size={16} /> : <ArrowRight size={16} />}
                    {loading ? "Working..." : authMode === "register" ? "Create account" : "Enter dashboard"}
                  </button>
                </motion.form>

                <div className="auth-flow">
                  <div className="auth-flow__item">
                    <strong>1</strong>
                    <span>{authMode === "register" ? "Create account" : "Authenticate"}</span>
                  </div>
                  <div className="auth-flow__item">
                    <strong>2</strong>
                    <span>{authMode === "register" ? "Import spending history" : "Restore your workspace"}</span>
                  </div>
                  <div className="auth-flow__item">
                    <strong>3</strong>
                    <span>Generate forecasts and review insights</span>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>

            {(message || error) && (
              <div className={`status-banner ${error ? "status-banner--error" : ""}`}>
                <span>{error || message}</span>
              </div>
            )}
          </motion.section>
        </div>
      </main>
    );
  }

  return (
    <main className="dashboard-shell">
      <div className="ambient ambient--one" />
      <div className="ambient ambient--two" />
      <div className="ambient ambient--three" />

      <aside className="sidebar">
        <div className="sidebar__top">
          <div className="brand-mark">
            <div className="brand-mark__icon">
              <BrainCircuit size={18} />
            </div>
            <div>
              <strong>Budget Orchestrator</strong>
              <span>Modern planning workspace</span>
            </div>
          </div>

          <div className="user-card">
            <div className="user-card__avatar">{(user.first_name || user.username).slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{user.first_name ? `${user.first_name} ${user.last_name}`.trim() : user.username}</strong>
              <span>{user.email || "No email on file"}</span>
            </div>
          </div>

          <nav className="sidebar-nav">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeSection;

              return (
                <button
                  className={`sidebar-nav__item ${isActive ? "active" : ""}`}
                  key={item.id}
                  onClick={() => navigate(item.path)}
                  type="button"
                >
                  <Icon size={18} />
                  <div>
                    <strong>{item.label}</strong>
                    <span>{item.description}</span>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="sidebar__bottom">
          <button className="button button--ghost sidebar-logout" onClick={handleLogout} type="button">
            <LogOut size={16} />
            Logout
          </button>
        </div>
      </aside>

      <section className="workspace">
        <header className="workspace-hero">
          <motion.div
            className="workspace-hero__intro"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
          >
            <h1>{activeNavItem.label}</h1>
            <p>{activeNavItem.description}</p>
          </motion.div>

          <div className="workspace-summary">
            <div className="workspace-summary__item">
              <span>Avg transaction</span>
              <strong>{formatCurrency(averageTransaction)}</strong>
            </div>
            <div className="workspace-summary__item">
              <span>Horizon</span>
              <strong>{forecast ? `${forecast.horizon_days} days` : "Not set"}</strong>
            </div>
            <div className="workspace-summary__item">
              <span>Model status</span>
              <div className="workspace-summary__value">
                <strong>{getWorkspaceForecastStatus(forecastModelState, forecast)}</strong>
                {isModelUpdating ? (
                  <span className="workspace-summary__meta">
                    {getModelEtaHint(forecastModelState, countdownNow)}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </header>

        {(message || error) && (
          <div className={`status-banner ${error ? "status-banner--error" : ""}`}>
            <span>{error || message}</span>
          </div>
        )}

        <AnimatePresence mode="wait">
          <motion.section
            key={location.pathname}
            className="workspace-content"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.28 }}
          >
            {renderSection()}
          </motion.section>
        </AnimatePresence>
      </section>
    </main>
  );
}
