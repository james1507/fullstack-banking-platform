import { z } from 'zod';

const uuid = z.string().uuid();
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const accountSchema = z.object({
  id: uuid,
  account_number: z.string(),
  name: z.string(),
  currency: z.literal('VND'),
  balance_vnd: money,
  account_type: z.enum(['CHECKING', 'SAVINGS']),
  status: z.enum(['ACTIVE', 'FROZEN', 'CLOSED']),
  daily_outgoing_limit_vnd: money.positive().nullable(),
  closed_at: z.string().datetime({ offset: true }).nullable(),
});
export const userSchema = z.object({
  id: uuid,
  email: z.string(),
  display_name: z.string(),
  role: z.enum(['CUSTOMER', 'OPERATIONS', 'AUDITOR']),
  timezone: z.string(),
  locale: z.string(),
  muted_notification_kinds: z.array(z.string()).default([]),
});
const auditSchema = z.object({
  id: uuid,
  actor_user_id: uuid.nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: uuid,
  outcome: z.string(),
  request_id: z.string(),
  safe_metadata: z.record(z.string(), z.unknown()),
  created_at: z.string().datetime({ offset: true }),
});
export const transferSchema = z.object({
  id: uuid,
  reference: z.string(),
  status: z.literal('SUCCEEDED'),
  amount_vnd: money.positive(),
  currency: z.literal('VND'),
  source_account_id: uuid,
  destination_account_id: uuid,
  memo: z.string().nullable(),
  created_at: z.string().datetime({ offset: true }),
});
export const historySchema = z.object({
  items: z.array(transferSchema),
  page: z.number().int(),
  page_size: z.number().int(),
  total: z.number().int(),
  total_pages: z.number().int(),
});
export const summarySchema = z.object({
  total_balance_vnd: money,
  account_count: z.number().int(),
  transfer_count: z.number().int(),
  recent_transfers: z.array(transferSchema),
});
const tokenSchema = z.object({
  access_token: z.string(),
  token_type: z.literal('bearer'),
  expires_in: z.number(),
});
const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    request_id: z.string(),
    details: z.record(z.string(), z.unknown()),
  }),
});
export type Account = z.infer<typeof accountSchema>;
export type User = z.infer<typeof userSchema>;
export type Transfer = z.infer<typeof transferSchema>;
export type History = z.infer<typeof historySchema>;
export type TransferInput = {
  source_account_id: string;
  destination_account_id: string;
  amount_vnd: number;
  memo: string | null;
};
const beneficiarySchema = z.object({
  id: uuid,
  destination_account_id: uuid,
  nickname: z.string(),
  archived_at: z.string().datetime({ offset: true }).nullable(),
  last_used_at: z.string().datetime({ offset: true }).nullable(),
  created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
});
const previewSchema = z.object({
  source_account_id: uuid,
  destination_account_id: uuid,
  source_name: z.string(),
  source_number: z.string(),
  destination_masked_number: z.string(),
  amount_vnd: money.positive(),
  fee_vnd: money,
  estimated_balance_vnd: money,
  currency: z.literal('VND'),
  checked_at: z.string().datetime({ offset: true }),
});
export type Beneficiary = z.infer<typeof beneficiarySchema>;
export type TransferPreview = z.infer<typeof previewSchema>;
const decimalVND = z.string().regex(/^(0|[1-9][0-9]*)$/);
const statementSchema = z.object({
  account_id: uuid,
  account_number: z.string(),
  date_from: z.string(),
  date_to: z.string(),
  timezone: z.string(),
  effective_from: z.string().datetime({ offset: true }).nullable(),
  money_encoding: z.literal('decimal-string-vnd'),
  opening_balance_vnd: decimalVND,
  closing_balance_vnd: decimalVND,
  total_debit_vnd: decimalVND,
  total_credit_vnd: decimalVND,
  row_count: z.number().int().nonnegative(),
});
const cursorHistorySchema = z.object({
  items: z.array(transferSchema),
  next_cursor: z.string().nullable(),
  page_size: z.number().int(),
});
export const BOB_ACCOUNT = '00000000-0000-4000-8000-000000000002';
export const ALICE_ACCOUNT = '00000000-0000-4000-8000-000000000001';

export class APIError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    public requestId?: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get uncertain() {
    return this.status === 0 || this.status >= 500;
  }
}
let token: string | null = null;
let refreshFlight: Promise<boolean> | null = null;
export function setToken(value: string | null) {
  token = value;
}

async function raw(path: string, init: RequestInit = {}) {
  try {
    return await fetch(`/api/v1${path}`, {
      ...init,
      credentials: 'include',
      signal: AbortSignal.timeout(12000),
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new APIError(
      'NETWORK_ERROR',
      'Connection interrupted. Retry to safely check the original request.',
    );
  }
}
async function parse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) {
    const parsed = errorSchema.safeParse(await response.json().catch(() => null));
    if (parsed.success) {
      const e = parsed.data.error;
      throw new APIError(e.code, e.message, response.status, e.request_id, e.details);
    }
    throw new APIError(
      'SERVER_ERROR',
      'The server could not complete this request.',
      response.status,
    );
  }
  const body = await response.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new APIError(
      'CONTRACT_ERROR',
      'Server response was unexpected. Retry or contact the demo maintainer.',
    );
  return parsed.data;
}
export function restoreSession(): Promise<boolean> {
  if (!refreshFlight) {
    refreshFlight = (async () => {
      try {
        const data = await parse(await raw('/auth/refresh', { method: 'POST' }), tokenSchema);
        token = data.access_token;
        return true;
      } catch (error) {
        token = null;
        if (error instanceof APIError && error.status === 401) return false;
        throw error;
      } finally {
        refreshFlight = null;
      }
    })();
  }
  return refreshFlight;
}
async function authorized(path: string, init: RequestInit = {}) {
  let response = await raw(path, init);
  if (response.status === 401) {
    if (await restoreSession()) response = await raw(path, init);
    else {
      window.dispatchEvent(new Event('auth-expired'));
      throw new APIError('UNAUTHENTICATED', 'Session expired. Sign in again.', 401);
    }
  }
  return response;
}
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<T> {
  return parse(await authorized(path, init), schema);
}
export const api = {
  async login(email: string, password: string) {
    const data = await parse(
      await raw('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
      tokenSchema,
    );
    token = data.access_token;
  },
  async logout() {
    const response = await raw('/auth/logout', { method: 'POST' });
    if (!response.ok) await parse(response, z.unknown());
    token = null;
  },
  me: () => request('/auth/me', userSchema),
  accounts: () => request('/accounts', z.array(accountSchema)),
  account: (id: string) => request(`/accounts/${id}`, accountSchema),
  openAccount: (payload: { name: string; account_type: 'CHECKING' | 'SAVINGS' }) =>
    request('/accounts', accountSchema, { method: 'POST', body: JSON.stringify(payload) }),
  updateAccount: (id: string, payload: { name: string; daily_outgoing_limit_vnd: number | null }) =>
    request(`/accounts/${id}`, accountSchema, { method: 'PATCH', body: JSON.stringify(payload) }),
  closeAccount: (id: string) =>
    request(`/accounts/${id}/close`, accountSchema, {
      method: 'POST',
      body: JSON.stringify({ confirmed: true }),
    }),
  freezeAccount: (id: string, frozen: boolean, reason: string) =>
    request(`/ops/accounts/${id}/${frozen ? 'freeze' : 'unfreeze'}`, accountSchema, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  audit: (filters: { before?: string; action?: string; target_id?: string } = {}) =>
    request(
      `/audit/events?${new URLSearchParams(Object.entries(filters).filter(([, value]) => value))}`,
      z.array(auditSchema),
    ),
  searchTransfers: (params: string) => request(`/transfers/search?${params}`, cursorHistorySchema),
  statementSummary: (id: string, params: string) =>
    request(`/accounts/${id}/statement/summary?${params}`, statementSchema),
  async exportStatement(id: string, params: string) {
    const response = await authorized(`/accounts/${id}/statement?${params}`);
    if (!response.ok) await parse(response, z.never());
    if (!response.headers.get('content-type')?.startsWith('text/csv'))
      throw new APIError('CONTRACT_ERROR', 'Expected a CSV statement.');
    return response.blob();
  },
  beneficiaries: (search = '', includeArchived = false) =>
    request(
      `/beneficiaries?${new URLSearchParams({ search, include_archived: String(includeArchived) })}`,
      z.array(beneficiarySchema),
    ),
  addBeneficiary: (payload: { destination_account_id: string; nickname: string }) =>
    request('/beneficiaries', beneficiarySchema, { method: 'POST', body: JSON.stringify(payload) }),
  renameBeneficiary: (id: string, nickname: string) =>
    request(`/beneficiaries/${id}`, beneficiarySchema, {
      method: 'PATCH',
      body: JSON.stringify({ nickname }),
    }),
  archiveBeneficiary: (id: string) =>
    request(`/beneficiaries/${id}`, beneficiarySchema, { method: 'DELETE' }),
  restoreBeneficiary: (id: string) =>
    request(`/beneficiaries/${id}/restore`, beneficiarySchema, { method: 'POST' }),
  previewTransfer: (payload: TransferInput) =>
    request('/transfers/preview', previewSchema, { method: 'POST', body: JSON.stringify(payload) }),
  transferOutcome: (key: string) =>
    request(
      `/transfers/lookup-by-key?${new URLSearchParams({ key })}`,
      z.object({ status_code: z.number().int(), response: z.record(z.string(), z.unknown()) }),
    ),
  summary: () => request('/dashboard/summary', summarySchema),
  history: (params = '') => request(`/transfers${params ? `?${params}` : ''}`, historySchema),
  transfer: (payload: TransferInput, key: string) =>
    request('/transfers', transferSchema, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    }),
  receipt: (id: string) => request(`/transfers/${id}`, transferSchema),
};

const scheduleInputSchema = z.object({
  source_account_id: uuid,
  destination_account_id: uuid,
  amount_vnd: money.positive(),
  memo: z.string().nullable(),
  timezone: z.string(),
  starts_local: z.string(),
  recurrence: z.enum(['ONCE', 'WEEKLY', 'MONTHLY']),
  max_runs: z.number().int().min(1).max(120),
});
const scheduleSchema = scheduleInputSchema.extend({
  id: uuid,
  status: z.enum(['ACTIVE', 'PAUSED', 'CANCELLED', 'COMPLETED']),
  next_run_at: z.string().datetime({ offset: true }).nullable(),
  runs_completed: z.number().int(),
  version: z.number().int(),
  created_at: z.string().datetime({ offset: true }),
});
const scheduleDetailSchema = z.object({
  schedule: scheduleSchema,
  occurrences: z.array(
    z.object({
      id: uuid,
      due_at: z.string().datetime({ offset: true }),
      state: z.string(),
      attempt_count: z.number().int(),
      transfer_id: uuid.nullable(),
      last_error_code: z.string().nullable(),
      request_id: z.string(),
    }),
  ),
});
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
export type Schedule = z.infer<typeof scheduleSchema>;
export const scheduleApi = {
  list: (filters: { before?: string; status?: string; limit?: number } = {}) =>
    request(
      `/scheduled-transfers?${new URLSearchParams(
        Object.entries(filters)
          .filter(([, value]) => value)
          .map(([key, value]) => [key, String(value)]),
      )}`,
      z.array(scheduleSchema),
    ),
  detail: (id: string, before = '') =>
    request(
      `/scheduled-transfers/${id}${before ? `?${new URLSearchParams({ before })}` : ''}`,
      scheduleDetailSchema,
    ),
  create: (payload: ScheduleInput, key: string) =>
    request('/scheduled-transfers', scheduleSchema, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    }),
  edit: (id: string, payload: ScheduleInput, version: number) =>
    request(`/scheduled-transfers/${id}`, scheduleSchema, {
      method: 'PATCH',
      body: JSON.stringify({ ...payload, version }),
    }),
  action: (id: string, action: 'pause' | 'resume' | 'cancel', version: number) =>
    request(`/scheduled-transfers/${id}/${action}`, scheduleSchema, {
      method: 'POST',
      body: JSON.stringify({ version, confirmed: true }),
    }),
};
const notificationSchema = z.object({
  id: uuid,
  kind: z.string(),
  entity_id: uuid,
  title: z.string(),
  body: z.string(),
  read_at: z.string().datetime({ offset: true }).nullable(),
  created_at: z.string().datetime({ offset: true }),
});
export const inboxApi = {
  list: (cursor = '', kind = '', unread = false) =>
    request(
      `/notifications?${new URLSearchParams({ cursor, ...(kind && { kind }), ...(unread && { unread: 'true' }) })}`,
      z.object({
        items: z.array(notificationSchema),
        next_cursor: z.string().nullable(),
        unread_count: z.number().int(),
      }),
    ),
  read: (id: string) =>
    request(`/notifications/${id}/read`, notificationSchema, { method: 'POST' }),
  readAll: () =>
    request('/notifications/read-all', z.object({ updated: z.number().int() }), { method: 'POST' }),
};
const categorySchema = z.object({
  id: uuid,
  name: z.string(),
  created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
});
const signedVND = z.string().regex(/^(0|-?[1-9][0-9]*)$/);
const analyticsSchema = z.object({
  month: z.string(),
  timezone: z.string(),
  account_id: uuid.nullable(),
  money_encoding: z.literal('decimal-string-vnd'),
  spending_vnd: decimalVND,
  income_vnd: decimalVND,
  internal_vnd: decimalVND,
  net_vnd: signedVND,
  transfer_count: z.number().int().nonnegative(),
  categories: z.array(
    z.object({
      category_id: uuid.nullable(),
      name: z.string(),
      spending_vnd: decimalVND,
      income_vnd: decimalVND,
      transfer_count: z.number().int(),
    }),
  ),
  budgets: z.array(
    z.object({
      category_id: uuid,
      name: z.string(),
      limit_vnd: decimalVND,
      spent_vnd: decimalVND,
    }),
  ),
  items: z.array(
    z.object({
      id: uuid,
      reference: z.string(),
      amount_vnd: money.positive(),
      kind: z.enum(['SPENDING', 'INCOME', 'INTERNAL']),
      category_id: uuid.nullable(),
      memo: z.string().nullable(),
      created_at: z.string().datetime({ offset: true }),
    }),
  ),
});
export type Category = z.infer<typeof categorySchema>;
export type MonthlyAnalytics = z.infer<typeof analyticsSchema>;
export const analyticsApi = {
  categories: () => request('/categories', z.array(categorySchema)),
  createCategory: (name: string) =>
    request('/categories', categorySchema, { method: 'POST', body: JSON.stringify({ name }) }),
  renameCategory: (id: string, name: string) =>
    request(`/categories/${id}`, categorySchema, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  async deleteCategory(id: string) {
    const response = await authorized(`/categories/${id}`, { method: 'DELETE' });
    if (!response.ok) await parse(response, z.never());
  },
  tag: (transferId: string, categoryId: string | null) =>
    request(
      `/transfers/${transferId}/category`,
      z.object({ transfer_id: uuid, category_id: uuid.nullable() }),
      { method: 'PUT', body: JSON.stringify({ category_id: categoryId }) },
    ),
  setBudget: (categoryId: string, limit: number) =>
    request(
      `/categories/${categoryId}/budget`,
      z.object({ category_id: uuid, limit_vnd: decimalVND }),
      { method: 'PUT', body: JSON.stringify({ limit_vnd: limit }) },
    ),
  async removeBudget(categoryId: string) {
    const response = await authorized(`/categories/${categoryId}/budget`, { method: 'DELETE' });
    if (!response.ok) await parse(response, z.never());
  },
  monthly: (params: string) => request(`/analytics/monthly?${params}`, analyticsSchema),
  trend: () =>
    request(
      '/analytics/trend',
      z.array(z.object({ month: z.string(), spending_vnd: decimalVND, income_vnd: decimalVND })),
    ),
};
const sessionSchema = z.object({
  id: uuid,
  user_agent: z.string().nullable(),
  created_at: z.string().datetime({ offset: true }),
  last_active_at: z.string().datetime({ offset: true }),
  expires_at: z.string().datetime({ offset: true }),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof sessionSchema>;
async function noContent(path: string, init: RequestInit) {
  const response = await authorized(path, init);
  if (!response.ok) await parse(response, z.never());
}
const templateSchema = z.object({
  id: uuid,
  name: z.string(),
  source_account_id: uuid,
  destination_account_id: uuid,
  amount_vnd: money.positive(),
  memo: z.string().nullable(),
  created_at: z.string().datetime({ offset: true }),
});
export type Template = z.infer<typeof templateSchema>;
export const templatesApi = {
  list: () => request('/transfer-templates', z.array(templateSchema)),
  create: (payload: Omit<Template, 'id' | 'created_at'>) =>
    request('/transfer-templates', templateSchema, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  remove: (id: string) => noContent(`/transfer-templates/${id}`, { method: 'DELETE' }),
};
const goalSchema = z.object({
  id: uuid,
  account_id: uuid,
  account_name: z.string(),
  account_status: z.string(),
  name: z.string(),
  target_vnd: money.positive(),
  balance_vnd: money,
  target_date: z.string().nullable(),
  reached: z.boolean(),
  created_at: z.string().datetime({ offset: true }),
});
export type Goal = z.infer<typeof goalSchema>;
export const goalsApi = {
  list: () => request('/savings-goals', z.array(goalSchema)),
  create: (payload: {
    account_id: string;
    name: string;
    target_vnd: number;
    target_date: string | null;
  }) => request('/savings-goals', goalSchema, { method: 'POST', body: JSON.stringify(payload) }),
  remove: (id: string) => noContent(`/savings-goals/${id}`, { method: 'DELETE' }),
};
const ticketSchema = z.object({
  id: uuid,
  subject: z.string(),
  category: z.enum(['TRANSFER', 'ACCOUNT', 'OTHER']),
  transfer_id: uuid.nullable(),
  status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']),
  created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
});
const ticketDetailSchema = ticketSchema.extend({
  messages: z.array(
    z.object({
      id: uuid,
      from_staff: z.boolean(),
      body: z.string(),
      created_at: z.string().datetime({ offset: true }),
    }),
  ),
});
export type Ticket = z.infer<typeof ticketSchema>;
export type TicketDetail = z.infer<typeof ticketDetailSchema>;
const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body !== undefined && { body: JSON.stringify(body) }),
});
/** Same thread API for both sides; `base` is the customer or the operations path. */
export const supportApi = (base: '/support/tickets' | '/ops/support/tickets') => ({
  list: (status = '') =>
    request(
      `${base}${status ? `?${new URLSearchParams({ status })}` : ''}`,
      z.array(ticketSchema.extend({ customer_name: z.string().optional() })),
    ),
  get: (id: string) => request(`${base}/${id}`, ticketDetailSchema),
  reply: (id: string, body: string) =>
    request(`${base}/${id}/messages`, ticketDetailSchema, post({ body })),
  close: (id: string) => request(`${base}/${id}/close`, ticketSchema, post()),
  open: (payload: {
    subject: string;
    category: string;
    body: string;
    transfer_id: string | null;
  }) => request(base, ticketDetailSchema, post(payload)),
});
export const settingsApi = {
  updateProfile: (payload: {
    display_name?: string;
    timezone?: string;
    muted_notification_kinds?: string[];
    locale?: 'en' | 'vi';
  }) => request('/auth/me', userSchema, { method: 'PATCH', body: JSON.stringify(payload) }),
  changePassword: (current_password: string, new_password: string) =>
    noContent('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),
  sessions: () => request('/auth/sessions', z.array(sessionSchema)),
  revokeSession: (id: string) => noContent(`/auth/sessions/${id}`, { method: 'DELETE' }),
  revokeOthers: () =>
    request('/auth/sessions/revoke-others', z.object({ revoked: z.number().int() }), {
      method: 'POST',
    }),
};
const timestamp = z.string().datetime({ offset: true });
const queueSchema = z.object({
  generated_at: timestamp,
  outbox: z.record(z.string(), z.number().int()),
  occurrences: z.record(z.string(), z.number().int()),
  oldest_pending_outbox_seconds: z.number().int().nullable(),
  workers: z.array(
    z.object({
      worker_id: z.string(),
      started_at: timestamp,
      last_seen_at: timestamp,
      jobs_handled: z.number().int(),
      stale: z.boolean(),
    }),
  ),
  dead_letters: z.array(
    z.object({
      id: uuid,
      kind: z.string(),
      attempt_count: z.number().int(),
      last_error_code: z.string().nullable(),
      created_at: timestamp,
    }),
  ),
  // null where the deployment does not allow incident simulation.
  incident: z.object({ active_until: timestamp.nullable() }).nullable(),
  failed_occurrences: z.array(
    z.object({
      id: uuid,
      schedule_id: uuid,
      due_at: timestamp,
      attempt_count: z.number().int(),
      last_error_code: z.string().nullable(),
    }),
  ),
});
export type QueueView = z.infer<typeof queueSchema>;
const reconciliationSchema = z.object({
  checked_at: z.string(),
  ok: z.boolean(),
  conserved: z.boolean(),
  account_count: z.number().int(),
  transfer_count: z.number().int(),
  money_encoding: z.literal('decimal-string-vnd'),
  total_balance_vnd: decimalVND,
  total_opening_vnd: decimalVND,
  mismatch_count: z.number().int(),
  mismatches: z.array(
    z.object({
      account_id: uuid,
      account_number: z.string(),
      balance_vnd: decimalVND,
      expected_vnd: signedVND,
      difference_vnd: signedVND,
    }),
  ),
  unbalanced_transfers: z.array(
    z.object({ transfer_id: uuid, reference: z.string(), entry_count: z.number().int() }),
  ),
});
export type Reconciliation = z.infer<typeof reconciliationSchema>;
export const opsApi = {
  queues: () => request('/ops/queues', queueSchema),
  reconcile: () => request('/ops/reconciliation', reconciliationSchema),
  requeue: (id: string, reason: string) =>
    request(`/ops/outbox/${id}/requeue`, z.object({ id: uuid, state: z.literal('PENDING') }), {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  setIncident: (minutes: number | null) =>
    request(
      '/ops/incidents/notification-delivery',
      z.object({ active_until: timestamp.nullable() }),
      minutes === null
        ? { method: 'DELETE' }
        : { method: 'PUT', body: JSON.stringify({ minutes }) },
    ),
};
