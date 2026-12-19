# Personal WhatsApp Expense Tracker

A personal WhatsApp chatbot that understands natural-language messages in **English, Hindi, and Hinglish**, saves expenses to **Supabase PostgreSQL**, calculates totals using **SQL queries**, tracks **monthly budgets with smart alerts**, and replies directly on **WhatsApp** via the official Meta Cloud API.

---

## How the Architecture Works (In Simple Terms)

Think of the app as a pipeline with four main parts:

```text
You (WhatsApp)
   │
   ▼
Meta WhatsApp Cloud API
   │  (sends signed webhook POST /webhook)
   ▼
Node.js + Express Server
   ├── 1. Security & Idempotency
   │      • Verifies Meta's X-Hub-Signature-256 header
   │      • Checks your AUTHORIZED_PHONE_NUMBER
   │      • Claims message_id in Supabase (prevents duplicate expenses)
   │
   ├── 2. Gemini AI (@google/genai)
   │      • Reads ONLY your message text (no credentials or DB records)
   │      • Converts it into a structured JSON intent (e.g., ADD_EXPENSE)
   │      • Never calculates money or touches the database
   │
   └── 3. Expense & Budget Services (Supabase PostgreSQL)
          • Saves expenses atomically in SQL
          • Calculates totals, summaries, and forecasts using SQL
          • Checks 50%, 80%, and 100% budget thresholds
   │
   ▼
Reply sent back to your WhatsApp
```

### Why It's Built This Way
- **AI only understands language; SQL does the math**: Gemini extracts what you meant (amount, category, date, intent), while PostgreSQL `SUM` and `GROUP BY` queries handle all financial calculations accurately.
- **Persistent reliability**: Message deduplication (`processed_messages`) and delete confirmations (`pending_deletions`) are stored in Supabase rather than memory, so restarts or Render free-tier sleep cycles don't lose state or create duplicate entries.
- **Asia/Kolkata (IST) timezone**: Relative dates like `today`, `yesterday`, `aaj`, `kal`, `last week`, and `last month` are calculated consistently in IST.

---

## Project Structure

```text
whatsapp-expense-tracker/
├── sql/
│   ├── 001_create_budgets_and_alerts.sql   # Budgets & alert history tables
│   └── 002_reliability_tables.sql          # Idempotency & delete confirmation tables
├── src/
│   ├── config/
│   │   └── supabase.js                     # Supabase client (backend service_role key)
│   ├── middleware/
│   │   └── apiAuth.js                      # x-api-key authentication for private REST APIs
│   ├── routes/
│   │   ├── webhookRoutes.js                # GET /webhook (verify) & POST /webhook (messages)
│   │   ├── expenseRoutes.js                # /api/expenses REST endpoints
│   │   └── budgetRoutes.js                 # /api/budgets REST endpoints
│   ├── services/
│   │   ├── gemini.service.js               # Gemini structured JSON intent parser
│   │   ├── expenseService.js               # Supabase SQL queries for expenses
│   │   ├── budgetService.js                # Budgets, daily allowance, forecast & alerts
│   │   ├── reliabilityService.js           # Persistent idempotency & delete confirmations
│   │   ├── expenseBotService.js            # Connects Gemini intents to services & replies
│   │   └── whatsappService.js              # Sends WhatsApp replies via Meta Graph API
│   ├── app.js                              # Express app, Helmet, rate limits & routes
│   └── server.js                           # Starts server on 0.0.0.0:PORT
├── tests/
│   ├── expenseBot.test.js                  # Unit tests for Gemini validation & bot intents
│   └── securityAndReliability.test.js      # Supertest security, concurrency & edge-case tests
├── postman_collection.json                 # Postman API test suite
├── postman_environment.json                # Local Postman variables
├── .env.example                            # Environment variable template
└── package.json
```

---

## How to Use the Bot on WhatsApp

Once running, message your WhatsApp bot using natural language in **English, Hindi, or Hinglish**:

### 1. Add Expenses (Single or Multiple)
- `Spent 350 on dinner`
- `Paid 120 for metro`
- `Spent 350 on dinner and 120 on metro` *(saves both atomically)*
- `Aaj 50 chai aur 100 auto pe kharch kiye`
- `Kal 400 groceries` *(uses yesterday's IST date)*

### 2. Check Summaries & Lists
- `How much did I spend today?`
- `How much have I spent this month?`
- `How much did I spend last week?`
- `Food spending this month`
- `Show today's expenses`
- `Show category-wise spending`
- `Compare this month with last month`
- `Show top 5 expenses`

### 3. Edit or Delete the Last Expense
- `Actually dinner was 400`
- `Change last expense category to Transport`
- `Delete last expense` → Bot asks you to reply **`YES`** to confirm or **`NO`** to cancel.

### 4. Monthly Budgets, Alerts & Forecasts
- `Set monthly budget 15000`
- `Set Food budget 4000`
- `Update Food budget to 5000`
- `How much budget is left?`
- `Show my budgets`
- `How much can I spend per day?` *(calculates daily allowance from remaining budget & days left)*
- `What is my spending forecast?` *(estimates month-end spend from your daily average)*
- `Delete Food budget`

> **Smart Alerts:** Whenever you add an expense and cross **50%**, **80%**, or **100%** of your overall or category budget, the bot automatically warns you once per threshold per month.

### 5. Help Command
- Send `help` anytime to get a list of supported commands on WhatsApp.

---

## Local Setup

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your credentials:
```bash
cp .env.example .env
```

Required variables:
- `PORT` — Server port (default `3000`)
- `API_AUTH_TOKEN` — Random secret for `x-api-key` on `/api/*` and `/test-db`
- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` — From Supabase Project Settings → API
- `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` — From Meta for Developers
- `AUTHORIZED_PHONE_NUMBER` — Your WhatsApp number with country code, no `+` (e.g. `919839800903`)
- `GEMINI_API_KEY` & `GEMINI_MODEL` (`gemini-2.5-flash`) — From Google AI Studio (free tier)

### 3. Prepare Supabase Database
In your **Supabase Dashboard → SQL Editor**, ensure:
1. Your `users` and `expenses` tables exist.
2. PostgREST aggregates are enabled:
   ```sql
   ALTER ROLE authenticator SET pgrst.db_aggregates_enabled = 'true';
   NOTIFY pgrst, 'reload config';
   ```
3. Run [sql/001_create_budgets_and_alerts.sql](sql/001_create_budgets_and_alerts.sql).
4. Run [sql/002_reliability_tables.sql](sql/002_reliability_tables.sql).

### 4. Run the Server & Tests
```bash
# Run automated unit and Supertest integration tests (external APIs mocked)
npm test

# Start development server
npm run dev
```

To test WhatsApp locally, expose port `3000` with `ngrok`:
```bash
ngrok http 3000
```
Set `https://<your-ngrok-domain>/webhook` in **Meta Dashboard → WhatsApp → Configuration** and subscribe to `messages`.

---

## REST API Overview

- **Public:**
  - `GET /health` — Lightweight health check
- **Meta Webhook:**
  - `GET /webhook` — Webhook verification
  - `POST /webhook` — Incoming WhatsApp messages (verified via `X-Hub-Signature-256`)
- **Private (requires `x-api-key: <API_AUTH_TOKEN>` header):**
  - `GET /test-db`
  - `POST /api/expenses`, `POST /api/expenses/batch`
  - `GET /api/expenses`, `GET /api/expenses/summary`, `GET /api/expenses/categories`, `GET /api/expenses/top`, `GET /api/expenses/compare`
  - `PATCH /api/expenses/last`, `DELETE /api/expenses/last?phone_number=...&confirm=true`
  - `POST /api/budgets`, `PUT /api/budgets`, `GET /api/budgets`, `GET /api/budgets/status`, `GET /api/budgets/forecast`, `DELETE /api/budgets`

Run the Postman suite using Postman CLI:
```bash
postman collection run postman_collection.json -e postman_environment.json
```
