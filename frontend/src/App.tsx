import { FormEvent, useEffect, useState } from "react";

import { ApiUser, Forecast, Transaction, api } from "./api";

type AuthMode = "login" | "register";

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
  account_id: "",
  endpoint_url: ""
};

const defaultForecastForm = {
  remaining_balance: "",
  planning_period: "week",
  payday: ""
};

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("budget-token"));
  const [bootstrapping, setBootstrapping] = useState<boolean>(() => !!localStorage.getItem("budget-token"));
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [registerForm, setRegisterForm] = useState(emptyRegister);
  const [loginForm, setLoginForm] = useState(emptyLogin);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [transactionCount, setTransactionCount] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [advisorQuestion, setAdvisorQuestion] = useState("How can I cut spending this week?");
  const [advisorAnswer, setAdvisorAnswer] = useState("");
  const [bankForm, setBankForm] = useState(defaultBankForm);
  const [forecastForm, setForecastForm] = useState(defaultForecastForm);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("Upload spending history, connect a bank, and generate a forecast.");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      setUser(null);
      setTransactions([]);
      setForecast(null);
      setBootstrapping(false);
      return;
    }

    void loadDashboard(token);
  }, [token]);

  async function loadDashboard(activeToken: string) {
    setLoading(true);
    setBootstrapping(true);
    setError("");
    try {
      const [profile, txns] = await Promise.all([api.profile(activeToken), api.transactions(activeToken)]);
      setUser(profile.user);
      setTransactionCount(profile.transaction_count);
      setForecast(profile.latest_forecast);
      setTransactions(txns);
    } catch (requestError) {
      setError((requestError as Error).message);
      localStorage.removeItem("budget-token");
      setToken(null);
    } finally {
      setLoading(false);
      setBootstrapping(false);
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
    }
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !uploadFile) {
      setError("Select a CSV or JSON file first.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await api.uploadTransactions(uploadFile, token);
      setMessage(`Imported ${result.imported} transactions from file.`);
      setUploadFile(null);
      await loadDashboard(token);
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
    setLoading(true);
    setError("");
    try {
      const payload: Record<string, string> = {
        bank: bankForm.bank,
        token: bankForm.token,
        from_date: bankForm.from_date,
        to_date: bankForm.to_date
      };
      if (bankForm.account_id) {
        payload.account_id = bankForm.account_id;
      }
      if (bankForm.endpoint_url) {
        payload.endpoint_url = bankForm.endpoint_url;
      }
      const result = await api.syncBank(payload, token);
      setMessage(`Imported ${result.imported} transactions from ${result.bank}.`);
      await loadDashboard(token);
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleForecast(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload: Record<string, string> = {
        remaining_balance: forecastForm.remaining_balance,
        planning_period: forecastForm.planning_period
      };
      if (forecastForm.payday) {
        payload.payday = forecastForm.payday;
      }
      const result = await api.createForecast(payload, token);
      setForecast(result);
      setAdvisorAnswer("");
      setMessage("Forecast generated from your historical spending habits.");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleAdvisor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await api.askAdvisor(
        {
          question: advisorQuestion,
          forecast_id: forecast?.id ?? "",
          remaining_balance: forecastForm.remaining_balance || "0",
          planning_period: forecastForm.planning_period,
          payday: forecastForm.payday
        },
        token
      );
      setAdvisorAnswer(result.answer);
      setMessage("Advisor response updated.");
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  }

  if (bootstrapping) {
    return (
      <main className="shell auth-shell">
        <section className="panel">
          <div className="eyebrow">Loading workspace</div>
          <h1>Restoring your budget dashboard.</h1>
        </section>
      </main>
    );
  }

  if (!token || !user) {
    return (
      <main className="shell auth-shell">
        <section className="hero-card">
          <div className="eyebrow">AI Budget Planner</div>
          <h1>Stretch your balance to payday with data-driven weekly guidance.</h1>
          <p className="lede">
            Upload transactions, sync Monobank or PrivatBank, and let the planner suggest how much to
            spend by category until the end of the week or month.
          </p>
          <div className="mode-toggle">
            <button
              className={authMode === "login" ? "active" : ""}
              onClick={() => setAuthMode("login")}
              type="button"
            >
              Login
            </button>
            <button
              className={authMode === "register" ? "active" : ""}
              onClick={() => setAuthMode("register")}
              type="button"
            >
              Register
            </button>
          </div>

          <form className="panel form-grid" onSubmit={handleAuthSubmit}>
            {authMode === "register" && (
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
                <label>
                  <span>Email</span>
                  <input
                    type="email"
                    value={registerForm.email}
                    onChange={(event) => setRegisterForm({ ...registerForm, email: event.target.value })}
                    required
                  />
                </label>
              </>
            )}
            <label>
              <span>Username</span>
              <input
                value={authMode === "register" ? registerForm.username : loginForm.username}
                onChange={(event) =>
                  authMode === "register"
                    ? setRegisterForm({ ...registerForm, username: event.target.value })
                    : setLoginForm({ ...loginForm, username: event.target.value })
                }
                required
              />
            </label>
            <label>
              <span>Password</span>
              <input
                type="password"
                value={authMode === "register" ? registerForm.password : loginForm.password}
                onChange={(event) =>
                  authMode === "register"
                    ? setRegisterForm({ ...registerForm, password: event.target.value })
                    : setLoginForm({ ...loginForm, password: event.target.value })
                }
                required
              />
            </label>
            <button className="cta" disabled={loading} type="submit">
              {loading ? "Working..." : authMode === "register" ? "Create account" : "Enter dashboard"}
            </button>
          </form>

          {(message || error) && (
            <div className="status-strip">
              <span>{error || message}</span>
            </div>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <div className="eyebrow">Smart Weekly Budget Planner</div>
          <h1>{user.first_name ? `${user.first_name}'s` : user.username}'s budget cockpit</h1>
          <p className="lede">Historical spending is converted into a daily cap and category-level plan.</p>
        </div>
        <div className="topbar-actions">
          <div className="mini-stat">
            <strong>{transactionCount}</strong>
            <span>tracked expenses</span>
          </div>
          <button className="ghost" onClick={handleLogout} type="button">
            Logout
          </button>
        </div>
      </header>

      <section className="status-strip dashboard-status">
        <span>{error || message}</span>
      </section>

      <section className="dashboard-grid">
        <article className="panel">
          <div className="panel-head">
            <h2>Data sources</h2>
            <p>Bring in history from files or bank APIs.</p>
          </div>

          <form className="stack" onSubmit={handleUpload}>
            <label>
              <span>File import</span>
              <input
                accept=".csv,.json"
                onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
                type="file"
              />
            </label>
            <button className="cta" disabled={loading} type="submit">
              Upload transactions
            </button>
          </form>

          <form className="form-grid" onSubmit={handleBankSync}>
            <label>
              <span>Bank</span>
              <select
                value={bankForm.bank}
                onChange={(event) => setBankForm({ ...bankForm, bank: event.target.value })}
              >
                <option value="monobank">Monobank</option>
                <option value="privatbank">PrivatBank</option>
              </select>
            </label>
            <label>
              <span>Access token</span>
              <input
                value={bankForm.token}
                onChange={(event) => setBankForm({ ...bankForm, token: event.target.value })}
                required
              />
            </label>
            <label>
              <span>From</span>
              <input
                type="date"
                value={bankForm.from_date}
                onChange={(event) => setBankForm({ ...bankForm, from_date: event.target.value })}
              />
            </label>
            <label>
              <span>To</span>
              <input
                type="date"
                value={bankForm.to_date}
                onChange={(event) => setBankForm({ ...bankForm, to_date: event.target.value })}
              />
            </label>
            {bankForm.bank === "monobank" ? (
              <label>
                <span>Account ID (optional)</span>
                <input
                  value={bankForm.account_id}
                  onChange={(event) => setBankForm({ ...bankForm, account_id: event.target.value })}
                />
              </label>
            ) : (
              <label>
                <span>Endpoint URL</span>
                <input
                  placeholder="Uses env fallback if empty"
                  value={bankForm.endpoint_url}
                  onChange={(event) => setBankForm({ ...bankForm, endpoint_url: event.target.value })}
                />
              </label>
            )}
            <button className="ghost" disabled={loading} type="submit">
              Sync bank data
            </button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>Planner input</h2>
            <p>Enter the remaining balance and define the planning horizon.</p>
          </div>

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
                <option value="week">This week</option>
                <option value="month">Until month end</option>
              </select>
            </label>
            <label>
              <span>Payday override</span>
              <input
                type="date"
                value={forecastForm.payday}
                onChange={(event) => setForecastForm({ ...forecastForm, payday: event.target.value })}
              />
            </label>
            <button className="cta" disabled={loading} type="submit">
              Generate forecast
            </button>
          </form>

          {forecast && (
            <div className="forecast-summary">
              <div className="summary-card accent">
                <span>Daily cap</span>
                <strong>{forecast.metrics.recommended_daily_cap?.toFixed(2)}</strong>
              </div>
              <div className="summary-card">
                <span>Confidence</span>
                <strong>{forecast.metrics.confidence_score}%</strong>
              </div>
              <div className="summary-card">
                <span>History projection</span>
                <strong>{forecast.metrics.projected_total_from_history?.toFixed(2)}</strong>
              </div>
              <p className="summary-text">{forecast.summary}</p>
            </div>
          )}
        </article>

        <article className="panel wide">
          <div className="panel-head">
            <h2>AI forecast table</h2>
            <p>Recommended category allocations until the selected horizon.</p>
          </div>
          {forecast ? (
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
                      <td>{row.planned_amount.toFixed(2)}</td>
                      <td>{row.weekly_cap.toFixed(2)}</td>
                      <td>{row.priority}</td>
                      <td>{row.rationale}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">Generate a forecast to see the AI allocation table.</div>
          )}
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>Advisor agent</h2>
            <p>Ask follow-up questions against the latest forecast.</p>
          </div>
          <form className="stack" onSubmit={handleAdvisor}>
            <label>
              <span>Question</span>
              <input value={advisorQuestion} onChange={(event) => setAdvisorQuestion(event.target.value)} />
            </label>
            <button className="ghost" disabled={loading} type="submit">
              Ask advisor
            </button>
          </form>
          <div className="advisor-output">{advisorAnswer || "No answer yet."}</div>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>Recent spending</h2>
            <p>Latest imported transactions.</p>
          </div>
          {transactions.length > 0 ? (
            <div className="table-wrap compact">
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
                      <td>{transaction.category}</td>
                      <td>{Number(transaction.amount).toFixed(2)}</td>
                      <td>{transaction.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">No transactions yet. Upload a file or sync a bank account.</div>
          )}
        </article>
      </section>
    </main>
  );
}
